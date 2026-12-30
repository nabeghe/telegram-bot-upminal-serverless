import { db, api, kv, tasks } from 'sdk';
import { eq, and, gt, inArray, sql } from 'sdk/db';
import {
  chats,
  managedBots,
  userVaults,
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
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { i18n, normalizeLang } from '../core/i18n/I18n.js';

export const DEFAULT_BOT_SETTINGS = {
  autoDeleteSeconds: null, // null = inherit platform default; 0 = disabled
  lastAutoDeleteSeconds: 30, // remembered when toggled off
  protectContent: false, // default false = forwarding/saving allowed
  forceJoinCacheTtl: null, // null = inherit platform default
  language: 'fa',
  languageMode: 'both', // 'both' | 'fa' | 'en' (forced single-language mode when 'fa' or 'en')
  messages: {
    welcome: '',
    admin_help: '',
    default_user: '',
    upload_processing: '',
    upload_success: '',
    delete_notice: '',
    force_join_prompt: '',
    relay_redirect_message: '',
    relay_button_text: '',
    relay_welcome_message: '',
  },
};

export function mergeBotSettings(raw = {}, platformSettings = {}) {
  const base = raw && typeof raw === 'object' ? raw : {};
  return {
    autoDeleteSeconds:
      base.autoDeleteSeconds !== null && base.autoDeleteSeconds !== undefined
        ? Number(base.autoDeleteSeconds)
        : Number(platformSettings.defaultAutoDeleteSeconds ?? 30),
    lastAutoDeleteSeconds: Number(base.lastAutoDeleteSeconds || platformSettings.defaultAutoDeleteSeconds || 30),
    protectContent: Boolean(base.protectContent ?? false),
    forceJoinCacheTtl:
      base.forceJoinCacheTtl !== null && base.forceJoinCacheTtl !== undefined
        ? Number(base.forceJoinCacheTtl)
        : Number(platformSettings.defaultForceJoinCacheTtl ?? 180),
    language: base.language || platformSettings.defaultLang || 'fa',
    languageMode: ['both', 'fa', 'en'].includes(base.languageMode) ? base.languageMode : 'both',
    messages: {
      ...DEFAULT_BOT_SETTINGS.messages,
      ...(base.messages && typeof base.messages === 'object' ? base.messages : {}),
    },
  };
}

/**
 * Resolves the effective language for a user inside a Managed Bot:
 * - If `botSettings.languageMode` is `'fa'` or `'en'`, strictly forces that language.
 * - Otherwise (`'both'`), uses saved `userRow.languageCode`, or for the bot owner on first entry
 *   inherits `botSettings.language` (from the Manager Bot) rather than Telegram's UI `language_code`.
 */
export function resolveManagedBotLang({ bot, botSettings = {}, userRow = null, telegramUser = null } = {}) {
  const mode = botSettings?.languageMode || 'both';
  if (mode === 'fa' || mode === 'en') return mode;

  const fallback = normalizeLang(botSettings?.language, 'fa');
  if (userRow?.languageCode) {
    return normalizeLang(userRow.languageCode, fallback);
  }
  const uid = Number(telegramUser?.id || userRow?.chatId || 0);
  if (bot?.ownerUserId && uid && uid === Number(bot.ownerUserId)) {
    return fallback;
  }
  return normalizeLang(telegramUser?.language_code, fallback);
}

/**
 * Computes a user's bot creation quota (free bots + Stars extra slots, bounded by hard cap).
 */
import { deleteManagedBotCascade, getUserBotQuota } from './ManagedBotCascade.js';
export { deleteManagedBotCascade, getUserBotQuota };

/**
 * Builds Telegram-compliant default Description (<= 512 chars) and About / short_description (<= 120 chars)
 * for newly created Managed Bots, crediting the Manager Bot's @username.
 */
export function buildDefaultManagedBotProfile({ role = 'uploader', lang = 'fa', managerUsername = '' } = {}) {
  const cleanManager = String(managerUsername || '').replace(/^@+/, '').trim();
  const isRelay = role === 'relay';

  const aboutKey = cleanManager
    ? (isRelay ? 'uploader:default_relay_about' : 'uploader:default_about')
    : (isRelay ? 'uploader:default_relay_about_plain' : 'uploader:default_about_plain');
  const descKey = cleanManager
    ? (isRelay ? 'uploader:default_relay_description' : 'uploader:default_description')
    : (isRelay ? 'uploader:default_relay_description_plain' : 'uploader:default_description_plain');

  const vars = { manager_username: cleanManager };
  const shortDescription = i18n.t(aboutKey, vars, lang).slice(0, 120);
  const description = i18n.t(descKey, vars, lang).slice(0, 512);
  return { description, shortDescription };
}

/**
 * Provision or update a Managed Bot after Telegram sends `managed_bot` / `managed_bot_created`.
 */
export async function provisionManagedBot({ ownerUserId, botUser, lang = 'fa' }) {
  const settings = await platformSettingsService.getAll();
  const existing = await db
    .select()
    .from(managedBots)
    .where(eq(managedBots.botId, Number(botUser.id)))
    .get();

  const ownerLockKey = `provision:owner:${Number(ownerUserId)}`;
  let acquiredOwnerLock = false;
  if (!existing) {
    if (!settings.allowNewBots) {
      return { ok: false, reason: 'NEW_BOTS_DISABLED' };
    }
    // Prevent concurrent new-bot creations by the same user from racing past the free bot quota
    acquiredOwnerLock = await kv.add(ownerLockKey, Number(botUser.id), { ttl: 10 }).catch(() => true);
    if (!acquiredOwnerLock) {
      const lockedBotId = await kv.get(ownerLockKey).catch(() => null);
      if (Number(lockedBotId) !== Number(botUser.id)) {
        const quota = await getUserBotQuota(ownerUserId, settings);
        return { ok: false, reason: 'LIMIT_REACHED', max: quota.effectiveLimit, quota };
      }
    }
    const quota = await getUserBotQuota(ownerUserId, settings);
    if (!quota.canCreate) {
      if (acquiredOwnerLock) await kv.delete(ownerLockKey).catch(() => {});
      return { ok: false, reason: 'LIMIT_REACHED', max: quota.effectiveLimit, quota };
    }
  }

  let token;
  try {
    // Retrieve Managed Bot token via Telegram Bot API `getManagedBotToken`
    token = await api.getManagedBotToken({ user_id: Number(botUser.id) });
    if (!token || typeof token !== 'string') {
      throw new Error('Failed to obtain managed bot token from Telegram');
    }
  } catch (err) {
    if (acquiredOwnerLock) await kv.delete(ownerLockKey).catch(() => {});
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const botSettings = existing?.settings || {
    ...DEFAULT_BOT_SETTINGS,
    language: lang,
  };

  // Check if the user initiated creation from BotRelayActivity (creating a Relay Bot)
  let role = existing?.role || 'uploader';
  let targetBotId = existing?.targetBotId ?? null;
  let consumedPendingRole = false;
  if (!existing) {
    try {
      const pending = await kv.get(`pending_bot_role:${ownerUserId}`);
      if (pending && pending.role === 'relay') {
        role = 'relay';
        targetBotId = pending.targetBotId ? Number(pending.targetBotId) : null;
        consumedPendingRole = true;
      }
    } catch {}
  }

  const nextStatus = existing?.status === 'suspended' ? 'suspended' : 'active';

  await db
    .insert(managedBots)
    .values({
      botId: Number(botUser.id),
      ownerUserId: Number(ownerUserId),
      username: botUser.username || `bot_${botUser.id}`,
      firstName: botUser.first_name || botUser.username || 'Uploader Bot',
      token,
      role,
      targetBotId,
      status: nextStatus,
      lastUpdateId: existing?.lastUpdateId || 0,
      nextPollAt: nowSec,
      lastActivityAt: new Date(),
      lastError: null,
      settings: botSettings,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: managedBots.botId,
      set: {
        ownerUserId: Number(ownerUserId),
        username: botUser.username || `bot_${botUser.id}`,
        firstName: botUser.first_name || botUser.username || 'Uploader Bot',
        token,
        ...(existing?.status === 'revoked' ? { status: 'active' } : {}),
        nextPollAt: nowSec,
        lastError: null,
        updatedAt: new Date(),
      },
    })
    .run();

  if (consumedPendingRole) {
    await kv.delete(`pending_bot_role:${ownerUserId}`).catch(() => {});
  }
  if (acquiredOwnerLock) {
    await kv.delete(ownerLockKey).catch(() => {});
  }

  // Deduplicate initial Telegram setup & poller wakeup when both
  // `managed_bot` and `message.managed_bot_created` fire simultaneously.
  const firstInit = await kv.add(`provision:${botUser.id}`, 1, { ttl: 15 });
  if (firstInit) {
    const client = new BotApiClient(token);
    const setupTasks = [
      client.deleteWebhook({ drop_pending_updates: false }).catch((err) => {
        console.warn('Initial deleteWebhook warning:', err?.message || err);
      }),
      client.setMyCommands({
        commands: [{ command: 'start', description: lang === 'fa' ? 'شروع / دریافت فایل' : 'Start / Get File' }],
      }).catch((err) => {
        console.warn('Initial setMyCommands warning:', err?.message || err);
      }),
    ];

    // Set default Description & About only on brand-new bot creation so user edits later are preserved
    if (!existing) {
      setupTasks.push(
        (async () => {
          const managerUsername = await getManagerBotUsername();
          const { description, shortDescription } = buildDefaultManagedBotProfile({
            role,
            lang,
            managerUsername,
          });
          await Promise.allSettled([
            client.setMyShortDescription({ short_description: shortDescription }).catch((err) => {
              console.warn('setMyShortDescription warning:', err?.message || err);
            }),
            client.setMyDescription({ description }).catch((err) => {
              console.warn('setMyDescription warning:', err?.message || err);
            }),
          ]);
        })().catch((err) => {
          console.warn('Initial managed bot profile warning:', err?.message || err);
        }),
      );
    }

    await Promise.allSettled(setupTasks);

    // Wake up the serverless poller immediately:
    // - If no active poller chain is running (or last heartbeat saw activeBots === 0 and exited),
    //   restart the master polling chain.
    // - Otherwise, dispatch an immediate targeted shard for this bot so its first /start does not
    //   wait for the next master tick or queue behind other bots.
    try {
      const wakeNowSec = Math.floor(Date.now() / 1000);
      const hb = await kv.get('poller:heartbeat');
      const hbFresh = Boolean(hb?.at && Number(hb.activeBots || 0) > 0 && wakeNowSec - Number(hb.at) < 10);
      if (!hbFresh) {
        await tasks.enqueue('pollManagedBots', { trigger: 'provision' });
      } else if (nextStatus === 'active') {
        await tasks.enqueue('pollManagedBots', {
          shardBotIds: [Number(botUser.id)],
          trigger: 'provision_shard',
        });
      }
    } catch {
      // Task might not be deployed yet during local run
    }
  }

  const saved = await db
    .select()
    .from(managedBots)
    .where(eq(managedBots.botId, Number(botUser.id)))
    .get();

  return { ok: true, bot: saved, isNew: !existing };
}

export async function syncOwnerLanguageToManagedBots(ownerUserId, lang) {
  const uid = Number(ownerUserId);
  const owned = await db
    .select()
    .from(managedBots)
    .where(eq(managedBots.ownerUserId, uid))
    .all();

  for (const bot of owned) {
    const rawSettings = bot.settings && typeof bot.settings === 'object' ? bot.settings : {};
    // Respect forced single-language bots; only sync language for bilingual ('both') bots
    if (rawSettings.languageMode === 'fa' || rawSettings.languageMode === 'en') {
      continue;
    }
    const nextSettings = {
      ...rawSettings,
      language: lang,
    };
    await db
      .update(managedBots)
      .set({ settings: nextSettings, updatedAt: new Date() })
      .where(eq(managedBots.botId, bot.botId))
      .run();

    await db
      .update(botChats)
      .set({ languageCode: lang, updatedAt: new Date() })
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, uid)))
      .run();
  }
}

export async function rotateManagedBotToken(botId) {
  const bot = await db
    .select()
    .from(managedBots)
    .where(eq(managedBots.botId, Number(botId)))
    .get();
  if (!bot) throw new Error('Managed bot not found');

  const newToken = await api.replaceManagedBotToken({ user_id: Number(botId) });
  await db
    .update(managedBots)
    .set({
      token: newToken,
      status: bot.status === 'revoked' ? 'active' : bot.status,
      lastError: null,
      nextPollAt: Math.floor(Date.now() / 1000),
      updatedAt: new Date(),
    })
    .where(eq(managedBots.botId, Number(botId)))
    .run();

  return newToken;
}

export async function getManagedBotStats(botId) {
  const id = Number(botId);
  const [vaultsCount, filesCount, fjCount, adminsCount, usersCount, dlRow] = await Promise.all([
    db.$count(botVaultChannels, eq(botVaultChannels.botId, id)),
    db.$count(botFiles, eq(botFiles.botId, id)),
    db.$count(botForceJoinChannels, eq(botForceJoinChannels.botId, id)),
    db.$count(botAdmins, eq(botAdmins.botId, id)),
    db.$count(botChats, eq(botChats.botId, id)),
    db.get(sql`SELECT COALESCE(SUM(download_count), 0) AS total FROM bot_files WHERE bot_id = ${id}`),
  ]);

  return {
    vaultsCount,
    filesCount,
    forceJoinCount: fjCount,
    adminsCount,
    usersCount,
    downloadsCount: Number(dlRow?.total || 0),
  };
}

export async function getUserPortfolioStats(ownerUserId) {
  const bots = await db
    .select({ botId: managedBots.botId })
    .from(managedBots)
    .where(eq(managedBots.ownerUserId, Number(ownerUserId)))
    .all();

  if (bots.length === 0) {
    return { botsCount: 0, filesCount: 0, downloadsCount: 0 };
  }

  let filesCount = 0;
  let downloadsCount = 0;
  for (const b of bots) {
    const row = await db.get(
      sql`SELECT COUNT(*) AS files, COALESCE(SUM(download_count), 0) AS downloads FROM bot_files WHERE bot_id = ${b.botId}`,
    );
    filesCount += Number(row?.files || 0);
    downloadsCount += Number(row?.downloads || 0);
  }

  return { botsCount: bots.length, filesCount, downloadsCount };
}

/**
 * Resolve and cache the Manager Bot's @username so Managed Bots can link back directly.
 */
export async function getManagerBotUsername() {
  const cached = await kv.get('manager:username');
  if (cached && typeof cached === 'string') return cached;
  try {
    const me = await api.getMe();
    if (me?.username) {
      await kv.set('manager:username', me.username, { ttl: 86400 });
      return me.username;
    }
  } catch {}
  return '';
}

/**
 * Resolve the public download link username for an Uploader Bot:
 * returns an active linked Relay Bot's username if one exists, otherwise the Uploader Bot's own username.
 */
export async function resolvePublicBotUsername(uploaderBot) {
  const relay = await db
    .select()
    .from(managedBots)
    .where(
      and(
        eq(managedBots.role, 'relay'),
        eq(managedBots.targetBotId, Number(uploaderBot.botId)),
        eq(managedBots.status, 'active'),
      ),
    )
    .get();
  return relay?.username || uploaderBot.username;
}

/**
 * Upsert an independent user-owned vault in `user_vaults` and return its row.
 */
export async function upsertUserVault({ ownerUserId, chatId, title }) {
  const uid = Number(ownerUserId);
  const cid = Number(chatId);
  const existing = await db
    .select()
    .from(userVaults)
    .where(and(eq(userVaults.ownerUserId, uid), eq(userVaults.chatId, cid)))
    .get();

  if (existing) {
    await db
      .update(userVaults)
      .set({ title: title || existing.title, isActive: true, updatedAt: new Date() })
      .where(eq(userVaults.id, existing.id))
      .run();
    return { ...existing, title: title || existing.title, isActive: true };
  }

  const inserted = await db
    .insert(userVaults)
    .values({
      ownerUserId: uid,
      chatId: cid,
      title: title || String(cid),
      isActive: true,
      updatedAt: new Date(),
    })
    .returning();
  return inserted?.[0] || null;
}

/**
 * Count files whose vault copies live in any of `targetBotId`'s attached vaults
 * but currently belong to an archived (botId = 0) or different bot owned by `ownerUserId`.
 */
export async function countTransferableFilesForBot(ownerUserId, targetBotId) {
  const uid = Number(ownerUserId);
  const targetId = Number(targetBotId);
  const vaults = await db
    .select({ chatId: botVaultChannels.chatId })
    .from(botVaultChannels)
    .where(eq(botVaultChannels.botId, targetId))
    .all();
  if (vaults.length === 0) return 0;

  const vaultChatIds = vaults.map((v) => Number(v.chatId));
  const ownerBots = await db
    .select({ botId: managedBots.botId })
    .from(managedBots)
    .where(eq(managedBots.ownerUserId, uid))
    .all();
  const allowedSourceBots = [0, ...ownerBots.map((b) => Number(b.botId))].filter((id) => id !== targetId);
  if (allowedSourceBots.length === 0) return 0;

  const candidateCopies = await db
    .select({ fileId: botFileVaultMessages.fileId, botId: botFileVaultMessages.botId })
    .from(botFileVaultMessages)
    .where(
      and(
        inArray(botFileVaultMessages.vaultChatId, vaultChatIds),
        inArray(botFileVaultMessages.botId, allowedSourceBots),
      ),
    )
    .all();

  const candidateFileIds = [...new Set(candidateCopies.map((c) => Number(c.fileId)))];
  if (candidateFileIds.length === 0) return 0;

  const ownedBotSet = new Set(ownerBots.map((b) => Number(b.botId)));
  let count = 0;
  const CHUNK = 400;
  for (let i = 0; i < candidateFileIds.length; i += CHUNK) {
    const slice = candidateFileIds.slice(i, i + CHUNK);
    const files = await db
      .select({ id: botFiles.id, botId: botFiles.botId, ownerUserId: botFiles.ownerUserId })
      .from(botFiles)
      .where(inArray(botFiles.id, slice))
      .all();

    for (const file of files) {
      if (Number(file.botId) === 0) {
        if (Number(file.ownerUserId) === uid) count++;
      } else if (ownedBotSet.has(Number(file.botId)) && (!file.ownerUserId || Number(file.ownerUserId) === uid)) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Transfer/adopt all matching files whose vault copies reside in `targetBotId`'s attached vaults.
 */
export async function transferFilesToBot(ownerUserId, targetBotId) {
  const targetId = Number(targetBotId);
  const uid = Number(ownerUserId);
  const vaults = await db
    .select({ chatId: botVaultChannels.chatId })
    .from(botVaultChannels)
    .where(eq(botVaultChannels.botId, targetId))
    .all();
  if (vaults.length === 0) return 0;

  const vaultChatIds = vaults.map((v) => Number(v.chatId));
  const ownerBots = await db
    .select({ botId: managedBots.botId })
    .from(managedBots)
    .where(eq(managedBots.ownerUserId, uid))
    .all();
  const ownedBotSet = new Set(ownerBots.map((b) => Number(b.botId)));
  if (!ownedBotSet.has(targetId)) return 0;
  const allowedSourceBots = [0, ...ownedBotSet].filter((id) => id !== targetId);
  if (allowedSourceBots.length === 0) return 0;

  const candidateCopies = await db
    .select({ fileId: botFileVaultMessages.fileId })
    .from(botFileVaultMessages)
    .where(
      and(
        inArray(botFileVaultMessages.vaultChatId, vaultChatIds),
        inArray(botFileVaultMessages.botId, allowedSourceBots),
      ),
    )
    .all();
  const fileIdsToTransfer = [...new Set(candidateCopies.map((c) => Number(c.fileId)))];

  let transferred = 0;
  for (const fid of fileIdsToTransfer) {
    const file = await db.select().from(botFiles).where(eq(botFiles.id, fid)).get();
    if (!file) continue;
    // Strict ownership verification: archived files (botId = 0) MUST explicitly belong to uid
    if (Number(file.botId) === 0) {
      if (Number(file.ownerUserId) !== uid) continue;
    } else if (!ownedBotSet.has(Number(file.botId)) || (file.ownerUserId && Number(file.ownerUserId) !== uid)) {
      continue;
    }

    await db
      .update(botFiles)
      .set({ botId: targetId, ownerUserId: uid, updatedAt: new Date() })
      .where(eq(botFiles.id, fid))
      .run();
    // CRITICAL: Delete Private Chat copies (vaultChatId > 0) before migrating botId!
    // Private chat message_ids are scoped per bot-user chat; keeping them on a new bot
    // would point to unrelated messages in the owner's PV with the new bot (data leak).
    await db
      .delete(botFileVaultMessages)
      .where(and(eq(botFileVaultMessages.fileId, fid), gt(botFileVaultMessages.vaultChatId, 0)))
      .run();
    await db
      .update(botFileVaultMessages)
      .set({ botId: targetId })
      .where(eq(botFileVaultMessages.fileId, fid))
      .run();
    transferred++;
  }
  return transferred;
}

/**
 * Cascade delete a Managed Bot.
 * When `preserveFiles = true` (default safe mode):
 * - Independent `user_vaults` are preserved.
 * - `bot_files` and `bot_file_vault_messages` are archived (`botId = 0`, `ownerUserId = owner`)
 *   so they can be adopted in 1 tap by a replacement bot sharing the same vault!
 * - Any Relay Bot targeting this bot is safely detached (`targetBotId = null`).
 */


export async function deleteFileCascade(botId, fileId) {
  const bId = Number(botId);
  const fId = Number(fileId);
  await db
    .delete(botFileVaultMessages)
    .where(and(eq(botFileVaultMessages.fileId, fId), eq(botFileVaultMessages.botId, bId)))
    .run();
  await db
    .delete(botFiles)
    .where(and(eq(botFiles.id, fId), eq(botFiles.botId, bId)))
    .run();

  // Keep any bot_batches referencing this file in sync (remove stale id or empty batch)
  try {
    const batches = await db
      .select({ id: botBatches.id, fileIds: botBatches.fileIds })
      .from(botBatches)
      .where(eq(botBatches.botId, bId))
      .all();
    for (const batch of batches || []) {
      if (!Array.isArray(batch.fileIds)) continue;
      const nextIds = batch.fileIds.filter((id) => Number(id) !== fId);
      if (nextIds.length === batch.fileIds.length) continue;
      if (nextIds.length === 0) {
        await db.delete(botBatches).where(eq(botBatches.id, batch.id)).run();
      } else {
        await db.update(botBatches).set({ fileIds: nextIds }).where(eq(botBatches.id, batch.id)).run();
      }
    }
  } catch {
    // Non-fatal cleanup
  }
}

export async function deleteBatchCascade(botId, batchId) {
  const bId = Number(botId);
  const pId = Number(batchId);
  const batch = await db
    .select()
    .from(botBatches)
    .where(and(eq(botBatches.id, pId), eq(botBatches.botId, bId)))
    .get();
  if (!batch) return;

  const candidateIds = Array.isArray(batch.fileIds)
    ? batch.fileIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)
    : [];

  await db.delete(botBatches).where(and(eq(botBatches.id, pId), eq(botBatches.botId, bId))).run();

  if (candidateIds.length === 0) return;

  // Preserve any file still referenced by another batch of the same bot
  const otherBatches = await db
    .select({ fileIds: botBatches.fileIds })
    .from(botBatches)
    .where(eq(botBatches.botId, bId))
    .all();
  const stillReferenced = new Set();
  for (const ob of otherBatches || []) {
    if (!Array.isArray(ob.fileIds)) continue;
    for (const id of ob.fileIds) stillReferenced.add(Number(id));
  }

  const toDelete = candidateIds.filter((id) => !stillReferenced.has(id));
  const CHUNK = 400;
  for (let i = 0; i < toDelete.length; i += CHUNK) {
    const slice = toDelete.slice(i, i + CHUNK);
    await db
      .delete(botFileVaultMessages)
      .where(and(eq(botFileVaultMessages.botId, bId), inArray(botFileVaultMessages.fileId, slice)))
      .run();
    await db
      .delete(botFiles)
      .where(and(eq(botFiles.botId, bId), inArray(botFiles.id, slice)))
      .run();
  }
}

export async function deleteForceJoinChannelCascade(botId, channelId) {
  await db
    .delete(botForceJoinMembers)
    .where(and(eq(botForceJoinMembers.channelId, Number(channelId)), eq(botForceJoinMembers.botId, Number(botId))))
    .run();
  await db
    .delete(botForceJoinChannels)
    .where(and(eq(botForceJoinChannels.id, Number(channelId)), eq(botForceJoinChannels.botId, Number(botId))))
    .run();
}
