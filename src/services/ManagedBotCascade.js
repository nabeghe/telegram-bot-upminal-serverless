import { db, tasks } from 'sdk';
import { eq, and, gt, inArray } from 'sdk/db';
import {
  chats,
  managedBots,
  botChats,
  botAdmins,
  botVaultChannels,
  botFiles,
  botBatches,
  botFileVaultMessages,
  botFilePurchases,
  botForceJoinChannels,
  botForceJoinMembers,
  globalForceJoinChannels,
  globalForceJoinLogs,
  scheduledDeletions,
  broadcastJobs,
  botCleanups,
} from '../../tgcloud/schema.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { adminManager } from '../core/auth/AdminManager.js';

export const PURGE_CHUNK_SIZE = 400;
export const PURGE_INLINE_MAX_ROWS = 2000;
export const PURGE_TASK_MAX_ROWS = 2400;

/**
 * Computes a user's bot creation quota (free bots + Stars extra slots, bounded by hard cap).
 * Kept in this zero-i18n module so lightweight handlers (like `pre_checkout_query`) stay tiny.
 */
export async function getUserBotQuota(userId, settings = null) {
  const cfg = settings || (await platformSettingsService.getAll());
  const uid = Number(userId);
  const [ownedCount, chatRow] = await Promise.all([
    db.$count(managedBots, eq(managedBots.ownerUserId, uid)),
    db
      .select({ extraBotSlots: chats.extraBotSlots, vipUntil: chats.vipUntil })
      .from(chats)
      .where(eq(chats.chatId, uid))
      .get(),
  ]);

  const nowSec = Math.floor(Date.now() / 1000);
  const vipUntil = Math.max(0, Number(chatRow?.vipUntil || 0));
  const isVip = vipUntil > nowSec;
  const vipBonusSlots = isVip ? Math.max(0, Number(cfg.vipExtraBotSlots || 0)) : 0;

  const freeLimit = Math.max(0, Number(cfg.freeBotsPerUser ?? cfg.maxBotsPerUser ?? 2));
  const extraSlots = Math.max(0, Number(chatRow?.extraBotSlots || 0));
  const hardCap = Math.max(0, Number(cfg.maxTotalBotsPerUser || 0));
  const rawAllowed = freeLimit + extraSlots + vipBonusSlots;
  const effectiveLimit = hardCap > 0 ? Math.min(rawAllowed, hardCap) : rawAllowed;
  const starPrice = Math.max(0, Number(cfg.extraBotStarPrice || 0));
  const canBuyMore = starPrice > 0 && (hardCap === 0 || effectiveLimit < hardCap);
  const vipStarPrice = Math.max(0, Number(cfg.vipStarPrice || 0));
  const vipDurationDays = Math.max(1, Number(cfg.vipDurationDays || 30));

  return {
    ownedCount,
    freeLimit,
    extraSlots,
    vipBonusSlots,
    isVip,
    vipUntil,
    vipEnabled: Boolean(cfg.vipEnabled),
    vipStarPrice,
    vipDurationDays,
    effectiveLimit,
    hardCap,
    starPrice,
    canCreate: ownedCount < effectiveLimit,
    canBuyMore,
  };
}

/**
 * Checks whether a Managed Bot owner is allowed to use Paid Stars Files (XTR pay-to-unlock).
 * When `vipRequireForPaidFiles` is false (Free Mode), all owners are allowed with zero DB reads.
 * When true, requires an active VIP subscription (`vipUntil > now`) or platform admin privileges.
 */
export async function isPaidStarsFilesAllowed(ownerUserId, settings = null) {
  const cfg = settings || (await platformSettingsService.getAll());
  if (!cfg.vipRequireForPaidFiles) {
    return { allowed: true, reason: 'free', isVip: false, vipUntil: 0 };
  }
  const uid = Number(ownerUserId);
  if (!uid) {
    return { allowed: false, reason: 'vip_required', isVip: false, vipUntil: 0 };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const chatRow = await db
    .select({ vipUntil: chats.vipUntil })
    .from(chats)
    .where(eq(chats.chatId, uid))
    .get();
  const vipUntil = Math.max(0, Number(chatRow?.vipUntil || 0));
  if (vipUntil > nowSec) {
    return { allowed: true, reason: 'vip', isVip: true, vipUntil };
  }
  try {
    if (await adminManager.isAdmin(uid)) {
      return { allowed: true, reason: 'admin', isVip: false, vipUntil };
    }
  } catch {}
  return { allowed: false, reason: 'vip_required', isVip: false, vipUntil };
}

/**
 * Execute one bounded, index-backed chunked purge pass across all child tables of a Managed Bot.
 * Uses `SELECT id ... LIMIT chunkSize` + `DELETE/UPDATE ... WHERE id IN (...)` so SQLite never
 * performs full-table scans or holds long write locks, even when a bot has 100k+ files/chats.
 */
export async function purgeBotDataStep(
  botId,
  {
    preserveFiles = false,
    ownerUserId = null,
    chunkSize = PURGE_CHUNK_SIZE,
    maxRows = PURGE_TASK_MAX_ROWS,
  } = {},
) {
  const id = Number(botId);
  const limit = Math.max(10, Math.min(500, Math.floor(chunkSize)));
  const budget = Math.max(limit, Math.floor(maxRows));
  let processed = 0;

  const canPreserve = Boolean(preserveFiles && ownerUserId);
  const deleteTables = [
    scheduledDeletions,
    globalForceJoinLogs,
    botForceJoinMembers,
    botForceJoinChannels,
    botFilePurchases,
    ...(canPreserve ? [] : [botFileVaultMessages, botFiles]),
    botBatches,
    botVaultChannels,
    botAdmins,
    botChats,
  ];

  // If preserving files for cross-bot migration, detach them in bounded chunks
  if (canPreserve) {
    while (processed < budget) {
      const remaining = Math.min(limit, budget - processed);
      const rows = await db
        .select({ id: botFiles.id })
        .from(botFiles)
        .where(eq(botFiles.botId, id))
        .limit(remaining)
        .all();
      if (!rows || rows.length === 0) break;
      const ids = rows.map((r) => r.id);
      await db
        .update(botFiles)
        .set({ botId: 0, ownerUserId: Number(ownerUserId), updatedAt: new Date() })
        .where(inArray(botFiles.id, ids))
        .run();
      processed += ids.length;
      if (rows.length < remaining) break;
    }

    // Delete PV-only copies (vaultChatId > 0) so archived files never leak private chat messages
    // if adopted by a replacement bot later; only negative channel vault copies are transferable.
    while (processed < budget) {
      const remaining = Math.min(limit, budget - processed);
      const pvRows = await db
        .select({ id: botFileVaultMessages.id })
        .from(botFileVaultMessages)
        .where(and(eq(botFileVaultMessages.botId, id), gt(botFileVaultMessages.vaultChatId, 0)))
        .limit(remaining)
        .all();
      if (!pvRows || pvRows.length === 0) break;
      const pvIds = pvRows.map((r) => r.id);
      await db.delete(botFileVaultMessages).where(inArray(botFileVaultMessages.id, pvIds)).run();
      processed += pvIds.length;
      if (pvRows.length < remaining) break;
    }

    while (processed < budget) {
      const remaining = Math.min(limit, budget - processed);
      const rows = await db
        .select({ id: botFileVaultMessages.id })
        .from(botFileVaultMessages)
        .where(eq(botFileVaultMessages.botId, id))
        .limit(remaining)
        .all();
      if (!rows || rows.length === 0) break;
      const ids = rows.map((r) => r.id);
      await db
        .update(botFileVaultMessages)
        .set({ botId: 0 })
        .where(inArray(botFileVaultMessages.id, ids))
        .run();
      processed += ids.length;
      if (rows.length < remaining) break;
    }
  }

  for (const tbl of deleteTables) {
    while (processed < budget) {
      const remaining = Math.min(limit, budget - processed);
      const rows = await db
        .select({ id: tbl.id })
        .from(tbl)
        .where(eq(tbl.botId, id))
        .limit(remaining)
        .all();
      if (!rows || rows.length === 0) break;
      const ids = rows.map((r) => r.id);
      await db.delete(tbl).where(inArray(tbl.id, ids)).run();
      processed += ids.length;
      if (rows.length < remaining) break;
    }

    if (processed >= budget) {
      // Budget reached — check if more rows remain in this or subsequent tables
      return { deletedRows: processed, hasMore: true };
    }
  }

  return { deletedRows: processed, hasMore: false };
}

/**
 * Remove a deleted botId from any selected-scope Global Sponsor Force-Join channel list.
 */
async function detachFromGlobalForceJoin(botId) {
  try {
    const selectedChannels = await db
      .select({ id: globalForceJoinChannels.id, targetBotIds: globalForceJoinChannels.targetBotIds })
      .from(globalForceJoinChannels)
      .where(eq(globalForceJoinChannels.targetScope, 'selected'))
      .all();

    for (const ch of selectedChannels || []) {
      if (!Array.isArray(ch.targetBotIds)) continue;
      const filtered = ch.targetBotIds.filter((bid) => Number(bid) !== botId);
      if (filtered.length !== ch.targetBotIds.length) {
        await db
          .update(globalForceJoinChannels)
          .set({ targetBotIds: filtered, updatedAt: new Date() })
          .where(eq(globalForceJoinChannels.id, ch.id))
          .run();
      }
    }
  } catch {
    // Non-fatal cleanup
  }
}

/**
 * Cascade delete a Managed Bot without pulling i18n/locale bundles into lightweight endpoints.
 *
 * High-scale serverless design:
 * 1. Immediately detaches Relay Bots, cancels active Broadcast Jobs targeting this bot,
 *    removes the bot from `global_force_join_channels.targetBotIds`, and deletes the
 *    `managed_bots` row so polling stops and user quota frees up immediately.
 * 2. Runs one fast bounded chunk pass inline (up to `PURGE_INLINE_MAX_ROWS` rows).
 *    Small/medium bots finish 100% synchronously in < 50ms.
 * 3. If more rows remain (large bots with thousands of files/chats), records a persistent
 *    job in `bot_cleanups` and enqueues the self-chaining `cleanupBotData` worker task
 *    (backed by `pollerWatchdog` crash recovery).
 */
export async function deleteManagedBotCascade(
  botId,
  { preserveFiles = false, reason = 'manual', background = true } = {},
) {
  const id = Number(botId);
  const nowSec = Math.floor(Date.now() / 1000);
  const bot = await db.select().from(managedBots).where(eq(managedBots.botId, id)).get();
  const ownerId = bot?.ownerUserId || null;

  // 1. Detach any Relay Bots pointing to this bot
  await db
    .update(managedBots)
    .set({ targetBotId: null, updatedAt: new Date() })
    .where(eq(managedBots.targetBotId, id))
    .run();

  // 2. Cancel any queued/running/paused broadcast jobs targeting this bot
  await db
    .update(broadcastJobs)
    .set({
      status: 'cancelled',
      lastError: 'Target bot deleted',
      finishedAt: nowSec,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(broadcastJobs.targetBotId, id),
        inArray(broadcastJobs.status, ['scheduled', 'queued', 'running', 'paused']),
      ),
    )
    .run();

  // 3. Remove from selected global force-join channel lists
  await detachFromGlobalForceJoin(id);

  // 4. Delete the managed_bots row immediately so polling stops & quota is freed
  await db.delete(managedBots).where(eq(managedBots.botId, id)).run();

  // 5. Run bounded inline cleanup pass
  const inlineBudget = background ? PURGE_INLINE_MAX_ROWS : 1000000;
  const { deletedRows, hasMore } = await purgeBotDataStep(id, {
    preserveFiles,
    ownerUserId: ownerId,
    chunkSize: PURGE_CHUNK_SIZE,
    maxRows: inlineBudget,
  });

  if (hasMore && background) {
    // Persist cleanup job for self-chaining background worker + watchdog crash recovery
    await db
      .insert(botCleanups)
      .values({
        botId: id,
        ownerUserId: ownerId,
        preserveFiles: Boolean(preserveFiles),
        reason: String(reason || 'manual').slice(0, 64),
        status: 'pending',
        deletedRows,
        lastError: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: botCleanups.botId,
        set: {
          ownerUserId: ownerId,
          preserveFiles: Boolean(preserveFiles),
          reason: String(reason || 'manual').slice(0, 64),
          status: 'pending',
          deletedRows,
          lastError: null,
          updatedAt: new Date(),
        },
      })
      .run();

    try {
      await tasks.enqueue('cleanupBotData', { botId: id }, { delay: 1 });
    } catch (err) {
      console.warn('cleanupBotData enqueue failed (watchdog will recover):', err?.message || err);
    }

    return { completed: false, deletedRows, queued: true };
  }

  // Clean up any stale bot_cleanups entry for this botId if already complete
  await db.delete(botCleanups).where(eq(botCleanups.botId, id)).run().catch(() => {});
  return { completed: true, deletedRows, queued: false };
}
