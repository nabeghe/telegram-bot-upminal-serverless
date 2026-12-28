import { db, kv, tasks } from 'sdk';
import { eq } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';

const HEARTBEAT_KEY = 'poller:heartbeat';
const LOCK_KEY = 'poller:lease';

/**
 * Cron watchdog (`* * * * *`).
 * Ensures the adaptive `pollManagedBots` chain automatically recovers if ever interrupted.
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
      await tasks.enqueue('pollManagedBots', { trigger: 'watchdog' });
      restarted = true;
    }
  }

  try {
    await kv.set('watchdog:heartbeat', { at: nowSec, activeBots: activeCount, restarted }, { ttl: 600 });
  } catch {}
}
