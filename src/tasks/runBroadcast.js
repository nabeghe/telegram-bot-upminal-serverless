import { db, api, kv, tasks } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { chats, botChats, managedBots, broadcastJobs } from '../../tgcloud/schema.js';
import { BotApiClient, redactBotToken } from '../core/telegram/BotApiClient.js';
import {
  normalizeBroadcastFilters,
  buildRecipientWhereConditions,
  deliverBroadcastMessage,
} from '../services/BroadcastService.js';

const BATCH_SIZE = 25;
const STATUS_CHECK_EVERY = 5;

function lockKey(jobId) {
  return `broadcast:lock:${jobId}`;
}

/**
 * Dedicated Independent Background Broadcast Worker (`tgcloud/tasks/runBroadcast.js`).
 * Completely isolated from `cleanupDeletions`, `deleteMessages`, and `pollManagedBots`.
 *
 * Features:
 * - Per-job atomic `kv` lock so multiple broadcast jobs can run concurrently without overlapping.
 * - Supports `manager`, `single_bot`, and `all_bots` targets.
 * - Supports Chat Type filters (`private`, `group`, `supergroup`, `channel`), language filter,
 *   and excluded Chat IDs (`skippedCount`).
 * - Supports both `text` (`sendMessage`) and `copy` (`copyMessage`) modes + inline keyboard buttons.
 * - Mid-batch status re-check so Pause, Stop/Cancel, and Delete take effect immediately.
 * - Handles Telegram `429 retry_after` and marks `403` recipients as `blocked`.
 */
export default async function runBroadcast(input = {}, ctx = {}) {
  const jobId = Number(input.jobId);
  if (!jobId) return;

  const leaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await kv.add(lockKey(jobId), leaseId, { ttl: 60 });
  if (!acquired) {
    // Another worker invocation is currently processing this exact job
    return;
  }

  let lockReleased = false;
  const releaseLock = async () => {
    if (lockReleased) return;
    lockReleased = true;
    try {
      const current = await kv.get(lockKey(jobId));
      if (current === leaseId) {
        await kv.delete(lockKey(jobId));
      }
    } catch {}
  };

  try {
    const job = await db.select().from(broadcastJobs).where(eq(broadcastJobs.id, jobId)).get();
    if (!job || ['done', 'cancelled', 'paused', 'failed'].includes(job.status)) {
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (job.status === 'queued' || !job.startedAt) {
      await db
        .update(broadcastJobs)
        .set({
          status: 'running',
          startedAt: job.startedAt || nowSec,
          updatedAt: new Date(),
        })
        .where(eq(broadcastJobs.id, jobId))
        .run();
    }

    const filters = normalizeBroadcastFilters(job.filters || {});
    const excludeSet = new Set(filters.excludeChatIds);

    let sent = job.sentCount || 0;
    let skipped = job.skippedCount || 0;
    let failed = job.failedCount || 0;
    let blocked = job.blockedCount || 0;
    let cursorRowId = job.cursorRowId || 0;
    let lastError = job.lastError || null;
    let retryDelay = 1;
    let hasMore = false;
    let interruptedStatus = null; // 'paused' | 'cancelled' | 'deleted'

    const checkLiveStatus = async () => {
      const fresh = await db
        .select({ status: broadcastJobs.status })
        .from(broadcastJobs)
        .where(eq(broadcastJobs.id, jobId))
        .get();
      if (!fresh) return 'deleted';
      if (fresh.status === 'paused' || fresh.status === 'cancelled') return fresh.status;
      return null;
    };

    const isManager = job.targetType === 'manager';
    const targetTable = isManager ? chats : botChats;
    let activeBotIds = null;
    if (job.targetType === 'all_bots') {
      const activeRows = await db
        .select({ botId: managedBots.botId })
        .from(managedBots)
        .where(eq(managedBots.status, 'active'))
        .all();
      activeBotIds = activeRows.map((b) => Number(b.botId));
    }

    const batch =
      job.targetType === 'all_bots' && (!activeBotIds || activeBotIds.length === 0)
        ? []
        : await db
            .select()
            .from(targetTable)
            .where(
              and(
                ...buildRecipientWhereConditions(targetTable, {
                  targetType: job.targetType,
                  targetBotId: job.targetBotId,
                  activeBotIds,
                  filters,
                  cursorRowId,
                }),
              ),
            )
            .orderBy(asc(targetTable.id))
            .limit(BATCH_SIZE)
            .all();

    hasMore = batch.length === BATCH_SIZE;
    const clientCache = new Map();

    for (let i = 0; i < batch.length; i++) {
      if (i > 0 && i % STATUS_CHECK_EVERY === 0) {
        const stopState = await checkLiveStatus();
        if (stopState) {
          interruptedStatus = stopState;
          hasMore = false;
          break;
        }
      }

      const row = batch[i];
      cursorRowId = row.id;

      // Skip excluded Chat IDs cleanly (covers large lists >100 where SQL NOT IN isn't applied)
      if (excludeSet.has(Number(row.chatId))) {
        skipped++;
        continue;
      }

      let sender = api;
      if (!isManager) {
        let client = clientCache.get(row.botId);
        if (client === undefined) {
          const b = await db
            .select()
            .from(managedBots)
            .where(eq(managedBots.botId, row.botId))
            .get();
          client = b && b.status === 'active' && b.token ? new BotApiClient(b.token) : null;
          clientCache.set(row.botId, client);
        }
        if (!client) {
          skipped++;
          continue;
        }
        sender = client;
      }

      try {
        await deliverBroadcastMessage(sender, row.chatId, job);
        sent++;
      } catch (err) {
        const code = err?.code || 500;
        const desc = redactBotToken(err?.description || err?.message || 'Delivery error').slice(0, 220);

        if (code === 403) {
          blocked++;
          await db
            .update(targetTable)
            .set({ status: 'blocked', updatedAt: new Date() })
            .where(eq(targetTable.id, row.id))
            .run();
        } else if (code === 401 && !isManager) {
          failed++;
          lastError = `401 Bot token revoked`;
          clientCache.set(row.botId, null);
          await db
            .update(managedBots)
            .set({ status: 'revoked', lastError: '401 Unauthorized', updatedAt: new Date() })
            .where(eq(managedBots.botId, row.botId))
            .run();
          if (job.targetType === 'single_bot') {
            interruptedStatus = 'failed';
            hasMore = false;
            break;
          }
        } else if (code === 429) {
          retryDelay = Math.max(2, Math.min(86400, Math.floor(Number(err?.parameters?.retry_after || 5))));
          cursorRowId = row.id - 1;
          hasMore = true;
          lastError = `429 Rate Limited (retry_after=${retryDelay}s)`;
          break;
        } else {
          failed++;
          lastError = `${code}: ${desc}`;
        }
      }
    }

    // Re-check status right before final DB update so we never overwrite a Pause/Cancel/Delete
    const finalCheck = interruptedStatus || (await checkLiveStatus());
    if (finalCheck === 'deleted') {
      return;
    }

    const nextStatus =
      finalCheck === 'paused' || finalCheck === 'cancelled' || finalCheck === 'failed'
        ? finalCheck
        : hasMore
          ? 'running'
          : 'done';

    const updatePatch = {
      sentCount: sent,
      skippedCount: skipped,
      failedCount: failed,
      blockedCount: blocked,
      cursorRowId,
      lastError,
      status: nextStatus,
      updatedAt: new Date(),
    };

    if (nextStatus === 'done' || nextStatus === 'cancelled' || nextStatus === 'failed') {
      updatePatch.finishedAt = Math.floor(Date.now() / 1000);
    }

    await db
      .update(broadcastJobs)
      .set(updatePatch)
      .where(eq(broadcastJobs.id, jobId))
      .run();

    // If waiting out a long 429 backoff (>60s), inform pollerWatchdog so it won't spawn a duplicate worker
    if (nextStatus === 'running' && hasMore && retryDelay > 60) {
      await kv.set(`broadcast:backoff:${jobId}`, 1, { ttl: Math.min(86400, Math.floor(retryDelay) + 30) }).catch(() => {});
    }

    // Release lock BEFORE enqueuing next batch so a fast 1s worker isn't blocked
    await releaseLock();

    if (nextStatus === 'running' && hasMore) {
      const safeDelay = Math.max(1, Math.min(86400, Math.floor(Number(retryDelay) || 1)));
      await tasks.enqueue(ctx?.task?.name || 'runBroadcast', { jobId }, { delay: safeDelay });
    }
  } catch (err) {
    const errMsg = redactBotToken(err?.description || err?.message || 'Broadcast worker error').slice(0, 250);
    try {
      await db
        .update(broadcastJobs)
        .set({
          status: 'failed',
          lastError: errMsg,
          finishedAt: Math.floor(Date.now() / 1000),
          updatedAt: new Date(),
        })
        .where(eq(broadcastJobs.id, jobId))
        .run();
    } catch {}
  } finally {
    await releaseLock();
  }
}
