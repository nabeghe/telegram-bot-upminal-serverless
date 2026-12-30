import { db, api, kv, tasks, EndpointError } from 'sdk';
import { eq, and, desc, asc, inArray, sql } from 'sdk/db';
import {
  chats,
  userSessions,
  botChats,
  botAdmins,
  userVaults,
  botVaultChannels,
  platformAdmins,
  platformSettings,
  managedBots,
  botFiles,
  botBatches,
  botFileVaultMessages,
  botForceJoinChannels,
  botForceJoinMembers,
  globalForceJoinChannels,
  globalForceJoinMembers,
  globalForceJoinLogs,
  scheduledDeletions,
  starPayments,
  broadcastJobs,
  botCleanups,
} from '../../tgcloud/schema.js';
import { adminManager, ALL_ADMIN_PERMISSIONS } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { deleteManagedBotCascade } from '../services/ManagedBotCascade.js';
import { computeReorderUpdates, nextSortOrder } from '../utils/sortOrder.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import {
  normalizeBroadcastFilters,
  normalizeBroadcastOptions,
  buildRecipientWhereConditions,
  deliverBroadcastMessage,
} from '../services/BroadcastService.js';

const PLACEHOLDER_RESET_PASSWORDS = new Set(['change_me_to_a_strong_password', 'changeme', 'password', '123456']);

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const maxLen = Math.max(sa.length, sb.length);
  if (maxLen === 0) return false;
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function parseFiniteInt(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

async function requirePerm(userId, perm) {
  const ok = await adminManager.hasPermission(userId, perm);
  if (!ok) {
    throw new EndpointError('Forbidden: insufficient admin permissions', { code: 'FORBIDDEN', required: perm });
  }
}

export default async function adminEndpoint(input = {}, ctx = {}) {
  const user = ctx?.initData?.user;
  if (!user?.id) {
    throw new EndpointError('Unauthorized caller', { code: 'UNAUTHORIZED' });
  }

  const callerId = Number(user.id);
  const profile = await adminManager.getAdminProfile(callerId);
  if (!profile) {
    throw new EndpointError('Admin access required', { code: 'FORBIDDEN' });
  }

  const action = String(input.action || 'bootstrap');
  const payload = input.payload || {};

  switch (action) {
    case 'bootstrap':
    case 'getDashboard': {
      const canViewDashboard = await adminManager.hasPermission(callerId, 'dashboard.view');
      const canManageSettings = await adminManager.hasPermission(callerId, 'settings.manage');
      if (action === 'getDashboard' && !canViewDashboard) {
        throw new EndpointError('Forbidden: insufficient admin permissions', {
          code: 'FORBIDDEN',
          required: 'dashboard.view',
        });
      }

      const [callerChat, defaultLangVal] = await Promise.all([
        db.select({ languageCode: chats.languageCode }).from(chats).where(eq(chats.chatId, callerId)).get(),
        platformSettingsService.get('defaultLang'),
      ]);

      let stats = null;
      if (canViewDashboard) {
        const [
          totalUsers,
          activeUsers,
          blockedUsers,
          bannedUsers,
          totalBots,
          activeBots,
          suspendedBots,
          totalFiles,
          dlRow,
          activeSponsors,
          pendingDeletions,
          heartbeat,
        ] = await Promise.all([
          db.$count(chats, eq(chats.type, 'private')),
          db.$count(chats, and(eq(chats.type, 'private'), eq(chats.status, 'active'))),
          db.$count(chats, and(eq(chats.type, 'private'), eq(chats.status, 'blocked'))),
          db.$count(chats, and(eq(chats.type, 'private'), eq(chats.isBanned, true))),
          db.$count(managedBots),
          db.$count(managedBots, eq(managedBots.status, 'active')),
          db.$count(managedBots, eq(managedBots.status, 'suspended')),
          db.$count(botFiles),
          db.get(sql`SELECT COALESCE(SUM(download_count), 0) AS total FROM bot_files`),
          db.$count(globalForceJoinChannels, eq(globalForceJoinChannels.isActive, true)),
          db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'pending')),
          kv.get('poller:heartbeat'),
        ]);

        stats = {
          totalUsers,
          activeUsers,
          blockedUsers,
          bannedUsers,
          totalBots,
          activeBots,
          suspendedBots,
          totalFiles,
          totalDownloads: Number(dlRow?.total || 0),
          activeSponsors,
          pendingDeletions,
          pollerHeartbeat: heartbeat || null,
        };
      }

      const settings = canManageSettings ? await platformSettingsService.getAll() : {};
      const resolvedLang =
        callerChat?.languageCode === 'en'
          ? 'en'
          : callerChat?.languageCode === 'fa'
            ? 'fa'
            : defaultLangVal === 'en'
              ? 'en'
              : 'fa';

      return {
        admin: profile,
        lang: resolvedLang,
        allPermissions: ALL_ADMIN_PERMISSIONS,
        stats,
        settings,
      };
    }

    case 'listSponsorChannels': {
      await requirePerm(callerId, 'sponsor.manage');
      const rows = await db
        .select()
        .from(globalForceJoinChannels)
        .orderBy(asc(globalForceJoinChannels.sortOrder), asc(globalForceJoinChannels.id))
        .all();
      return { items: rows };
    }

    case 'upsertSponsorChannel': {
      await requirePerm(callerId, 'sponsor.manage');
      const title = String(payload.title || '').trim();
      const inviteLink = String(payload.inviteLink || '').trim();
      if (!title || !/^https?:\/\//i.test(inviteLink)) {
        throw new EndpointError('Valid title and https:// inviteLink are required', { code: 'INVALID_INPUT' });
      }

      const checkMode = ['real_check', 'soft_once', 'soft_cooldown'].includes(payload.checkMode)
        ? payload.checkMode
        : 'real_check';
      const applyOn = ['all', 'manager', 'both', 'uploader', 'relay'].includes(payload.applyOn)
        ? payload.applyOn
        : 'all';
      const targetScope = payload.targetScope === 'selected' ? 'selected' : 'all';
      const targetBotIds = Array.isArray(payload.targetBotIds)
        ? payload.targetBotIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : [];

      let parsedChatId = null;
      if (payload.chatId !== null && payload.chatId !== undefined && String(payload.chatId).trim() !== '') {
        const cid = Number(payload.chatId);
        if (!Number.isSafeInteger(cid) || cid === 0) {
          throw new EndpointError('chatId must be a valid numeric Telegram Chat ID (e.g. -1001234567890)', {
            code: 'INVALID_INPUT',
          });
        }
        parsedChatId = cid;
      }

      if (checkMode === 'real_check' && !parsedChatId) {
        throw new EndpointError('chatId is required when checkMode is real_check', {
          code: 'INVALID_INPUT',
        });
      }

      const hasExplicitSortOrder =
        payload.sortOrder !== undefined && payload.sortOrder !== null && String(payload.sortOrder).trim() !== '';

      const baseValues = {
        title: title.slice(0, 80),
        inviteLink: inviteLink.slice(0, 300),
        chatId: parsedChatId,
        checkMode,
        applyOn,
        cooldownHours: Math.max(1, parseFiniteInt(payload.cooldownHours, 24)),
        targetScope,
        targetBotIds,
        targetImpressions: Math.max(0, parseFiniteInt(payload.targetImpressions, 0)),
        isActive: payload.isActive !== false,
        updatedAt: new Date(),
      };

      if (payload.id) {
        const targetId = Number(payload.id);
        const existing = await db
          .select()
          .from(globalForceJoinChannels)
          .where(eq(globalForceJoinChannels.id, targetId))
          .get();
        if (!existing) {
          throw new EndpointError('Sponsor channel not found', { code: 'NOT_FOUND' });
        }
        const sortOrder = hasExplicitSortOrder
          ? parseFiniteInt(payload.sortOrder, existing.sortOrder ?? 0)
          : (existing.sortOrder ?? 0);
        await db
          .update(globalForceJoinChannels)
          .set({ ...baseValues, sortOrder })
          .where(eq(globalForceJoinChannels.id, targetId))
          .run();
        if (existing.chatId !== parsedChatId || existing.checkMode !== checkMode) {
          await db.delete(globalForceJoinMembers).where(eq(globalForceJoinMembers.channelId, targetId)).run();
        }
      } else {
        let sortOrder;
        if (hasExplicitSortOrder) {
          sortOrder = parseFiniteInt(payload.sortOrder, 0);
        } else {
          const existingRows = await db
            .select({ sortOrder: globalForceJoinChannels.sortOrder })
            .from(globalForceJoinChannels)
            .all();
          sortOrder = nextSortOrder(existingRows);
        }
        await db.insert(globalForceJoinChannels).values({ ...baseValues, sortOrder }).run();
      }

      const items = await db
        .select()
        .from(globalForceJoinChannels)
        .orderBy(asc(globalForceJoinChannels.sortOrder), asc(globalForceJoinChannels.id))
        .all();
      return { items };
    }

    case 'reorderSponsorChannel': {
      await requirePerm(callerId, 'sponsor.manage');
      const id = Number(payload.id);
      const direction = payload.direction === 'up' || payload.direction === 'down' ? payload.direction : null;
      if (!id || !direction) {
        throw new EndpointError('Valid id and direction (up|down) are required', { code: 'INVALID_INPUT' });
      }
      const rows = await db
        .select()
        .from(globalForceJoinChannels)
        .orderBy(asc(globalForceJoinChannels.sortOrder), asc(globalForceJoinChannels.id))
        .all();
      const { moved, ordered, updates } = computeReorderUpdates(rows, id, direction);
      if (moved && updates.length > 0) {
        const now = new Date();
        for (const u of updates) {
          await db
            .update(globalForceJoinChannels)
            .set({ sortOrder: u.sortOrder, updatedAt: now })
            .where(eq(globalForceJoinChannels.id, u.id))
            .run();
        }
      }
      return { items: ordered };
    }

    case 'deleteSponsorChannel': {
      await requirePerm(callerId, 'sponsor.manage');
      const id = Number(payload.id);
      if (!id) throw new EndpointError('Channel id required', { code: 'INVALID_INPUT' });
      await db.delete(globalForceJoinMembers).where(eq(globalForceJoinMembers.channelId, id)).run();
      await db.delete(globalForceJoinLogs).where(eq(globalForceJoinLogs.channelId, id)).run();
      await db.delete(globalForceJoinChannels).where(eq(globalForceJoinChannels.id, id)).run();
      return { deleted: id };
    }

    case 'getBackgroundMonitor': {
      await requirePerm(callerId, 'dashboard.view');
      const [
        pollerHb,
        watchdogHb,
        deletionsHb,
        healthCheckHb,
        pendingCount,
        doneCount,
        failedCount,
        recentDeletions,
        globalCacheCount,
        botCacheCount,
        starsRow,
        pendingBotCleanups,
        runningBotCleanups,
      ] = await Promise.all([
        kv.get('poller:heartbeat'),
        kv.get('watchdog:heartbeat'),
        kv.get('deletions:heartbeat'),
        kv.get('healthcheck:last_run'),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'pending')),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'done')),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'failed')),
        db.select().from(scheduledDeletions).orderBy(desc(scheduledDeletions.id)).limit(25).all(),
        db.$count(globalForceJoinMembers),
        db.$count(botForceJoinMembers),
        db.get(sql`SELECT COUNT(*) AS txCount, COALESCE(SUM(amount), 0) AS totalStars FROM star_payments`),
        db.$count(botCleanups, eq(botCleanups.status, 'pending')),
        db.$count(botCleanups, eq(botCleanups.status, 'running')),
      ]);

      return {
        nowSec: Math.floor(Date.now() / 1000),
        pollerHeartbeat: pollerHb || null,
        watchdogHeartbeat: watchdogHb || null,
        deletionsHeartbeat: deletionsHb || null,
        healthCheck: healthCheckHb || null,
        botCleanups: { active: pendingBotCleanups + runningBotCleanups },
        queue: { pending: pendingCount, done: doneCount, failed: failedCount },
        recentDeletions,
        caches: { globalForceJoin: globalCacheCount, botForceJoin: botCacheCount },
        stars: {
          txCount: Number(starsRow?.txCount || 0),
          totalStars: Number(starsRow?.totalStars || 0),
        },
      };
    }

    case 'clearForceJoinCache': {
      await requirePerm(callerId, 'sponsor.manage');
      const scope = String(payload.scope || 'all');
      if (scope === 'global' || scope === 'all') {
        await db.delete(globalForceJoinMembers).run();
      }
      if (scope === 'bot' || scope === 'all') {
        await db.delete(botForceJoinMembers).run();
      }
      return { cleared: scope };
    }

    case 'runCleanupNow': {
      await requirePerm(callerId, 'settings.manage');
      await tasks.enqueue('cleanupDeletions', { trigger: 'admin' });
      return { ok: true };
    }

    case 'wakePollerNow': {
      await requirePerm(callerId, 'settings.manage');
      await kv.delete('poller:lease');
      await kv.delete('poller:next_tick');
      await tasks.enqueue('pollManagedBots', { trigger: 'admin' });
      return { ok: true };
    }

    case 'runBotHealthCheckNow': {
      await requirePerm(callerId, 'settings.manage');
      await kv.delete('healthcheck:lock');
      await tasks.enqueue('checkBotsHealth', { force: true, trigger: 'admin' });
      return { ok: true };
    }

    case 'purgeCompletedDeletions': {
      await requirePerm(callerId, 'settings.manage');
      await db.delete(scheduledDeletions).where(eq(scheduledDeletions.status, 'done')).run();
      return { ok: true };
    }

    case 'grantExtraBotSlots': {
      await requirePerm(callerId, 'users.manage');
      const chatId = Number(payload.chatId);
      const rawDelta = payload.delta === undefined || payload.delta === null ? 1 : Number(payload.delta);
      if (!Number.isSafeInteger(chatId) || chatId <= 0 || !Number.isFinite(rawDelta)) {
        throw new EndpointError('Valid chatId and delta required', { code: 'INVALID_INPUT' });
      }
      const delta = Math.max(-100, Math.min(100, Math.trunc(rawDelta)));
      const existingUser = await db.select({ chatId: chats.chatId }).from(chats).where(eq(chats.chatId, chatId)).get();
      if (!existingUser) {
        throw new EndpointError('User not found', { code: 'NOT_FOUND' });
      }
      await db
        .update(chats)
        .set({
          extraBotSlots: sql`MAX(0, COALESCE(${chats.extraBotSlots}, 0) + ${delta})`,
          updatedAt: new Date(),
        })
        .where(eq(chats.chatId, chatId))
        .run();
      const updated = await db.select().from(chats).where(eq(chats.chatId, chatId)).get();
      return { chatId, extraBotSlots: updated?.extraBotSlots || 0 };
    }

    case 'listManagedBots': {
      await requirePerm(callerId, 'bots.manage');
      const q = String(payload.q || '').trim().toLowerCase();
      const page = Math.max(0, parseFiniteInt(payload.page, 0));
      const pageSize = Math.max(5, Math.min(50, parseFiniteInt(payload.pageSize, 20)));

      const pattern = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      const whereClause = q
        ? sql`(LOWER(COALESCE(${managedBots.username}, '')) LIKE ${pattern} ESCAPE '\\' OR LOWER(COALESCE(${managedBots.firstName}, '')) LIKE ${pattern} ESCAPE '\\' OR CAST(${managedBots.botId} AS TEXT) LIKE ${pattern} ESCAPE '\\' OR CAST(${managedBots.ownerUserId} AS TEXT) LIKE ${pattern} ESCAPE '\\')`
        : undefined;

      const [total, slice] = await Promise.all([
        whereClause ? db.$count(managedBots, whereClause) : db.$count(managedBots),
        (whereClause
          ? db
              .select({
                id: managedBots.id,
                botId: managedBots.botId,
                ownerUserId: managedBots.ownerUserId,
                username: managedBots.username,
                firstName: managedBots.firstName,
                role: managedBots.role,
                targetBotId: managedBots.targetBotId,
                status: managedBots.status,
                suspendReason: managedBots.suspendReason,
                lastError: managedBots.lastError,
                lastActivityAt: managedBots.lastActivityAt,
                createdAt: managedBots.createdAt,
              })
              .from(managedBots)
              .where(whereClause)
          : db
              .select({
                id: managedBots.id,
                botId: managedBots.botId,
                ownerUserId: managedBots.ownerUserId,
                username: managedBots.username,
                firstName: managedBots.firstName,
                role: managedBots.role,
                targetBotId: managedBots.targetBotId,
                status: managedBots.status,
                suspendReason: managedBots.suspendReason,
                lastError: managedBots.lastError,
                lastActivityAt: managedBots.lastActivityAt,
                createdAt: managedBots.createdAt,
              })
              .from(managedBots)
        )
          .orderBy(desc(managedBots.createdAt))
          .limit(pageSize)
          .offset(page * pageSize)
          .all(),
      ]);

      const items = [];
      for (const b of slice) {
        const [agg, usersCount] = await Promise.all([
          db.get(
            sql`SELECT COUNT(*) AS files, COALESCE(SUM(download_count), 0) AS downloads FROM bot_files WHERE bot_id = ${b.botId}`,
          ),
          db.$count(
            botChats,
            and(eq(botChats.botId, b.botId), eq(botChats.type, 'private'), eq(botChats.status, 'active')),
          ),
        ]);
        items.push({
          ...b,
          filesCount: Number(agg?.files || 0),
          downloadsCount: Number(agg?.downloads || 0),
          usersCount,
        });
      }
      return { items, total, page, pageSize };
    }

    case 'toggleBotSuspend': {
      await requirePerm(callerId, 'bots.manage');
      const botId = Number(payload.botId);
      if (!Number.isSafeInteger(botId) || botId <= 0) {
        throw new EndpointError('Valid botId required', { code: 'INVALID_INPUT' });
      }
      const bot = await db.select().from(managedBots).where(eq(managedBots.botId, botId)).get();
      if (!bot) throw new EndpointError('Managed bot not found', { code: 'NOT_FOUND' });

      const suspend = bot.status !== 'suspended';
      await db
        .update(managedBots)
        .set({
          status: suspend ? 'suspended' : 'active',
          suspendReason: suspend ? String(payload.reason || 'Suspended by admin').slice(0, 200) : null,
          nextPollAt: suspend ? bot.nextPollAt : Math.floor(Date.now() / 1000),
          updatedAt: new Date(),
        })
        .where(eq(managedBots.botId, botId))
        .run();

      if (!suspend) {
        await tasks.enqueue('pollManagedBots', { trigger: 'unsuspend' }).catch(() => {});
      }

      return { botId, status: suspend ? 'suspended' : 'active' };
    }

    case 'deleteManagedBot': {
      await requirePerm(callerId, 'bots.manage');
      const botId = Number(payload.botId);
      if (!Number.isSafeInteger(botId) || botId <= 0) {
        throw new EndpointError('Valid botId required', { code: 'INVALID_INPUT' });
      }
      const result = await deleteManagedBotCascade(botId, { reason: 'admin', background: true });
      return { deleted: botId, ...result };
    }

    case 'listUsers': {
      await requirePerm(callerId, 'users.manage');
      const q = String(payload.q || '').trim().toLowerCase();
      const page = Math.max(0, parseFiniteInt(payload.page, 0));
      const pageSize = Math.max(5, Math.min(50, parseFiniteInt(payload.pageSize, 20)));

      const pattern = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      const whereClause = q
        ? and(
            eq(chats.type, 'private'),
            sql`(CAST(${chats.chatId} AS TEXT) LIKE ${pattern} ESCAPE '\\' OR LOWER(COALESCE(${chats.username}, '')) LIKE ${pattern} ESCAPE '\\' OR LOWER(COALESCE(${chats.firstName}, '')) LIKE ${pattern} ESCAPE '\\' OR LOWER(COALESCE(${chats.lastName}, '')) LIKE ${pattern} ESCAPE '\\')`,
          )
        : eq(chats.type, 'private');

      const [total, items] = await Promise.all([
        db.$count(chats, whereClause),
        db
          .select()
          .from(chats)
          .where(whereClause)
          .orderBy(desc(chats.lastActiveAt))
          .limit(pageSize)
          .offset(page * pageSize)
          .all(),
      ]);

      return { items, total, page, pageSize };
    }

    case 'listBroadcastTargets': {
      await requirePerm(callerId, 'settings.manage');
      const [managerReachable, managerGroups, managerSupergroups, managerChannels, allBots, jobs] =
        await Promise.all([
          db.$count(chats, and(eq(chats.type, 'private'), eq(chats.status, 'active'), eq(chats.isBanned, false))),
          db.$count(chats, and(eq(chats.type, 'group'), eq(chats.status, 'active'), eq(chats.isBanned, false))),
          db.$count(chats, and(eq(chats.type, 'supergroup'), eq(chats.status, 'active'), eq(chats.isBanned, false))),
          db.$count(chats, and(eq(chats.type, 'channel'), eq(chats.status, 'active'), eq(chats.isBanned, false))),
          db
            .select({
              botId: managedBots.botId,
              username: managedBots.username,
              firstName: managedBots.firstName,
              role: managedBots.role,
              status: managedBots.status,
            })
            .from(managedBots)
            .orderBy(desc(managedBots.createdAt))
            .all(),
          db.select().from(broadcastJobs).orderBy(desc(broadcastJobs.id)).limit(30).all(),
        ]);

      let allBotsReachableTotal = 0;
      const countRows = await db.all(
        sql`SELECT bot_id AS botId, COUNT(*) AS cnt FROM bot_chats WHERE type = 'private' AND status = 'active' AND is_banned = 0 GROUP BY bot_id`,
      );
      const countByBot = new Map((countRows || []).map((r) => [Number(r.botId), Number(r.cnt || 0)]));
      const botsWithCounts = [];
      for (const b of allBots) {
        const count = countByBot.get(Number(b.botId)) || 0;
        if (b.status === 'active') allBotsReachableTotal += count;
        botsWithCounts.push({ ...b, reachableUsers: count });
      }

      return {
        managerReachable,
        managerByType: {
          private: managerReachable,
          group: managerGroups,
          supergroup: managerSupergroups,
          channel: managerChannels,
        },
        allBotsReachableTotal,
        bots: botsWithCounts,
        jobs,
        nowSec: Math.floor(Date.now() / 1000),
      };
    }

    case 'estimateBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const targetType = ['manager', 'single_bot', 'all_bots'].includes(payload.targetType)
        ? payload.targetType
        : 'manager';
      const targetBotId = targetType === 'single_bot' ? Number(payload.targetBotId) : null;
      const filters = normalizeBroadcastFilters(payload.filters || {});
      if (targetType === 'single_bot') {
        if (!targetBotId) {
          return { totalRecipients: 0, excludedCount: filters.excludeChatIds.length };
        }
        const targetBot = await db
          .select({ status: managedBots.status })
          .from(managedBots)
          .where(eq(managedBots.botId, targetBotId))
          .get();
        if (!targetBot || targetBot.status !== 'active') {
          return { totalRecipients: 0, excludedCount: filters.excludeChatIds.length };
        }
      }

      let activeBotIds = null;
      if (targetType === 'all_bots') {
        const activeBotsRows = await db
          .select({ botId: managedBots.botId })
          .from(managedBots)
          .where(eq(managedBots.status, 'active'))
          .all();
        activeBotIds = activeBotsRows.map((b) => Number(b.botId));
        if (activeBotIds.length === 0) {
          return { totalRecipients: 0, excludedCount: filters.excludeChatIds.length };
        }
      }

      const targetTable = targetType === 'manager' ? chats : botChats;
      const conditions = buildRecipientWhereConditions(targetTable, {
        targetType,
        targetBotId,
        activeBotIds,
        filters,
      });
      const totalRecipients = await db.$count(targetTable, and(...conditions));
      return {
        totalRecipients,
        excludedCount: filters.excludeChatIds.length,
      };
    }

    case 'previewBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const targetType = ['manager', 'single_bot', 'all_bots'].includes(payload.targetType)
        ? payload.targetType
        : 'manager';
      const targetBotId = targetType === 'single_bot' ? Number(payload.targetBotId) : null;
      const mode = payload.mode === 'copy' ? 'copy' : 'text';
      const text = String(payload.text || '').trim();
      const sourceChatId = Number(payload.sourceChatId || 0);
      const sourceMessageId = Number(payload.sourceMessageId || 0);
      const options = normalizeBroadcastOptions(payload.options || {});

      if (mode === 'text' && !text) {
        throw new EndpointError('Broadcast message text is required', { code: 'INVALID_INPUT' });
      }
      if (mode === 'copy' && (!sourceChatId || !sourceMessageId)) {
        throw new EndpointError('sourceChatId and sourceMessageId are required for copyMessage', {
          code: 'INVALID_INPUT',
        });
      }

      let sender = api;
      if (targetType === 'single_bot') {
        if (!targetBotId) {
          throw new EndpointError('targetBotId is required for single_bot preview', { code: 'INVALID_INPUT' });
        }
        const bot = await db.select().from(managedBots).where(eq(managedBots.botId, targetBotId)).get();
        if (!bot || !bot.token || bot.status !== 'active') {
          throw new EndpointError('Target bot not found or not active', { code: 'NOT_FOUND' });
        }
        sender = new BotApiClient(bot.token);
      } else if (targetType === 'all_bots') {
        const sampleBot = await db
          .select()
          .from(managedBots)
          .where(eq(managedBots.status, 'active'))
          .limit(1)
          .get();
        if (sampleBot?.token) {
          sender = new BotApiClient(sampleBot.token);
        }
      }

      try {
        await deliverBroadcastMessage(sender, callerId, {
          mode,
          text: text.slice(0, 4000),
          sourceChatId,
          sourceMessageId,
          options,
        });
      } catch (err) {
        throw new EndpointError(
          `Preview failed: ${err?.description || err?.message || 'Telegram API error'}`,
          { code: 'PREVIEW_FAILED' },
        );
      }

      return { ok: true, sentTo: callerId };
    }

    case 'startBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const targetType = ['manager', 'single_bot', 'all_bots'].includes(payload.targetType)
        ? payload.targetType
        : 'manager';
      const targetBotId = targetType === 'single_bot' ? Number(payload.targetBotId) : null;
      const mode = payload.mode === 'copy' ? 'copy' : 'text';
      const text = String(payload.text || '').trim();
      const sourceChatId = mode === 'copy' ? Number(payload.sourceChatId || 0) : null;
      const sourceMessageId = mode === 'copy' ? Number(payload.sourceMessageId || 0) : null;
      const filters = normalizeBroadcastFilters(payload.filters || {});
      const options = normalizeBroadcastOptions(payload.options || {});

      if (mode === 'text' && !text) {
        throw new EndpointError('Broadcast message text is required', { code: 'INVALID_INPUT' });
      }
      if (mode === 'copy' && (!sourceChatId || !sourceMessageId)) {
        throw new EndpointError('sourceChatId and sourceMessageId are required for copyMessage', {
          code: 'INVALID_INPUT',
        });
      }
      if (targetType === 'single_bot') {
        if (!targetBotId) {
          throw new EndpointError('targetBotId is required for single_bot broadcast', { code: 'INVALID_INPUT' });
        }
        const targetBot = await db
          .select({ status: managedBots.status })
          .from(managedBots)
          .where(eq(managedBots.botId, targetBotId))
          .get();
        if (!targetBot || targetBot.status !== 'active') {
          throw new EndpointError('Target bot must be active to start broadcast', { code: 'INVALID_STATE' });
        }
      }

      let totalRecipients = 0;
      let activeBotIds = null;
      if (targetType === 'all_bots') {
        const activeBotsRows = await db
          .select({ botId: managedBots.botId })
          .from(managedBots)
          .where(eq(managedBots.status, 'active'))
          .all();
        activeBotIds = activeBotsRows.map((b) => Number(b.botId));
      }

      if (targetType !== 'all_bots' || (activeBotIds && activeBotIds.length > 0)) {
        const targetTable = targetType === 'manager' ? chats : botChats;
        const conditions = buildRecipientWhereConditions(targetTable, {
          targetType,
          targetBotId,
          activeBotIds,
          filters,
        });
        totalRecipients = await db.$count(targetTable, and(...conditions));
      }

      const inserted = await db
        .insert(broadcastJobs)
        .values({
          targetType,
          targetBotId,
          mode,
          text: mode === 'text' ? text.slice(0, 4000) : options.captionOverride || '',
          sourceChatId,
          sourceMessageId,
          filters,
          options,
          status: 'queued',
          totalRecipients,
          createdBy: callerId,
          updatedAt: new Date(),
        })
        .returning();

      const job = inserted?.[0];
      if (job?.id) {
        await tasks.enqueue('runBroadcast', { jobId: job.id });
      }
      return { job };
    }

    case 'pauseBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const jobId = Number(payload.jobId);
      if (!jobId) throw new EndpointError('jobId required', { code: 'INVALID_INPUT' });
      const job = await db.select().from(broadcastJobs).where(eq(broadcastJobs.id, jobId)).get();
      if (!job) throw new EndpointError('Broadcast job not found', { code: 'NOT_FOUND' });
      if (!['queued', 'running'].includes(job.status)) {
        return { paused: false, status: job.status };
      }
      await db
        .update(broadcastJobs)
        .set({ status: 'paused', updatedAt: new Date() })
        .where(eq(broadcastJobs.id, jobId))
        .run();
      return { paused: true, jobId };
    }

    case 'resumeBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const jobId = Number(payload.jobId);
      if (!jobId) throw new EndpointError('jobId required', { code: 'INVALID_INPUT' });
      const job = await db.select().from(broadcastJobs).where(eq(broadcastJobs.id, jobId)).get();
      if (!job) throw new EndpointError('Broadcast job not found', { code: 'NOT_FOUND' });
      if (job.status !== 'paused') {
        throw new EndpointError('Only paused broadcast jobs can be resumed', { code: 'INVALID_STATE' });
      }
      await db
        .update(broadcastJobs)
        .set({ status: 'queued', updatedAt: new Date() })
        .where(eq(broadcastJobs.id, jobId))
        .run();
      await kv.delete(`broadcast:lock:${jobId}`).catch(() => {});
      await tasks.enqueue('runBroadcast', { jobId }, { delay: 1 });
      return { resumed: true, jobId };
    }

    case 'cancelBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const jobId = Number(payload.jobId);
      if (!jobId) throw new EndpointError('jobId required', { code: 'INVALID_INPUT' });
      await db
        .update(broadcastJobs)
        .set({
          status: 'cancelled',
          finishedAt: Math.floor(Date.now() / 1000),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(broadcastJobs.id, jobId),
            inArray(broadcastJobs.status, ['queued', 'running', 'paused']),
          ),
        )
        .run();
      return { cancelled: jobId };
    }

    case 'deleteBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const jobId = Number(payload.jobId);
      if (!jobId) throw new EndpointError('jobId required', { code: 'INVALID_INPUT' });
      await db.delete(broadcastJobs).where(eq(broadcastJobs.id, jobId)).run();
      await kv.delete(`broadcast:lock:${jobId}`).catch(() => {});
      return { deleted: jobId };
    }

    case 'toggleUserBan': {
      await requirePerm(callerId, 'users.ban');
      const chatId = Number(payload.chatId);
      if (!chatId) {
        throw new EndpointError('Valid chatId required', { code: 'INVALID_INPUT' });
      }
      if (chatId === callerId) {
        throw new EndpointError('Cannot ban yourself', { code: 'FORBIDDEN' });
      }
      if (adminManager.isSuperAdmin(chatId)) {
        throw new EndpointError('Cannot ban a root superadmin', { code: 'FORBIDDEN' });
      }
      if (!adminManager.isSuperAdmin(callerId)) {
        const targetAdmin = await adminManager.getAdminProfile(chatId);
        if (targetAdmin) {
          throw new EndpointError('Only root superadmins can ban platform admins', { code: 'FORBIDDEN' });
        }
      }
      const userRow = await db.select().from(chats).where(eq(chats.chatId, chatId)).get();
      if (!userRow) throw new EndpointError('User not found', { code: 'NOT_FOUND' });

      const nextBanned = !userRow.isBanned;
      await db
        .update(chats)
        .set({
          isBanned: nextBanned,
          banReason: nextBanned ? String(payload.reason || 'Banned by admin').slice(0, 200) : null,
          updatedAt: new Date(),
        })
        .where(eq(chats.chatId, chatId))
        .run();

      const OWNER_BANNED_REASON = 'Owner banned by admin';
      if (nextBanned) {
        await db
          .update(managedBots)
          .set({
            status: 'suspended',
            suspendReason: OWNER_BANNED_REASON,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(managedBots.ownerUserId, chatId),
              inArray(managedBots.status, ['active', 'paused']),
            ),
          )
          .run();
      } else {
        await db
          .update(managedBots)
          .set({
            status: 'active',
            suspendReason: null,
            nextPollAt: Math.floor(Date.now() / 1000),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(managedBots.ownerUserId, chatId),
              eq(managedBots.status, 'suspended'),
              eq(managedBots.suspendReason, OWNER_BANNED_REASON),
            ),
          )
          .run();
        await tasks.enqueue('pollManagedBots', { trigger: 'unban' }).catch(() => {});
      }

      return { chatId, isBanned: nextBanned };
    }

    case 'listAdmins': {
      await requirePerm(callerId, 'admins.manage');
      const rows = await db.select().from(platformAdmins).orderBy(desc(platformAdmins.createdAt)).all();
      return {
        rootAdmins: adminManager.getSuperAdminIds(),
        items: rows,
        allPermissions: ALL_ADMIN_PERMISSIONS,
      };
    }

    case 'upsertAdmin': {
      if (!adminManager.isSuperAdmin(callerId)) {
        throw new EndpointError('Only root superadmins can manage admins', { code: 'FORBIDDEN' });
      }
      const uid = Number(payload.userId);
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        throw new EndpointError('Valid positive userId required', { code: 'INVALID_INPUT' });
      }
      if (adminManager.isSuperAdmin(uid)) {
        throw new EndpointError('Root superadmins are managed via .env SUPERADMIN_ID', { code: 'INVALID_INPUT' });
      }
      await adminManager.upsertAdmin({
        userId: uid,
        role: payload.role === 'superadmin' ? 'superadmin' : 'admin',
        label: payload.label || '',
        permissions: Array.isArray(payload.permissions) ? payload.permissions : ['dashboard.view'],
        addedBy: callerId,
      });
      const rows = await db.select().from(platformAdmins).orderBy(desc(platformAdmins.createdAt)).all();
      return { items: rows };
    }

    case 'removeAdmin': {
      if (!adminManager.isSuperAdmin(callerId)) {
        throw new EndpointError('Only root superadmins can remove admins', { code: 'FORBIDDEN' });
      }
      const uid = Number(payload.userId);
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        throw new EndpointError('Valid positive userId required', { code: 'INVALID_INPUT' });
      }
      await adminManager.removeAdmin(uid);
      return { removed: uid };
    }

    case 'setLanguage': {
      const nextLang = payload.lang === 'en' ? 'en' : 'fa';
      await db
        .insert(chats)
        .values({
          chatId: callerId,
          type: 'private',
          username: user.username || null,
          firstName: user.first_name || null,
          lastName: user.last_name || null,
          languageCode: nextLang,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: chats.chatId,
          set: { languageCode: nextLang, updatedAt: new Date() },
        })
        .run();
      return { lang: nextLang };
    }

    case 'getSettings': {
      await requirePerm(callerId, 'settings.manage');
      return { settings: await platformSettingsService.getAll() };
    }

    case 'updateSettings': {
      await requirePerm(callerId, 'settings.manage');
      const updated = await platformSettingsService.setMany(payload);
      return { settings: updated };
    }

    case 'factoryReset': {
      if (!adminManager.isSuperAdmin(callerId)) {
        throw new EndpointError('Only root superadmins can perform a Factory Reset', { code: 'FORBIDDEN' });
      }
      const configuredPassword = String(process.env.FACTORY_RESET_PASSWORD || '').trim();
      if (!configuredPassword || PLACEHOLDER_RESET_PASSWORDS.has(configuredPassword.toLowerCase())) {
        throw new EndpointError('FACTORY_RESET_PASSWORD must be configured with a strong non-default password in .env', {
          code: 'NOT_CONFIGURED',
        });
      }

      const failKey = `factory_reset:fail:${callerId}`;
      const fails = Number((await kv.get(failKey)) || 0);
      if (fails >= 5) {
        throw new EndpointError('Too many failed Factory Reset attempts. Try again in 15 minutes.', {
          code: 'RATE_LIMITED',
        });
      }

      if (String(payload.confirmPhrase || '').trim().toUpperCase() !== 'RESET') {
        throw new EndpointError('Confirmation phrase must be RESET', { code: 'INVALID_CONFIRMATION' });
      }
      if (!timingSafeEqualStr(payload.password, configuredPassword)) {
        if (typeof kv.incr === 'function') {
          await kv.incr(failKey, 1, { ttl: 900 }).catch(() => {});
        } else {
          await kv.set(failKey, fails + 1, { ttl: 900 }).catch(() => {});
        }
        throw new EndpointError('Invalid Factory Reset password', { code: 'INVALID_PASSWORD' });
      }
      await kv.delete(failKey).catch(() => {});

      // Collect dynamic worker lock keys before wiping tables
      const dynamicLockKeys = [];
      try {
        const [jobRows, cleanupRows, botRows] = await Promise.all([
          db.select({ id: broadcastJobs.id }).from(broadcastJobs).limit(100).all(),
          db.select({ botId: botCleanups.botId }).from(botCleanups).limit(100).all(),
          db.select({ botId: managedBots.botId }).from(managedBots).limit(200).all(),
        ]);
        for (const r of jobRows || []) dynamicLockKeys.push(`broadcast:lock:${r.id}`);
        for (const r of cleanupRows || []) dynamicLockKeys.push(`cleanup:bot:lock:${r.botId}`);
        for (const r of botRows || []) dynamicLockKeys.push(`poller:bot:${r.botId}`);
      } catch {}

      const tablesToWipe = [
        scheduledDeletions,
        botCleanups,
        broadcastJobs,
        globalForceJoinMembers,
        globalForceJoinLogs,
        globalForceJoinChannels,
        botForceJoinMembers,
        botForceJoinChannels,
        botFileVaultMessages,
        botBatches,
        botFiles,
        botVaultChannels,
        userVaults,
        botAdmins,
        botChats,
        managedBots,
        starPayments,
        userSessions,
        platformSettings,
        platformAdmins,
        chats,
      ];

      for (const tbl of tablesToWipe) {
        await db.delete(tbl).run();
      }

      for (const key of [
        'poller:lease',
        'poller:heartbeat',
        'poller:next_tick',
        'watchdog:heartbeat',
        'deletions:heartbeat',
        'deletions:cleanup:lock',
        'healthcheck:last_run',
        'healthcheck:lock',
        'cleanup_bot:heartbeat',
        'manager:username',
        ...dynamicLockKeys,
      ]) {
        try {
          await kv.delete(key);
        } catch {}
      }

      return { ok: true, wipedTables: tablesToWipe.length };
    }

    default:
      throw new EndpointError(`Unknown admin action: ${action}`, { code: 'UNKNOWN_ACTION' });
  }
}
