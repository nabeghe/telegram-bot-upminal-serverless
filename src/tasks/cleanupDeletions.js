import { db, kv, tasks } from 'sdk';
import { eq, and, lte, asc, inArray } from 'sdk/db';
import { scheduledDeletions } from '../../tgcloud/schema.js';

const CLEANUP_LOCK_KEY = 'deletions:cleanup:lock';
const CLEANUP_LOCK_TTL_SEC = 30;
const QUERY_LIMIT = 200;
const MAX_DISPATCH_TASKS = 7; // +1 reserved for self-chaining = max 8 enqueues <= 10 limit
const MAX_MESSAGES_PER_TASK = 30;
const MAX_CHATS_PER_TASK = 10;
const MAX_CHAIN_DEPTH = 20;
const CHAIN_DELAY_SECONDS = 2;

/**
 * Cron fallback (`*\/5 * * * *`) + high-scale self-chaining dispatcher.
 * Picks up pending scheduled deletions due now (e.g. >24h delays, missed tasks, or
 * overflow from heavy traffic), packs multiple `(botId, chatId)` groups into parallel
 * multi-chat batches for `deleteMessages`, and immediately self-chains when a backlog remains.
 */
export default async function cleanupDeletions(input = {}, ctx = {}) {
  const leaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await kv.add(CLEANUP_LOCK_KEY, leaseId, { ttl: CLEANUP_LOCK_TTL_SEC }).catch(() => true);
  if (!acquired) return;

  let lockReleased = false;
  const releaseLock = async () => {
    if (lockReleased) return;
    lockReleased = true;
    try {
      const current = await kv.get(CLEANUP_LOCK_KEY);
      if (current === leaseId) {
        await kv.delete(CLEANUP_LOCK_KEY);
      }
    } catch {}
  };

  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const depth = Number(input?.depth || 0);

    const due = await db
      .select()
      .from(scheduledDeletions)
      .where(and(eq(scheduledDeletions.status, 'pending'), lte(scheduledDeletions.deleteAt, nowSec)))
      .orderBy(asc(scheduledDeletions.deleteAt))
      .limit(QUERY_LIMIT)
      .all();

    if (due.length === 0) {
      try {
        await kv.set(
          'deletions:heartbeat',
          { at: nowSec, deleted: 0, failed: 0, dispatched: 0, chained: false, source: 'cleanupDeletions' },
          { ttl: 86400 },
        );
      } catch {}
      return;
    }

    // Group due rows by (botId, chatId)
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

    // Claim per-(botId, chatId) inflight locks only up to dispatch capacity to avoid excessive KV calls
    const batches = [];
    let currentBatch = [];
    let currentMsgCount = 0;
    let hasUnclaimedOverflow = false;

    for (const g of groups.values()) {
      const gLen = g.messageIds.length;
      const wouldStartNewBatch =
        currentBatch.length > 0 &&
        (currentBatch.length >= MAX_CHATS_PER_TASK || currentMsgCount + gLen > MAX_MESSAGES_PER_TASK);
      if (wouldStartNewBatch && batches.length + 1 >= MAX_DISPATCH_TASKS) {
        hasUnclaimedOverflow = true;
        break;
      }

      const inflightKey = `del:inflight:${g.botId}:${g.chatId}`;
      const claimed = await kv.add(inflightKey, 1, { ttl: 240 }).catch(() => true);
      if (!claimed) continue;

      if (wouldStartNewBatch) {
        batches.push(currentBatch);
        currentBatch = [];
        currentMsgCount = 0;
      }
      currentBatch.push(g);
      currentMsgCount += gLen;
    }
    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    let dispatched = 0;
    let dispatchedChats = 0;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      if (dispatched >= MAX_DISPATCH_TASKS) {
        hasUnclaimedOverflow = true;
        for (const g of batch) {
          await kv.delete(`del:inflight:${g.botId}:${g.chatId}`).catch(() => {});
        }
        continue;
      }

      const payload =
        batch.length === 1
          ? { ...batch[0], hasInflightLock: true }
          : { items: batch.map((g) => ({ ...g, hasInflightLock: true })) };
      await tasks.enqueue('deleteMessages', payload);
      dispatched++;
      dispatchedChats += batch.length;
    }

    const hasBacklog =
      hasUnclaimedOverflow || batches.length > MAX_DISPATCH_TASKS || (due.length === QUERY_LIMIT && dispatched > 0);
    let chained = false;

    if (hasBacklog && depth < MAX_CHAIN_DEPTH) {
      // Release lock BEFORE enqueuing next chained run
      await releaseLock();
      try {
        await tasks.enqueue(
          ctx?.task?.name || 'cleanupDeletions',
          { chain: true, depth: depth + 1 },
          { delay: CHAIN_DELAY_SECONDS },
        );
        chained = true;
      } catch (err) {
        console.warn('cleanupDeletions self-chain enqueue failed:', err?.message || err);
      }
    }

    // Bounded retention prune on top-level cron runs: purge old done/failed rows (>14d) to prevent unbounded growth
    if (depth === 0 && !hasBacklog) {
      try {
        const cutoffSec = nowSec - 14 * 86400;
        const staleRows = await db
          .select({ id: scheduledDeletions.id })
          .from(scheduledDeletions)
          .where(and(inArray(scheduledDeletions.status, ['done', 'failed']), lte(scheduledDeletions.deleteAt, cutoffSec)))
          .limit(500)
          .all();
        if (staleRows && staleRows.length > 0) {
          await db
            .delete(scheduledDeletions)
            .where(inArray(scheduledDeletions.id, staleRows.map((r) => r.id)))
            .run();
        }
      } catch {}
    }

    try {
      await kv.set(
        'deletions:heartbeat',
        {
          at: nowSec,
          deleted: 0,
          failed: 0,
          dispatched,
          dispatchedChats,
          chained,
          depth,
          source: 'cleanupDeletions',
        },
        { ttl: 86400 },
      );
    } catch {}
  } finally {
    await releaseLock();
  }
}
