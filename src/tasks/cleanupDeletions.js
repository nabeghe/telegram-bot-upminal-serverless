import { db, kv, tasks } from 'sdk';
import { eq, and, lte, asc } from 'sdk/db';
import { scheduledDeletions } from '../../tgcloud/schema.js';

/**
 * Cron fallback (`*\/5 * * * *`).
 * Picks up any pending scheduled deletions due now (e.g. >24h delays or missed tasks)
 * and dispatches them in grouped batches to `deleteMessages`.
 */
export default async function cleanupDeletions() {
  const nowSec = Math.floor(Date.now() / 1000);
  const due = await db
    .select()
    .from(scheduledDeletions)
    .where(and(eq(scheduledDeletions.status, 'pending'), lte(scheduledDeletions.deleteAt, nowSec)))
    .orderBy(asc(scheduledDeletions.deleteAt))
    .limit(50)
    .all();

  if (due.length === 0) {
    try {
      await kv.set('deletions:heartbeat', { at: nowSec, deleted: 0, failed: 0, source: 'cleanupDeletions' }, { ttl: 86400 });
    } catch {}
    return;
  }

  // Group by (botId, chatId) so we stay well within the 10-enqueue-per-run limit
  const groups = new Map();
  for (const row of due) {
    const key = `${row.botId}:${row.chatId}`;
    if (!groups.has(key)) {
      groups.set(key, { botId: row.botId, chatId: row.chatId, messageIds: [], recordIds: [] });
    }
    const g = groups.get(key);
    g.messageIds.push(row.messageId);
    g.recordIds.push(row.id);
  }

  let enqueued = 0;
  for (const g of groups.values()) {
    if (enqueued >= 8) break;
    const inflightKey = `del:inflight:${g.botId}:${g.chatId}`;
    const claimed = await kv.add(inflightKey, 1, { ttl: 240 }).catch(() => true);
    if (!claimed) continue;
    await tasks.enqueue('deleteMessages', g);
    enqueued++;
  }

  try {
    await kv.set(
      'deletions:heartbeat',
      { at: nowSec, deleted: 0, failed: 0, dispatched: enqueued, source: 'cleanupDeletions' },
      { ttl: 86400 },
    );
  } catch {}
}
