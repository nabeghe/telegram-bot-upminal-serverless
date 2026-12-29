import { db, kv, tasks } from 'sdk';
import { eq } from 'sdk/db';
import { managedBots, scheduledDeletions } from '../../tgcloud/schema.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';

/**
 * Background task enqueued with `{ delay: deleteAfterSeconds }` upon file delivery.
 * Deletes delivered file + deletion warning messages on the target Managed Bot.
 */
export default async function deleteMessages(input = {}, ctx = {}) {
  const { botId, chatId, messageIds = [], recordIds = [] } = input;
  if (!botId || !chatId || !Array.isArray(messageIds) || messageIds.length === 0) return;

  const bot = await db
    .select()
    .from(managedBots)
    .where(eq(managedBots.botId, Number(botId)))
    .get();

  if (!bot || !bot.token) {
    for (const rid of recordIds) {
      await db
        .update(scheduledDeletions)
        .set({ status: 'failed', lastError: 'Bot not found' })
        .where(eq(scheduledDeletions.id, Number(rid)))
        .run();
    }
    return;
  }

  const client = new BotApiClient(bot.token);
  const retryMessageIds = [];
  const retryRecordIds = [];
  let maxRetryAfter = 0;
  let deletedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < messageIds.length; i++) {
    const mid = Number(messageIds[i]);
    const rid = recordIds[i] ? Number(recordIds[i]) : null;
    try {
      await client.deleteMessage({ chat_id: Number(chatId), message_id: mid });
      deletedCount++;
      if (rid) {
        await db
          .update(scheduledDeletions)
          .set({ status: 'done', lastError: null })
          .where(eq(scheduledDeletions.id, rid))
          .run();
      }
    } catch (err) {
      const code = err?.code || 500;
      if (code === 400) {
        deletedCount++;
        if (rid) {
          await db
            .update(scheduledDeletions)
            .set({ status: 'done', lastError: String(err?.description || 'Already deleted').slice(0, 200) })
            .where(eq(scheduledDeletions.id, rid))
            .run();
        }
      } else if (code === 429) {
        const retryAfter = Math.max(1, Math.min(86400, Number(err?.parameters?.retry_after || 5)));
        let canRetry = true;
        if (rid) {
          const row = await db.select().from(scheduledDeletions).where(eq(scheduledDeletions.id, rid)).get();
          const nextAttempts = Number(row?.attempts || 0) + 1;
          const maxAttempts = Number(row?.maxAttempts || 3);
          if (nextAttempts >= maxAttempts) {
            canRetry = false;
            failedCount++;
            await db
              .update(scheduledDeletions)
              .set({
                attempts: nextAttempts,
                status: 'failed',
                lastError: `429 max retries (${maxAttempts}) exceeded`,
              })
              .where(eq(scheduledDeletions.id, rid))
              .run();
          } else {
            await db
              .update(scheduledDeletions)
              .set({
                attempts: nextAttempts,
                lastError: `429 retry_after=${retryAfter}s`,
              })
              .where(eq(scheduledDeletions.id, rid))
              .run();
          }
        }
        if (canRetry) {
          if (retryAfter > maxRetryAfter) maxRetryAfter = retryAfter;
          retryMessageIds.push(mid);
          retryRecordIds.push(rid);
        }
      } else {
        failedCount++;
        if (rid) {
          await db
            .update(scheduledDeletions)
            .set({ status: 'failed', lastError: String(err?.description || err?.message || 'Error').slice(0, 200) })
            .where(eq(scheduledDeletions.id, rid))
            .run();
        }
      }
    }
  }

  try {
    await kv.set(
      'deletions:heartbeat',
      { at: Math.floor(Date.now() / 1000), deleted: deletedCount, failed: failedCount, source: 'deleteMessages' },
      { ttl: 86400 },
    );
  } catch {}

  if (retryMessageIds.length > 0 && maxRetryAfter > 0) {
    await tasks.enqueue(
      ctx?.task?.name || 'deleteMessages',
      { botId, chatId, messageIds: retryMessageIds, recordIds: retryRecordIds },
      { delay: Math.min(86400, maxRetryAfter) },
    );
  }
}
