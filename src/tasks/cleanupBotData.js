import { db, kv, tasks } from 'sdk';
import { eq, inArray, asc } from 'sdk/db';
import { botCleanups } from '../../tgcloud/schema.js';
import {
  purgeBotDataStep,
  PURGE_CHUNK_SIZE,
  PURGE_TASK_MAX_ROWS,
} from '../services/ManagedBotCascade.js';

const LOCK_PREFIX = 'cleanup:bot:lock:';
const LOCK_TTL_SEC = 45;
const HEARTBEAT_KEY = 'cleanup_bot:heartbeat';

/**
 * High-scale self-chaining background worker for purging all database records
 * belonging to a deleted Managed Bot in bounded SQLite chunks.
 *
 * Guarantees:
 * - At most 1 `tasks.enqueue` call per run (self-continuation).
 * - Lease-owned KV lock released BEFORE self-enqueue.
 * - Progress persisted to `bot_cleanups` on every tick; stalled jobs are
 *   automatically resumed by `pollerWatchdog`.
 */
export default async function cleanupBotData(input = {}, ctx = {}) {
  const nowSec = Math.floor(Date.now() / 1000);

  let job = null;
  if (input.botId) {
    job = await db
      .select()
      .from(botCleanups)
      .where(eq(botCleanups.botId, Number(input.botId)))
      .get();
  } else {
    job = await db
      .select()
      .from(botCleanups)
      .where(inArray(botCleanups.status, ['pending', 'running']))
      .orderBy(asc(botCleanups.id))
      .limit(1)
      .get();
  }

  if (!job || job.status === 'done') {
    return;
  }

  const botId = Number(job.botId);
  const lockKey = `${LOCK_PREFIX}${botId}`;
  const leaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await kv.add(lockKey, leaseId, { ttl: LOCK_TTL_SEC });
  if (!acquired) {
    return;
  }

  let shouldChain = false;
  let totalDeleted = Number(job.deletedRows || 0);

  try {
    await db
      .update(botCleanups)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(botCleanups.id, job.id))
      .run();

    const { deletedRows, hasMore } = await purgeBotDataStep(botId, {
      preserveFiles: Boolean(job.preserveFiles),
      ownerUserId: job.ownerUserId || null,
      chunkSize: PURGE_CHUNK_SIZE,
      maxRows: PURGE_TASK_MAX_ROWS,
    });

    totalDeleted += deletedRows;
    shouldChain = hasMore;

    await db
      .update(botCleanups)
      .set({
        status: hasMore ? 'pending' : 'done',
        deletedRows: totalDeleted,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(botCleanups.id, job.id))
      .run();

    try {
      await kv.set(
        HEARTBEAT_KEY,
        { at: nowSec, botId, deletedRows: totalDeleted, hasMore },
        { ttl: 600 },
      );
    } catch {}
  } catch (err) {
    await db
      .update(botCleanups)
      .set({
        status: 'pending',
        deletedRows: totalDeleted,
        lastError: String(err?.message || 'Cleanup chunk failed').slice(0, 250),
        updatedAt: new Date(),
      })
      .where(eq(botCleanups.id, job.id))
      .run()
      .catch(() => {});
  } finally {
    // Release lease-owned lock BEFORE enqueuing self-continuation
    try {
      const current = await kv.get(lockKey);
      if (current === leaseId) {
        await kv.delete(lockKey);
      }
    } catch {}
  }

  if (shouldChain) {
    try {
      await tasks.enqueue(ctx?.task?.name || 'cleanupBotData', { botId }, { delay: 1 });
    } catch (err) {
      console.warn('cleanupBotData self-chain enqueue failed:', err?.message || err);
    }
  }
}
