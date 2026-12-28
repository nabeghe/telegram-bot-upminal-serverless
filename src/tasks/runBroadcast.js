import { db, api, tasks } from 'sdk';
import { eq, and, gt, asc } from 'sdk/db';
import { chats, botChats, managedBots, broadcastJobs } from '../../tgcloud/schema.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';

const BATCH_SIZE = 25;

/**
 * Admin-Only Background Broadcast Worker (`tgcloud/tasks/runBroadcast.js`).
 * Supports broadcasting to:
 * - `manager`: all reachable Manager Bot private users
 * - `single_bot`: all reachable private users of a specific Managed Bot
 * - `all_bots`: all reachable private users across ALL active Managed Bots
 *
 * Self-enqueues in batches of 25, handles 429 retry_after, and marks 403 users as `blocked`.
 */
export default async function runBroadcast(input = {}, ctx = {}) {
  const jobId = Number(input.jobId);
  if (!jobId) return;

  const job = await db.select().from(broadcastJobs).where(eq(broadcastJobs.id, jobId)).get();
  if (!job || job.status === 'done' || job.status === 'cancelled') return;

  if (job.status === 'queued') {
    await db
      .update(broadcastJobs)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(broadcastJobs.id, jobId))
      .run();
  }

  let sent = job.sentCount || 0;
  let failed = job.failedCount || 0;
  let blocked = job.blockedCount || 0;
  let cursorRowId = job.cursorRowId || 0;
  let retryDelay = 1;
  let hasMore = false;

  if (job.targetType === 'manager') {
    const batch = await db
      .select()
      .from(chats)
      .where(
        and(
          eq(chats.type, 'private'),
          eq(chats.status, 'active'),
          eq(chats.isBanned, false),
          gt(chats.id, cursorRowId),
        ),
      )
      .orderBy(asc(chats.id))
      .limit(BATCH_SIZE)
      .all();

    hasMore = batch.length === BATCH_SIZE;

    for (const row of batch) {
      cursorRowId = row.id;
      try {
        await api.sendMessage({
          chat_id: row.chatId,
          text: job.text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        });
        sent++;
      } catch (err) {
        const code = err?.code || 500;
        if (code === 403) {
          blocked++;
          await db
            .update(chats)
            .set({ status: 'blocked', updatedAt: new Date() })
            .where(eq(chats.id, row.id))
            .run();
        } else if (code === 429) {
          retryDelay = Math.max(2, Number(err?.parameters?.retry_after || 5));
          cursorRowId = row.id - 1;
          hasMore = true;
          break;
        } else {
          failed++;
        }
      }
    }
  } else {
    // `single_bot` or `all_bots`
    const conditions = [
      eq(botChats.type, 'private'),
      eq(botChats.status, 'active'),
      eq(botChats.isBanned, false),
      gt(botChats.id, cursorRowId),
    ];
    if (job.targetType === 'single_bot' && job.targetBotId) {
      conditions.push(eq(botChats.botId, Number(job.targetBotId)));
    }

    const batch = await db
      .select()
      .from(botChats)
      .where(and(...conditions))
      .orderBy(asc(botChats.id))
      .limit(BATCH_SIZE)
      .all();

    hasMore = batch.length === BATCH_SIZE;
    const clientCache = new Map();

    for (const row of batch) {
      cursorRowId = row.id;
      let client = clientCache.get(row.botId);
      if (client === undefined) {
        const b = await db.select().from(managedBots).where(eq(managedBots.botId, row.botId)).get();
        client = b && b.status === 'active' && b.token ? new BotApiClient(b.token) : null;
        clientCache.set(row.botId, client);
      }

      if (!client) {
        failed++;
        continue;
      }

      try {
        await client.sendMessage({
          chat_id: row.chatId,
          text: job.text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        });
        sent++;
      } catch (err) {
        const code = err?.code || 500;
        if (code === 403) {
          blocked++;
          await db
            .update(botChats)
            .set({ status: 'blocked', updatedAt: new Date() })
            .where(eq(botChats.id, row.id))
            .run();
        } else if (code === 429) {
          retryDelay = Math.max(2, Number(err?.parameters?.retry_after || 5));
          cursorRowId = row.id - 1;
          hasMore = true;
          break;
        } else {
          failed++;
        }
      }
    }
  }

  await db
    .update(broadcastJobs)
    .set({
      sentCount: sent,
      failedCount: failed,
      blockedCount: blocked,
      cursorRowId,
      status: hasMore ? 'running' : 'done',
      updatedAt: new Date(),
    })
    .where(eq(broadcastJobs.id, jobId))
    .run();

  if (hasMore) {
    await tasks.enqueue(ctx?.task?.name || 'runBroadcast', { jobId }, { delay: retryDelay });
  }
}
