import { db, kv, tasks } from 'sdk';
import { eq, and, lte, inArray, asc } from 'sdk/db';
import {
  managedBots,
  broadcastJobs,
  botCleanups,
  scheduledDeletions,
} from '../../tgcloud/schema.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { sendAdminAlert } from '../core/alerts/AdminAlertService.js';

const HEARTBEAT_KEY = 'poller:heartbeat';
const LOCK_KEY = 'poller:lease';
const BROADCAST_STALE_SECONDS = 120;
const MAX_BROADCAST_RECOVERIES_PER_TICK = 4;
const MAX_SCHEDULED_TRIGGERS_PER_TICK = 2;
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
 * 2. Triggers due scheduled `broadcast_jobs` (`status = 'scheduled' AND scheduledAt <= now`).
 * 3. Recovers stalled `broadcast_jobs` (`running` or `queued` with stale `updatedAt` and no active KV lock).
 * 4. Recovers stalled `bot_cleanups` cascade purge jobs.
 * 5. Sends KV-throttled Smart Admin Alerts if poller stalled or deletion failures exceed threshold.
 *
 * Strictly bounded to at most 9 `tasks.enqueue` calls per run (1 poller + 2 scheduled + 4 stalled + 2 cleanups <= 10).
 */
export default async function pollerWatchdog() {
  const activeCount = await db.$count(managedBots, eq(managedBots.status, 'active'));
  const nowSec = Math.floor(Date.now() / 1000);
  let restarted = false;
  let pollerStaleAgeSec = 0;

  if (activeCount > 0) {
    const hb = await kv.get(HEARTBEAT_KEY);
    pollerStaleAgeSec = hb?.at ? Math.max(0, nowSec - Number(hb.at)) : 99999;
    const stale = !hb || !hb.at || Number(hb.activeBots || 0) === 0 || pollerStaleAgeSec > 45;
    if (stale) {
      await kv.delete(LOCK_KEY);
      await kv.delete('poller:next_tick').catch(() => {});
      await tasks.enqueue('pollManagedBots', { trigger: 'watchdog' });
      restarted = true;
    }
  }

  let scheduledTriggered = 0;
  try {
    const dueScheduled = await db
      .select()
      .from(broadcastJobs)
      .where(and(eq(broadcastJobs.status, 'scheduled'), lte(broadcastJobs.scheduledAt, nowSec)))
      .orderBy(asc(broadcastJobs.scheduledAt), asc(broadcastJobs.id))
      .limit(MAX_SCHEDULED_TRIGGERS_PER_TICK)
      .all();

    for (const job of dueScheduled) {
      if (scheduledTriggered >= MAX_SCHEDULED_TRIGGERS_PER_TICK) break;
      if (job.status !== 'scheduled' || !job.scheduledAt || Number(job.scheduledAt) > nowSec) {
        continue;
      }
      const upd = await db
        .update(broadcastJobs)
        .set({ status: 'queued', updatedAt: new Date() })
        .where(and(eq(broadcastJobs.id, job.id), eq(broadcastJobs.status, 'scheduled')))
        .run();

      if (upd && upd.rowsAffected === 0) continue;

      await tasks.enqueue('runBroadcast', { jobId: job.id, trigger: 'schedule' });
      scheduledTriggered++;
    }
  } catch (err) {
    console.warn('Scheduled broadcast trigger failed:', err?.message || err);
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
      const backoffVal = await kv.get(`broadcast:backoff:${job.id}`).catch(() => null);
      if (backoffVal) continue;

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

  // Smart Admin Alerts (deduplicated via KV cooldown)
  try {
    const settings = await platformSettingsService.getAll();
    if (settings.alertsEnabled !== false) {
      const stallSec = Math.max(60, Number(settings.alertPollerStallMinutes || 3) * 60);
      if (activeCount > 0 && restarted && pollerStaleAgeSec >= stallSec && pollerStaleAgeSec < 99999) {
        await sendAdminAlert({
          key: 'poller_stalled',
          title: 'Poller Watchdog Alert',
          lines: [
            `Active managed bots: ${activeCount}`,
            `Poller heartbeat was stale for ${Math.round(pollerStaleAgeSec / 60)}m`,
            'Action: Automatically restarted pollManagedBots',
          ],
          cooldownSec: 1800,
          settings,
        });
      }

      const failThreshold = Math.max(1, Number(settings.alertDeletionFailThreshold || 10));
      const failedDeletions = await db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'failed'));
      if (failedDeletions >= failThreshold) {
        await sendAdminAlert({
          key: 'deletions_failed',
          title: 'Auto-Delete Queue Alert',
          lines: [
            `Failed scheduled deletions: ${failedDeletions} (threshold: ${failThreshold})`,
            'Check Live Monitor in the Admin Mini App.',
          ],
          cooldownSec: 3600,
          settings,
        });
      }
    }
  } catch {}

  try {
    await kv.set(
      'watchdog:heartbeat',
      {
        at: nowSec,
        activeBots: activeCount,
        restarted,
        scheduledTriggered,
        broadcastsRecovered,
        cleanupsRecovered,
      },
      { ttl: 600 },
    );
  } catch {}
}
