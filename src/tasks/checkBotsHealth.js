import { api, db, kv, tasks } from 'sdk';
import { eq, gt, asc } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { deleteManagedBotCascade } from '../services/ManagedBotCascade.js';
import { sendAdminAlert } from '../core/alerts/AdminAlertService.js';

const LOCK_KEY = 'healthcheck:lock';
const LAST_RUN_KEY = 'healthcheck:last_run';
const LOCK_TTL_SEC = 60;
// Keep batch size <= 6 so worst-case enqueues (6 cleanupBotData + 1 self-chain = 7) stay <= 10
const BATCH_SIZE = 6;

const DEFINITIVE_GONE_CODES = new Set([400, 403, 404]);

async function checkSingleBot(bot, autoPurge, nowSec) {
  const client = new BotApiClient(bot.token);

  // Step 1: Check stored token via getMe()
  try {
    const me = await client.getMe();
    const patch = {};
    if (me?.username && me.username !== bot.username) patch.username = me.username;
    if (me?.first_name && me.first_name !== bot.firstName) patch.firstName = me.first_name;
    if (bot.status === 'revoked') {
      patch.status = 'active';
      patch.lastError = null;
      patch.nextPollAt = nowSec;
    }
    if (Object.keys(patch).length > 0) {
      patch.updatedAt = new Date();
      await db.update(managedBots).set(patch).where(eq(managedBots.botId, bot.botId)).run();
    }
    return 'alive';
  } catch (err) {
    const code = Number(err?.code || 500);
    // Transient Telegram / network error (429, 5xx, timeout) — never purge or revoke
    if (code !== 401) {
      return 'skipped';
    }
  }

  // Step 2: Stored token got 401 Unauthorized — confirm via Manager Bot `getManagedBotToken`
  let confirmedGone = false;
  let goneReason = '401 Unauthorized';

  try {
    const freshToken = await api.getManagedBotToken({ user_id: Number(bot.botId) });
    if (freshToken && typeof freshToken === 'string') {
      try {
        const me = await new BotApiClient(freshToken).getMe();
        await db
          .update(managedBots)
          .set({
            token: freshToken,
            username: me?.username || bot.username,
            firstName: me?.first_name || bot.firstName,
            status: bot.status === 'revoked' ? 'active' : bot.status,
            lastError: null,
            nextPollAt: nowSec,
            updatedAt: new Date(),
          })
          .where(eq(managedBots.botId, bot.botId))
          .run();
        return 'refreshed';
      } catch (verifyErr) {
        const vCode = Number(verifyErr?.code || 500);
        if (vCode === 401) {
          confirmedGone = true;
          goneReason = String(verifyErr?.description || 'Fresh token rejected (401)');
        } else {
          return 'skipped';
        }
      }
    } else {
      confirmedGone = true;
      goneReason = 'Empty token returned by getManagedBotToken';
    }
  } catch (mgmtErr) {
    const mCode = Number(mgmtErr?.code || 500);
    if (DEFINITIVE_GONE_CODES.has(mCode)) {
      confirmedGone = true;
      goneReason = String(mgmtErr?.description || mgmtErr?.message || `Bot unavailable (${mCode})`);
    } else {
      // Transient error calling Manager Bot API — skip safely
      return 'skipped';
    }
  }

  if (!confirmedGone) return 'skipped';

  if (autoPurge) {
    await deleteManagedBotCascade(bot.botId, {
      preserveFiles: false,
      reason: 'bot_deleted_on_telegram',
      background: true,
    });
    return 'purged';
  }

  await db
    .update(managedBots)
    .set({
      status: 'revoked',
      lastError: goneReason.slice(0, 250),
      updatedAt: new Date(),
    })
    .where(eq(managedBots.botId, bot.botId))
    .run();
  return 'revoked';
}

/**
 * Periodic Bot Availability / Health Audit Task.
 * Scheduled hourly by Cron (`15 * * * *`), gated by admin-configurable
 * `botHealthCheckEnabled` & `botHealthCheckIntervalHours` (e.g. 24h daily, 168h weekly).
 *
 * When a bot is confirmed deleted/disconnected on Telegram (401 on `getMe` + definitive
 * rejection on `api.getManagedBotToken`), automatically purges the bot and all its DB
 * records via chunked background cascade (`deleteManagedBotCascade` + `cleanupBotData`)
 * if `autoPurgeDeletedBots` is enabled.
 */
export default async function checkBotsHealth(input = {}, ctx = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const isContinuation = Number(input.cursorId || 0) > 0;
  const isForced = Boolean(input.force);

  const settings = await platformSettingsService.getAll();
  const intervalHours = Math.max(1, Math.min(720, Number(settings.botHealthCheckIntervalHours || 24)));

  if (!isContinuation && !isForced) {
    if (!settings.botHealthCheckEnabled) {
      return;
    }
    const lastRun = await kv.get(LAST_RUN_KEY);
    if (lastRun?.at && nowSec - Number(lastRun.at) < intervalHours * 3600) {
      return;
    }
    // Offload heavy health-check batches off the serialized cron lane so pollerWatchdog isn't delayed
    if (ctx?.task?.schedule && !input.run) {
      await tasks.enqueue(ctx?.task?.name || 'checkBotsHealth', { cursorId: 0, run: true });
      return;
    }
  }

  const leaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await kv.add(LOCK_KEY, leaseId, { ttl: LOCK_TTL_SEC });
  if (!acquired) {
    return;
  }

  const cursorId = Math.max(0, Number(input.cursorId || 0));
  const stats = {
    checked: Number(input.stats?.checked || 0),
    alive: Number(input.stats?.alive || 0),
    refreshed: Number(input.stats?.refreshed || 0),
    revoked: Number(input.stats?.revoked || 0),
    purged: Number(input.stats?.purged || 0),
    skipped: Number(input.stats?.skipped || 0),
  };

  let nextCursorId = null;

  try {
    const query = db.select().from(managedBots);
    const batch = await (cursorId > 0 ? query.where(gt(managedBots.id, cursorId)) : query)
      .orderBy(asc(managedBots.id))
      .limit(BATCH_SIZE)
      .all();

    const autoPurge = Boolean(settings.autoPurgeDeletedBots);

    for (const bot of batch || []) {
      const outcome = await checkSingleBot(bot, autoPurge, nowSec);
      stats.checked++;
      if (outcome in stats) stats[outcome]++;
      if ((outcome === 'purged' || outcome === 'revoked') && settings.alertBotRevoked !== false) {
        await sendAdminAlert({
          key: `bot_health_${bot.botId}`,
          title: outcome === 'purged' ? 'Managed Bot Auto-Purged' : 'Managed Bot Revoked',
          lines: [
            `Bot: @${bot.username} (ID: ${bot.botId})`,
            `Owner: ${bot.ownerUserId}`,
            `Status: ${outcome}`,
          ],
          cooldownSec: 21600,
          settings,
        });
      }
    }

    if (batch && batch.length === BATCH_SIZE) {
      nextCursorId = batch[batch.length - 1].id;
    } else {
      // Omit TTL so KV persists across up to 30-day intervals without exceeding tgcloud's 30-day max TTL limit
      await kv.set(LAST_RUN_KEY, {
        at: nowSec,
        intervalHours,
        ...stats,
      });
    }
  } finally {
    // Release lease-owned lock BEFORE self-chaining
    try {
      const current = await kv.get(LOCK_KEY);
      if (current === leaseId) {
        await kv.delete(LOCK_KEY);
      }
    } catch {}
  }

  if (nextCursorId !== null) {
    try {
      await tasks.enqueue(
        ctx?.task?.name || 'checkBotsHealth',
        { cursorId: nextCursorId, stats, force: isForced },
        { delay: 2 },
      );
    } catch (err) {
      console.warn('checkBotsHealth self-chain enqueue failed:', err?.message || err);
    }
  }
}
