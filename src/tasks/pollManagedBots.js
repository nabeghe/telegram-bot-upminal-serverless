import { db, kv, tasks } from 'sdk';
import { eq, and, lte, asc } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { managedUpdateRouter } from '../uploader/ManagedUpdateRouter.js';

const LOCK_KEY = 'poller:lease';
const HEARTBEAT_KEY = 'poller:heartbeat';
const NEXT_TICK_KEY = 'poller:next_tick';
const LOCK_TTL_SEC = 25;

async function pollSingleBot(bot, platformSettings) {
  // Per-bot atomic lock prevents concurrent getUpdates (409 Conflict) across shards/ticks
  const botLockKey = `poller:bot:${bot.botId}`;
  const gotBotLock = await kv.add(botLockKey, 1, { ttl: 20 });
  if (!gotBotLock) return;

  const nowSec = Math.floor(Date.now() / 1000);
  const client = new BotApiClient(bot.token);

  try {
    const getUpdatesParams = {
      limit: 50,
      timeout: 0,
      allowed_updates: ['message', 'callback_query', 'my_chat_member', 'chat_member'],
    };
    if (bot.lastUpdateId && bot.lastUpdateId > 0) {
      getUpdatesParams.offset = bot.lastUpdateId + 1;
    }

    const updates = await client.getUpdates(getUpdatesParams);

    let maxUpdateId = bot.lastUpdateId || 0;
    let lastUpdateError = null;
    const hadUpdates = Array.isArray(updates) && updates.length > 0;

    if (hadUpdates) {
      for (const upd of updates) {
        try {
          await managedUpdateRouter.processUpdate(bot, upd, platformSettings);
          if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
        } catch (err) {
          lastUpdateError = String(err?.description || err?.message || 'Update handler error').slice(0, 250);
          console.error(`Managed bot ${bot.botId} update ${upd.update_id} error:`, lastUpdateError);
          // Advance offset only after logging error so one poison update cannot wedge the bot forever
          if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
        }
      }
    }

    // Adaptive polling interval: fast for recently active bots, slower for idle bots
    const lastActiveSec = hadUpdates
      ? nowSec
      : Math.floor((bot.lastActivityAt ? new Date(bot.lastActivityAt).getTime() : 0) / 1000);
    const isIdle = nowSec - lastActiveSec > Number(platformSettings.idleThresholdSeconds || 300);
    const nextDelay = isIdle
      ? Math.max(5, Number(platformSettings.idlePollIntervalSeconds || 15))
      : Math.max(1, Number(platformSettings.pollIntervalSeconds || 2));

    await db
      .update(managedBots)
      .set({
        lastUpdateId: maxUpdateId,
        nextPollAt: nowSec + nextDelay,
        lastActivityAt: hadUpdates ? new Date() : bot.lastActivityAt,
        lastError: lastUpdateError,
        updatedAt: new Date(),
      })
      .where(eq(managedBots.botId, bot.botId))
      .run();
  } catch (err) {
    const code = err?.code || 500;
    const isRevoked = code === 401;
    // On transient 409 conflict, retry quickly instead of 30s stall
    const backoff = isRevoked ? 3600 : code === 409 ? 3 : 15;

    await db
      .update(managedBots)
      .set({
        status: isRevoked ? 'revoked' : bot.status,
        lastError: String(err?.description || err?.message || 'Polling failed').slice(0, 250),
        nextPollAt: nowSec + backoff,
        updatedAt: new Date(),
      })
      .where(eq(managedBots.botId, bot.botId))
      .run();
  } finally {
    try {
      await kv.delete(botLockKey);
    } catch {}
  }
}

export default async function pollManagedBots(input = {}, ctx = {}) {
  const isShard = Boolean(input.shardBotIds);
  const leaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (!isShard) {
    // Acquire atomic master lease so only one polling chain runs at a time
    const acquired = await kv.add(LOCK_KEY, leaseId, { ttl: LOCK_TTL_SEC });
    if (!acquired) return;
  }

  let shouldEnqueueNext = false;
  let nextDelay = 2;

  try {
    const platformSettings = await platformSettingsService.getAll();
    const nowSec = Math.floor(Date.now() / 1000);

    if (isShard) {
      for (const bid of input.shardBotIds) {
        const bot = await db.select().from(managedBots).where(eq(managedBots.botId, Number(bid))).get();
        if (bot && bot.status === 'active') {
          await pollSingleBot(bot, platformSettings);
        }
      }
      return;
    }

    const totalActive = await db.$count(managedBots, eq(managedBots.status, 'active'));
    await kv.set(HEARTBEAT_KEY, { at: nowSec, activeBots: totalActive }, { ttl: 300 });

    if (totalActive === 0) {
      return;
    }

    const batchSize = Math.max(1, Math.min(50, Number(platformSettings.pollerBatchSize || 15)));
    const dueBots = await db
      .select()
      .from(managedBots)
      .where(and(eq(managedBots.status, 'active'), lte(managedBots.nextPollAt, nowSec)))
      .orderBy(asc(managedBots.nextPollAt))
      .limit(batchSize)
      .all();

    if (dueBots.length > 0) {
      const direct = dueBots.slice(0, 8);
      const overflow = dueBots.slice(8);

      await Promise.all(direct.map((b) => pollSingleBot(b, platformSettings)));

      if (overflow.length > 0) {
        const chunkSize = 8;
        for (let i = 0; i < overflow.length && i < chunkSize * 6; i += chunkSize) {
          const ids = overflow.slice(i, i + chunkSize).map((b) => b.botId);
          try {
            await tasks.enqueue(ctx?.task?.name || 'pollManagedBots', { shardBotIds: ids });
          } catch {}
        }
      }
    }

    nextDelay = Math.max(1, Number(platformSettings.pollIntervalSeconds || 2));
    shouldEnqueueNext = true;
  } finally {
    if (!isShard) {
      // Release ONLY if we still hold the lease
      try {
        const current = await kv.get(LOCK_KEY);
        if (current === leaseId) {
          await kv.delete(LOCK_KEY);
        }
      } catch {}

      if (shouldEnqueueNext) {
        // Deduplicate next tick enqueue so only one chain stays scheduled
        const scheduled = await kv.add(NEXT_TICK_KEY, 1, { ttl: Math.max(1, nextDelay) });
        if (scheduled) {
          try {
            await tasks.enqueue(
              ctx?.task?.name || 'pollManagedBots',
              { tick: Math.floor(Date.now() / 1000) },
              { delay: nextDelay },
            );
          } catch {}
        }
      }
    }
  }
}
