import { db, kv, tasks } from 'sdk';
import { eq } from 'sdk/db';
import { managedBots, scheduledDeletions } from '../../tgcloud/schema.js';
import { BotApiClient, redactBotToken } from '../core/telegram/BotApiClient.js';

const MAX_DELAY_SECONDS = 86400;

/**
 * Normalizes both single-chat exact-delay payloads (`{ botId, chatId, messageIds, recordIds }`)
 * and multi-chat/multi-bot batch payloads (`{ items: [...] }`) into a uniform array.
 */
function normalizeItems(input = {}) {
  if (Array.isArray(input.items) && input.items.length > 0) {
    return input.items
      .filter((it) => it && it.botId && it.chatId && Array.isArray(it.messageIds) && it.messageIds.length > 0)
      .map((it) => ({ ...it, hasInflightLock: it.hasInflightLock !== false }));
  }
  if (input.botId && input.chatId && Array.isArray(input.messageIds) && input.messageIds.length > 0) {
    return [
      {
        botId: input.botId,
        chatId: input.chatId,
        messageIds: input.messageIds,
        recordIds: Array.isArray(input.recordIds) ? input.recordIds : [],
        hasInflightLock: Boolean(input.hasInflightLock),
      },
    ];
  }
  return [];
}

/**
 * Background task enqueued with `{ delay: deleteAfterSeconds }` upon file delivery,
 * OR dispatched in multi-chat/multi-bot parallel batches by `cleanupDeletions`.
 * Deletes delivered file + deletion warning messages on the target Managed Bot(s).
 */
export default async function deleteMessages(input = {}, ctx = {}) {
  const items = normalizeItems(input);
  if (items.length === 0) return;

  // Cache one BotApiClient per unique botId in this batch to avoid redundant DB lookups
  const clientCache = new Map();
  const uniqueBotIds = [...new Set(items.map((it) => Number(it.botId)))];
  await Promise.all(
    uniqueBotIds.map(async (bid) => {
      const bot = await db.select().from(managedBots).where(eq(managedBots.botId, bid)).get();
      clientCache.set(bid, bot && bot.token ? new BotApiClient(bot.token) : null);
    }),
  );

  let totalDeleted = 0;
  let totalFailed = 0;
  let maxRetryAfter = 0;
  const retryItems = [];

  await Promise.all(
    items.map(async (item) => {
      const botId = Number(item.botId);
      const chatId = Number(item.chatId);
      const messageIds = item.messageIds || [];
      const recordIds = Array.isArray(item.recordIds) ? item.recordIds : [];
      const client = clientCache.get(botId);

      try {
        if (!client) {
          for (const rid of recordIds) {
            if (!rid) continue;
            totalFailed++;
            await db
              .update(scheduledDeletions)
              .set({ status: 'failed', lastError: 'Bot not found' })
              .where(eq(scheduledDeletions.id, Number(rid)))
              .run();
          }
          return;
        }

        const retryMessageIds = [];
        const retryRecordIds = [];

        for (let i = 0; i < messageIds.length; i++) {
          const mid = Number(messageIds[i]);
          const rid = recordIds[i] ? Number(recordIds[i]) : null;
          try {
            await client.deleteMessage({ chat_id: chatId, message_id: mid });
            totalDeleted++;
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
              totalDeleted++;
              if (rid) {
                await db
                  .update(scheduledDeletions)
                  .set({ status: 'done', lastError: String(err?.description || 'Already deleted').slice(0, 200) })
                  .where(eq(scheduledDeletions.id, rid))
                  .run();
              }
            } else if (code === 429 || code >= 500 || code === 0) {
              const retryAfter =
                code === 429
                  ? Math.max(1, Math.min(MAX_DELAY_SECONDS, Math.floor(Number(err?.parameters?.retry_after || 5))))
                  : 10;
              let canRetry = true;
              if (rid) {
                const row = await db.select().from(scheduledDeletions).where(eq(scheduledDeletions.id, rid)).get();
                const nextAttempts = Number(row?.attempts || 0) + 1;
                const maxAttempts = Number(row?.maxAttempts || 3);
                if (nextAttempts >= maxAttempts) {
                  canRetry = false;
                  totalFailed++;
                  await db
                    .update(scheduledDeletions)
                    .set({
                      attempts: nextAttempts,
                      status: 'failed',
                      lastError: `${code} max retries (${maxAttempts}) exceeded`,
                    })
                    .where(eq(scheduledDeletions.id, rid))
                    .run();
                } else {
                  await db
                    .update(scheduledDeletions)
                    .set({
                      attempts: nextAttempts,
                      lastError: `${code} retry_after=${retryAfter}s`,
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
              // On 429 rate-limit, stop hammering Telegram for remaining messages in this chat and defer them
              if (code === 429) {
                for (let j = i + 1; j < messageIds.length; j++) {
                  retryMessageIds.push(Number(messageIds[j]));
                  retryRecordIds.push(recordIds[j] ? Number(recordIds[j]) : null);
                }
                if (retryAfter > maxRetryAfter) maxRetryAfter = retryAfter;
                break;
              }
            } else {
              totalFailed++;
              if (rid) {
                await db
                  .update(scheduledDeletions)
                  .set({ status: 'failed', lastError: redactBotToken(err?.description || err?.message || 'Error').slice(0, 200) })
                  .where(eq(scheduledDeletions.id, rid))
                  .run();
              }
            }
          }
        }

        if (retryMessageIds.length > 0) {
          retryItems.push({ botId, chatId, messageIds: retryMessageIds, recordIds: retryRecordIds, hasInflightLock: false });
        }
      } finally {
        // Release inflight lock ONLY when acquired by cleanupDeletions
        if (item.hasInflightLock) {
          try {
            await kv.delete(`del:inflight:${botId}:${chatId}`);
          } catch {}
        }
      }
    }),
  );

  try {
    await kv.set(
      'deletions:heartbeat',
      {
        at: Math.floor(Date.now() / 1000),
        deleted: totalDeleted,
        failed: totalFailed,
        batches: items.length,
        source: 'deleteMessages',
      },
      { ttl: 86400 },
    );
  } catch {}

  if (retryItems.length > 0 && maxRetryAfter > 0) {
    const payload = retryItems.length === 1 ? retryItems[0] : { items: retryItems };
    await tasks.enqueue(
      ctx?.task?.name || 'deleteMessages',
      payload,
      { delay: Math.max(1, Math.min(MAX_DELAY_SECONDS, Math.floor(maxRetryAfter))) },
    );
  }
}
