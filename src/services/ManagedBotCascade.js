import { db } from 'sdk';
import { eq } from 'sdk/db';
import {
  chats,
  managedBots,
  botChats,
  botAdmins,
  botVaultChannels,
  botFiles,
  botBatches,
  botFileVaultMessages,
  botForceJoinChannels,
  botForceJoinMembers,
  globalForceJoinLogs,
  scheduledDeletions,
} from '../../tgcloud/schema.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';

/**
 * Computes a user's bot creation quota (free bots + Stars extra slots, bounded by hard cap).
 * Kept in this zero-i18n module so lightweight handlers (like `pre_checkout_query`) stay tiny.
 */
export async function getUserBotQuota(userId, settings = null) {
  const cfg = settings || (await platformSettingsService.getAll());
  const uid = Number(userId);
  const [ownedCount, chatRow] = await Promise.all([
    db.$count(managedBots, eq(managedBots.ownerUserId, uid)),
    db.select({ extraBotSlots: chats.extraBotSlots }).from(chats).where(eq(chats.chatId, uid)).get(),
  ]);

  const freeLimit = Math.max(0, Number(cfg.freeBotsPerUser ?? cfg.maxBotsPerUser ?? 2));
  const extraSlots = Math.max(0, Number(chatRow?.extraBotSlots || 0));
  const hardCap = Math.max(0, Number(cfg.maxTotalBotsPerUser || 0));
  const rawAllowed = freeLimit + extraSlots;
  const effectiveLimit = hardCap > 0 ? Math.min(rawAllowed, hardCap) : rawAllowed;
  const starPrice = Math.max(0, Number(cfg.extraBotStarPrice || 0));
  const canBuyMore = starPrice > 0 && (hardCap === 0 || effectiveLimit < hardCap);

  return {
    ownedCount,
    freeLimit,
    extraSlots,
    effectiveLimit,
    hardCap,
    starPrice,
    canCreate: ownedCount < effectiveLimit,
    canBuyMore,
  };
}

/**
 * Cascade delete a Managed Bot without pulling i18n/locale bundles into lightweight endpoints.
 * When `preserveFiles = true`:
 * - Independent `user_vaults` are preserved.
 * - `bot_files` and `bot_file_vault_messages` are archived (`botId = 0`, `ownerUserId = owner`)
 *   so they can be adopted in 1 tap by a replacement bot sharing the same vault.
 * - Any Relay Bot targeting this bot is safely detached (`targetBotId = null`).
 */
export async function deleteManagedBotCascade(botId, { preserveFiles = false } = {}) {
  const id = Number(botId);
  const bot = await db.select().from(managedBots).where(eq(managedBots.botId, id)).get();
  const ownerId = bot?.ownerUserId || null;

  // Detach any Relay Bots pointing to this bot
  await db
    .update(managedBots)
    .set({ targetBotId: null, updatedAt: new Date() })
    .where(eq(managedBots.targetBotId, id))
    .run();

  await db.delete(scheduledDeletions).where(eq(scheduledDeletions.botId, id)).run();
  await db.delete(globalForceJoinLogs).where(eq(globalForceJoinLogs.botId, id)).run();
  await db.delete(botForceJoinMembers).where(eq(botForceJoinMembers.botId, id)).run();
  await db.delete(botForceJoinChannels).where(eq(botForceJoinChannels.botId, id)).run();

  if (preserveFiles && ownerId) {
    await db
      .update(botFiles)
      .set({ botId: 0, ownerUserId: ownerId, updatedAt: new Date() })
      .where(eq(botFiles.botId, id))
      .run();
    await db
      .update(botFileVaultMessages)
      .set({ botId: 0 })
      .where(eq(botFileVaultMessages.botId, id))
      .run();
  } else {
    await db.delete(botFileVaultMessages).where(eq(botFileVaultMessages.botId, id)).run();
    await db.delete(botFiles).where(eq(botFiles.botId, id)).run();
  }

  await db.delete(botBatches).where(eq(botBatches.botId, id)).run();
  await db.delete(botVaultChannels).where(eq(botVaultChannels.botId, id)).run();
  await db.delete(botAdmins).where(eq(botAdmins.botId, id)).run();
  await db.delete(botChats).where(eq(botChats.botId, id)).run();
  await db.delete(managedBots).where(eq(managedBots.botId, id)).run();
}
