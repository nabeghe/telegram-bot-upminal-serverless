import { db, kv, tasks } from 'sdk';
import { eq, inArray, asc } from 'sdk/db';
import { managedBots, broadcastJobs, botCleanups } from '../../tgcloud/schema.js';

const HEARTBEAT_KEY = 'poller:heartbeat';
const LOCK_KEY = 'poller:lease';
const BROADCAST_STALE_SECONDS = 120;
const MAX_BROADCAST_RECOVERIES_PER_TICK = 5;
const CLEANUP_STALE_SECONDS = 60;
const MAX_CLEANUP_RECOVERIES_PER_TICK = 2;

function toUnixSec(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

/**
 * Cron watchdog (`* * * * *`).
 * 1. Ensures the adaptive `pollManagedBots` chain automatically recovers if ever interrupted.
 * 2. Recovers stalled `broadcast_jobs` (`running` or `queued` with stale `updatedAt` and no active KV lock)
 *    since Telegram Serverless tasks run at-most-once with no automatic retries.
 *
 * Strictly bounded to at most 6 `tasks.enqueue` calls per run (1 poller + 5 broadcasts <= 10 limit).
 */
export default async function pollerWatchdog() {
  const activeCount = await db.$count(managedBots, eq(managedBots.status, 'active'));
  const nowSec = Math.floor(Date.now() / 1000);
  let restarted = false;

  if (activeCount > 0) {
    const hb = await kv.get(HEARTBEAT_KEY);
    const stale = !hb || !hb.at || nowSec - Number(hb.at) > 45;
    if (stale) {
      await kv.delete(LOCK_KEY);
      await kv.delete('poller:next_tick').catch(() => {});
      await tasks.enqueue('pollManagedBots', { trigger: 'watchdog' });
      restarted = true;
    }
  }

  let broadcastsRecovered = 0;
  try {
    const activeJobs = await db
      .select()
      .from(broadcastJobs)
      .where(inArray(broadcastJobs.status, ['running', 'queued']))
      .orderBy(asc(broadcastJobs.id))
      .limit(10)
      .all();

    for (const job of activeJobs) {
      if (broadcastsRecovered >= MAX_BROADCAST_RECOVERIES_PER_TICK) break;
      const lastTouchSec = toUnixSec(job.updatedAt) || toUnixSec(job.createdAt) || Number(job.startedAt || 0);
      if (lastTouchSec > 0 && nowSec - lastTouchSec < BROADCAST_STALE_SECONDS) {
        continue;
      }

      const lockVal = await kv.get(`broadcast:lock:${job.id}`).catch(() => null);
      if (lockVal) continue;

      await db
        .update(broadcastJobs)
        .set({ updatedAt: new Date() })
        .where(eq(broadcastJobs.id, job.id))
        .run();

      await tasks.enqueue('runBroadcast', { jobId: job.id, trigger: 'watchdog' });
      broadcastsRecovered++;
    }
  } catch (err) {
    console.warn('Broadcast watchdog check failed:', err?.message || err);
  }

  let cleanupsRecovered = 0;
  try {
    const pendingCleanups = await db
      .select()
      .from(botCleanups)
      .where(inArray(botCleanups.status, ['pending', 'running']))
      .orderBy(asc(botCleanups.id))
      .limit(5)
      .all();

    for (const cleanup of pendingCleanups) {
      if (cleanupsRecovered >= MAX_CLEANUP_RECOVERIES_PER_TICK) break;
      const lastTouchSec = toUnixSec(cleanup.updatedAt) || toUnixSec(cleanup.createdAt);
      if (lastTouchSec > 0 && nowSec - lastTouchSec < CLEANUP_STALE_SECONDS) {
        continue;
      }

      const lockVal = await kv.get(`cleanup:bot:lock:${cleanup.botId}`).catch(() => null);
      if (lockVal) continue;

      await db
        .update(botCleanups)
        .set({ updatedAt: new Date() })
        .where(eq(botCleanups.id, cleanup.id))
        .run();

      await tasks.enqueue('cleanupBotData', { botId: cleanup.botId, trigger: 'watchdog' });
      cleanupsRecovered++;
    }
  } catch (err) {
    console.warn('Bot cleanup watchdog check failed:', err?.message || err);
  }

  try {
    await kv.set(
      'watchdog:heartbeat',
      { at: nowSec, activeBots: activeCount, restarted, broadcastsRecovered, cleanupsRecovered },
      { ttl: 600 },
    );
  } catch {}
}
