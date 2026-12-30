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
  // Per-bot atomic lock with lease ownership prevents concurrent getUpdates (409 Conflict) across shards/ticks
  const botLockKey = `poller:bot:${bot.botId}`;
  const botLeaseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const gotBotLock = await kv.add(botLockKey, botLeaseId, { ttl: 20 });
  if (!gotBotLock) return;

  const nowSec = Math.floor(Date.now() / 1000);
  const client = new BotApiClient(bot.token);

  try {
    const getUpdatesParams = {
      limit: 20,
      timeout: 0,
      allowed_updates: ['message', 'callback_query', 'my_chat_member', 'chat_member', 'pre_checkout_query'],
    };
    if (bot.lastUpdateId && bot.lastUpdateId > 0) {
      getUpdatesParams.offset = bot.lastUpdateId + 1;
    }

    const updates = await client.getUpdates(getUpdatesParams);

    let maxUpdateId = bot.lastUpdateId || 0;
    let lastUpdateError = null;
    const hadUpdates = Array.isArray(updates) && updates.length > 0;

    if (hadUpdates) {
      const res = await managedUpdateRouter.processUpdates(bot, updates, platformSettings);
      if (res.maxUpdateId > maxUpdateId) maxUpdateId = res.maxUpdateId;
      if (res.lastUpdateError) lastUpdateError = res.lastUpdateError;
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
    // Respect Telegram 429 retry_after; retry 409 conflicts quickly
    const backoff = isRevoked
      ? 3600
      : code === 429
        ? Math.max(15, Math.min(3600, Math.floor(Number(err?.parameters?.retry_after || 15))))
        : code === 409
          ? 3
          : 15;

    const rawErr = String(err?.description || err?.message || 'Polling failed')
      .replace(/bot\d+:[A-Za-z0-9_-]+/gi, 'bot<REDACTED>')
      .slice(0, 250);
    const errorPatch = {
      lastError: rawErr,
      nextPollAt: nowSec + backoff,
      updatedAt: new Date(),
    };
    if (isRevoked) {
      errorPatch.status = 'revoked';
    }

    await db
      .update(managedBots)
      .set(errorPatch)
      .where(eq(managedBots.botId, bot.botId))
      .run();
  } finally {
    try {
      const currentBotLease = await kv.get(botLockKey);
      if (currentBotLease === botLeaseId) {
        await kv.delete(botLockKey);
      }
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
  let earlyScheduledAt = 0;
  let nextDelay = 2;

  try {
    const platformSettings = await platformSettingsService.getAll();
    const nowSec = Math.floor(Date.now() / 1000);

    if (isShard) {
      await Promise.all(
        input.shardBotIds.map(async (bid) => {
          const bot = await db.select().from(managedBots).where(eq(managedBots.botId, Number(bid))).get();
          if (bot && bot.status === 'active') {
            await pollSingleBot(bot, platformSettings);
          }
        }),
      );
      return;
    }

    const totalActive = await db.$count(managedBots, eq(managedBots.status, 'active'));
    await kv.set(HEARTBEAT_KEY, { at: nowSec, activeBots: totalActive }, { ttl: 300 });

    if (totalActive === 0) {
      return;
    }

    // Reserve the VERY FIRST tasks.enqueue slot of this run for the next polling tick
    // so downstream file-delivery auto-delete enqueues or overflow shards can never starve
    // the 10-enqueue-per-run Telegram Serverless limit and stall the polling chain.
    nextDelay = Math.max(1, Number(platformSettings.pollIntervalSeconds || 2));
    const scheduled = await kv.add(NEXT_TICK_KEY, 1, { ttl: Math.max(1, nextDelay) });
    if (scheduled) {
      try {
        await tasks.enqueue(
          ctx?.task?.name || 'pollManagedBots',
          { tick: nowSec },
          { delay: nextDelay },
        );
        earlyScheduledAt = Date.now() + nextDelay * 1000;
      } catch {
        await kv.delete(NEXT_TICK_KEY).catch(() => {});
        shouldEnqueueNext = true;
      }
    }

    const batchSize = Math.max(1, Math.min(24, Number(platformSettings.pollerBatchSize || 15)));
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

      // Enqueue up to 2 overflow shards BEFORE running direct bots so downstream auto-delete
      // enqueues inside direct bots can never starve overflow shards of the 10-enqueue cap.
      if (overflow.length > 0) {
        const chunkSize = 8;
        for (let i = 0; i < overflow.length && i < chunkSize * 2; i += chunkSize) {
          const ids = overflow.slice(i, i + chunkSize).map((b) => b.botId);
          try {
            await tasks.enqueue(ctx?.task?.name || 'pollManagedBots', { shardBotIds: ids });
          } catch {}
        }
      }

      await Promise.all(direct.map((b) => pollSingleBot(b, platformSettings)));
    }
  } finally {
    if (!isShard) {
      // Release ONLY if we still hold the lease
      try {
        const current = await kv.get(LOCK_KEY);
        if (current === leaseId) {
          await kv.delete(LOCK_KEY);
        }
      } catch {}

      // If early tick failed OR our run outlived nextDelay (so the early tick collided with our lease and exited),
      // schedule a fresh next tick AFTER releasing the lease so the polling chain never dies.
      if (shouldEnqueueNext || (earlyScheduledAt > 0 && Date.now() >= earlyScheduledAt - 200)) {
        const scheduled = await kv.add(NEXT_TICK_KEY, 1, { ttl: Math.max(1, nextDelay) });
        if (scheduled) {
          try {
            await tasks.enqueue(
              ctx?.task?.name || 'pollManagedBots',
              { tick: Math.floor(Date.now() / 1000) },
              { delay: nextDelay },
            );
          } catch {
            await kv.delete(NEXT_TICK_KEY).catch(() => {});
          }
        }
      }
    }
  }
}
