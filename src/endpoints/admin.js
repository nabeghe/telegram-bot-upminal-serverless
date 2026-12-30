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
  broadcastTemplates,
  botCleanups,
  adminAuditLogs,
  botFilePurchases,
} from '../../tgcloud/schema.js';
import { adminManager, ALL_ADMIN_PERMISSIONS } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { logAdminAction } from '../core/audit/AuditLogger.js';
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
      await requirePerm(callerId, 'sponsor.view');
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

      const startsAt =
        payload.startsAt !== null && payload.startsAt !== undefined && String(payload.startsAt).trim() !== ''
          ? Math.max(0, parseFiniteInt(payload.startsAt, 0)) || null
          : null;
      const endsAt =
        payload.endsAt !== null && payload.endsAt !== undefined && String(payload.endsAt).trim() !== ''
          ? Math.max(0, parseFiniteInt(payload.endsAt, 0)) || null
          : null;
      if (startsAt && endsAt && endsAt <= startsAt) {
        throw new EndpointError('Campaign end time must be after start time', { code: 'INVALID_INPUT' });
      }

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
        startsAt,
        endsAt,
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
      await logAdminAction({
        adminUserId: callerId,
        action: 'sponsor.delete',
        targetType: 'sponsor',
        targetId: id,
      });
      return { deleted: id };
    }

    case 'getBackgroundMonitor': {
      await requirePerm(callerId, 'monitor.view');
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
      await requirePerm(callerId, 'cache.clear');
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
      await requirePerm(callerId, 'monitor.actions');
      await tasks.enqueue('cleanupDeletions', { trigger: 'admin' });
      return { ok: true };
    }

    case 'wakePollerNow': {
      await requirePerm(callerId, 'monitor.actions');
      await kv.delete('poller:lease');
      await kv.delete('poller:next_tick');
      await tasks.enqueue('pollManagedBots', { trigger: 'admin' });
      return { ok: true };
    }

    case 'runBotHealthCheckNow': {
      await requirePerm(callerId, 'monitor.actions');
      await kv.delete('healthcheck:lock');
      await tasks.enqueue('checkBotsHealth', { force: true, trigger: 'admin' });
      return { ok: true };
    }

    case 'purgeCompletedDeletions': {
      await requirePerm(callerId, 'monitor.actions');
      await db.delete(scheduledDeletions).where(eq(scheduledDeletions.status, 'done')).run();
      return { ok: true };
    }

    case 'grantExtraBotSlots': {
      await requirePerm(callerId, 'users.slots');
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
      await logAdminAction({
        adminUserId: callerId,
        action: 'user.grant_slot',
        targetType: 'user',
        targetId: chatId,
        details: { delta, extraBotSlots: updated?.extraBotSlots || 0 },
      });
      return { chatId, extraBotSlots: updated?.extraBotSlots || 0 };
    }

    case 'listManagedBots': {
      await requirePerm(callerId, 'bots.view');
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

      const botIds = slice.map((b) => Number(b.botId));
      const filesMap = new Map();
      const usersMap = new Map();
      if (botIds.length > 0) {
        const [fileAggRows, userAggRows] = await Promise.all([
          db
            .select({
              botId: botFiles.botId,
              files: sql`COUNT(*)`,
              downloads: sql`COALESCE(SUM(${botFiles.downloadCount}), 0)`,
            })
            .from(botFiles)
            .where(inArray(botFiles.botId, botIds))
            .groupBy(botFiles.botId)
            .all(),
          db
            .select({
              botId: botChats.botId,
              cnt: sql`COUNT(*)`,
            })
            .from(botChats)
            .where(and(inArray(botChats.botId, botIds), eq(botChats.type, 'private'), eq(botChats.status, 'active')))
            .groupBy(botChats.botId)
            .all(),
        ]);
        for (const r of fileAggRows || []) {
          filesMap.set(Number(r.botId), {
            files: Number(r.files || 0),
            downloads: Number(r.downloads || 0),
          });
        }
        for (const r of userAggRows || []) {
          usersMap.set(Number(r.botId), Number(r.cnt || 0));
        }
      }

      const items = slice.map((b) => {
        const f = filesMap.get(Number(b.botId));
        return {
          ...b,
          filesCount: f?.files || 0,
          downloadsCount: f?.downloads || 0,
          usersCount: usersMap.get(Number(b.botId)) || 0,
        };
      });
      return { items, total, page, pageSize };
    }

    case 'toggleBotSuspend': {
      await requirePerm(callerId, 'bots.suspend');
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

      await logAdminAction({
        adminUserId: callerId,
        action: suspend ? 'bot.suspend' : 'bot.unsuspend',
        targetType: 'bot',
        targetId: botId,
        details: { username: bot.username },
      });
      return { botId, status: suspend ? 'suspended' : 'active' };
    }

    case 'deleteManagedBot': {
      await requirePerm(callerId, 'bots.delete');
      const botId = Number(payload.botId);
      if (!Number.isSafeInteger(botId) || botId <= 0) {
        throw new EndpointError('Valid botId required', { code: 'INVALID_INPUT' });
      }
      const result = await deleteManagedBotCascade(botId, { reason: 'admin', background: true });
      await logAdminAction({
        adminUserId: callerId,
        action: 'bot.delete',
        targetType: 'bot',
        targetId: botId,
      });
      return { deleted: botId, ...result };
    }

    case 'listUsers': {
      await requirePerm(callerId, 'users.view');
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
      await requirePerm(callerId, 'broadcast.view');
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
      await requirePerm(callerId, 'broadcast.view');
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
      await requirePerm(callerId, 'broadcast.send');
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
      await requirePerm(callerId, 'broadcast.send');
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

      const nowSec = Math.floor(Date.now() / 1000);
      const rawSched = payload.scheduledAt ? parseFiniteInt(payload.scheduledAt, 0) : 0;
      const isScheduled = rawSched > nowSec + 30;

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
          status: isScheduled ? 'scheduled' : 'queued',
          scheduledAt: isScheduled ? rawSched : null,
          totalRecipients,
          createdBy: callerId,
          updatedAt: new Date(),
        })
        .returning();

      const job = inserted?.[0];
      if (job?.id && !isScheduled) {
        await tasks.enqueue('runBroadcast', { jobId: job.id });
      }
      await logAdminAction({
        adminUserId: callerId,
        action: isScheduled ? 'broadcast.schedule' : 'broadcast.start',
        targetType: 'broadcast',
        targetId: job?.id,
        details: { targetType, mode, totalRecipients, scheduledAt: isScheduled ? rawSched : null },
      });
      return { job };
    }

    case 'listBroadcastTemplates': {
      await requirePerm(callerId, 'broadcast.view');
      const items = await db
        .select()
        .from(broadcastTemplates)
        .orderBy(desc(broadcastTemplates.updatedAt), desc(broadcastTemplates.id))
        .limit(50)
        .all();
      return { items };
    }

    case 'saveBroadcastTemplate': {
      await requirePerm(callerId, 'broadcast.send');
      const name = String(payload.name || '').trim().slice(0, 80);
      if (!name) throw new EndpointError('Template name is required', { code: 'INVALID_INPUT' });
      const mode = payload.mode === 'copy' ? 'copy' : 'text';
      const text = String(payload.text || '').slice(0, 4000);
      const sourceChatId = payload.sourceChatId ? Number(payload.sourceChatId) : null;
      const sourceMessageId = payload.sourceMessageId ? Number(payload.sourceMessageId) : null;
      const options = normalizeBroadcastOptions(payload.options || {});

      if (payload.id) {
        await db
          .update(broadcastTemplates)
          .set({ name, mode, text, sourceChatId, sourceMessageId, options, updatedAt: new Date() })
          .where(eq(broadcastTemplates.id, Number(payload.id)))
          .run();
      } else {
        await db
          .insert(broadcastTemplates)
          .values({
            name,
            mode,
            text,
            sourceChatId,
            sourceMessageId,
            options,
            createdBy: callerId,
            updatedAt: new Date(),
          })
          .run();
      }
      await logAdminAction({
        adminUserId: callerId,
        action: 'broadcast.template_save',
        targetType: 'template',
        targetId: name,
      });
      const items = await db
        .select()
        .from(broadcastTemplates)
        .orderBy(desc(broadcastTemplates.updatedAt), desc(broadcastTemplates.id))
        .limit(50)
        .all();
      return { items };
    }

    case 'deleteBroadcastTemplate': {
      await requirePerm(callerId, 'broadcast.send');
      const id = Number(payload.id);
      if (!id) throw new EndpointError('Template id required', { code: 'INVALID_INPUT' });
      await db.delete(broadcastTemplates).where(eq(broadcastTemplates.id, id)).run();
      await logAdminAction({
        adminUserId: callerId,
        action: 'broadcast.template_delete',
        targetType: 'template',
        targetId: id,
      });
      return { deleted: id };
    }

    case 'pauseBroadcast': {
      await requirePerm(callerId, 'broadcast.send');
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
      await requirePerm(callerId, 'broadcast.send');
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
      await requirePerm(callerId, 'broadcast.send');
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
            inArray(broadcastJobs.status, ['scheduled', 'queued', 'running', 'paused']),
          ),
        )
        .run();
      return { cancelled: jobId };
    }

    case 'deleteBroadcast': {
      await requirePerm(callerId, 'broadcast.send');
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

      await logAdminAction({
        adminUserId: callerId,
        action: nextBanned ? 'user.ban' : 'user.unban',
        targetType: 'user',
        targetId: chatId,
        details: { reason: payload.reason || null },
      });

      return { chatId, isBanned: nextBanned };
    }

    case 'setUserVip': {
      await requirePerm(callerId, 'users.slots');
      const targetChatId = Number(payload.chatId);
      const rawDays = Number(payload.days);
      if (!targetChatId || !Number.isFinite(rawDays) || rawDays < 0 || rawDays > 3650) {
        throw new EndpointError('Valid chatId and days (0..3650) are required', { code: 'INVALID_INPUT' });
      }
      const existing = await db
        .select({ chatId: chats.chatId, vipUntil: chats.vipUntil })
        .from(chats)
        .where(eq(chats.chatId, targetChatId))
        .get();
      if (!existing) {
        throw new EndpointError('User not found', { code: 'NOT_FOUND' });
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const days = Math.floor(rawDays);
      const nextVipUntil =
        days === 0
          ? 0
          : Math.max(nowSec, Number(existing.vipUntil || 0)) + days * 86400;
      await db
        .update(chats)
        .set({ vipUntil: nextVipUntil, updatedAt: new Date() })
        .where(eq(chats.chatId, targetChatId))
        .run();
      await logAdminAction({
        adminUserId: callerId,
        action: days === 0 ? 'user.vip_revoke' : 'user.vip_grant',
        targetType: 'user',
        targetId: String(targetChatId),
        details: { days, vipUntil: nextVipUntil },
      });
      return { chatId: targetChatId, vipUntil: nextVipUntil };
    }

    case 'getUserDetails': {
      await requirePerm(callerId, 'users.view');
      const chatId = Number(payload.chatId);
      if (!chatId) throw new EndpointError('Valid chatId required', { code: 'INVALID_INPUT' });
      const userRow = await db.select().from(chats).where(eq(chats.chatId, chatId)).get();
      if (!userRow) throw new EndpointError('User not found', { code: 'NOT_FOUND' });

      const [ownedBots, payments] = await Promise.all([
        db
          .select({
            botId: managedBots.botId,
            username: managedBots.username,
            role: managedBots.role,
            status: managedBots.status,
            createdAt: managedBots.createdAt,
          })
          .from(managedBots)
          .where(eq(managedBots.ownerUserId, chatId))
          .orderBy(desc(managedBots.createdAt))
          .limit(30)
          .all(),
        db
          .select()
          .from(starPayments)
          .where(eq(starPayments.userId, chatId))
          .orderBy(desc(starPayments.createdAt))
          .limit(20)
          .all(),
      ]);

      return {
        user: userRow,
        bots: ownedBots || [],
        payments: payments || [],
        nowSec: Math.floor(Date.now() / 1000),
      };
    }

    case 'sendDirectMessage': {
      const canMsg =
        (await adminManager.hasPermission(callerId, 'users.message')) ||
        (await adminManager.hasPermission(callerId, 'broadcast.send'));
      if (!canMsg) {
        throw new EndpointError('Forbidden: insufficient admin permissions', {
          code: 'FORBIDDEN',
          required: 'users.message',
        });
      }
      const chatId = Number(payload.chatId);
      const text = String(payload.text || '').trim();
      if (!chatId || !text) {
        throw new EndpointError('chatId and text are required', { code: 'INVALID_INPUT' });
      }
      try {
        await api.sendMessage({
          chat_id: chatId,
          text: text.slice(0, 4000),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        });
      } catch (err) {
        if (err?.code === 400 && /can't parse entities/i.test(String(err?.description || ''))) {
          try {
            await api.sendMessage({
              chat_id: chatId,
              text: text.slice(0, 4000),
              disable_web_page_preview: true,
            });
          } catch (plainErr) {
            throw new EndpointError(
              `Failed to deliver message: ${plainErr?.description || plainErr?.message || 'Telegram API error'}`,
              { code: 'DELIVERY_FAILED' },
            );
          }
        } else {
          throw new EndpointError(
            `Failed to deliver message: ${err?.description || err?.message || 'Telegram API error'}`,
            { code: 'DELIVERY_FAILED' },
          );
        }
      }
      await logAdminAction({
        adminUserId: callerId,
        action: 'user.direct_message',
        targetType: 'user',
        targetId: chatId,
        details: { length: text.length },
      });
      return { sent: true, chatId };
    }

    case 'getBotDetails': {
      await requirePerm(callerId, 'bots.view');
      const botId = Number(payload.botId);
      if (!botId) throw new EndpointError('Valid botId required', { code: 'INVALID_INPUT' });
      const bot = await db.select().from(managedBots).where(eq(managedBots.botId, botId)).get();
      if (!bot) throw new EndpointError('Bot not found', { code: 'NOT_FOUND' });

      const [owner, vaults, subAdmins, recentFiles, totalBatches, totalUsers, starsRow] = await Promise.all([
        db
          .select({ chatId: chats.chatId, username: chats.username, firstName: chats.firstName })
          .from(chats)
          .where(eq(chats.chatId, bot.ownerUserId))
          .get(),
        db
          .select({ id: botVaultChannels.id, chatId: botVaultChannels.chatId, title: botVaultChannels.title, isActive: botVaultChannels.isActive })
          .from(botVaultChannels)
          .where(eq(botVaultChannels.botId, botId))
          .all(),
        db
          .select({ userId: botAdmins.userId, label: botAdmins.label, permissions: botAdmins.permissions })
          .from(botAdmins)
          .where(eq(botAdmins.botId, botId))
          .all(),
        db
          .select({
            id: botFiles.id,
            secret: botFiles.secret,
            fileName: botFiles.fileName,
            mediaType: botFiles.mediaType,
            folder: botFiles.folder,
            starPrice: botFiles.starPrice,
            downloadCount: botFiles.downloadCount,
            isActive: botFiles.isActive,
          })
          .from(botFiles)
          .where(eq(botFiles.botId, botId))
          .orderBy(desc(botFiles.id))
          .limit(15)
          .all(),
        db.$count(botBatches, eq(botBatches.botId, botId)),
        db.$count(botChats, eq(botChats.botId, botId)),
        db.get(sql`SELECT COALESCE(SUM(stars_paid), 0) AS total, COUNT(*) AS cnt FROM bot_file_purchases WHERE bot_id = ${botId}`),
      ]);

      const { token: _redacted, ...safeBot } = bot;
      return {
        bot: safeBot,
        owner: owner || null,
        vaults: vaults || [],
        subAdmins: subAdmins || [],
        recentFiles: recentFiles || [],
        totalBatches,
        totalUsers,
        starsEarned: Number(starsRow?.total || 0),
        starsPurchases: Number(starsRow?.cnt || 0),
      };
    }

    case 'getAnalytics': {
      await requirePerm(callerId, 'dashboard.view');
      const days = Number(payload.days) === 30 ? 30 : 7;
      const nowSec = Math.floor(Date.now() / 1000);
      const startSec = nowSec - days * 86400;

      const [userRows, botRows, fileRows, starRows, childStarRows, topBots, topFiles] = await Promise.all([
        db.all(sql`SELECT date(created_at, 'unixepoch') AS day, COUNT(*) AS cnt FROM chats WHERE type = 'private' AND created_at >= ${startSec} GROUP BY day`),
        db.all(sql`SELECT date(created_at, 'unixepoch') AS day, COUNT(*) AS cnt FROM managed_bots WHERE created_at >= ${startSec} GROUP BY day`),
        db.all(sql`SELECT date(created_at, 'unixepoch') AS day, COUNT(*) AS cnt FROM bot_files WHERE created_at >= ${startSec} GROUP BY day`),
        db.all(sql`SELECT date(created_at, 'unixepoch') AS day, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS cnt FROM star_payments WHERE created_at >= ${startSec} GROUP BY day`),
        db.all(sql`SELECT date(created_at, 'unixepoch') AS day, COALESCE(SUM(stars_paid), 0) AS total, COUNT(*) AS cnt FROM bot_file_purchases WHERE created_at >= ${startSec} GROUP BY day`),
        db.all(sql`SELECT mb.bot_id AS botId, mb.username, mb.status, COUNT(bf.id) AS filesCount, COALESCE(SUM(bf.download_count), 0) AS downloadsCount FROM managed_bots mb LEFT JOIN bot_files bf ON bf.bot_id = mb.bot_id GROUP BY mb.bot_id ORDER BY downloadsCount DESC, filesCount DESC LIMIT 10`),
        db.all(sql`SELECT bf.id, bf.secret, bf.file_name AS fileName, bf.media_type AS mediaType, bf.download_count AS downloadCount, bf.star_price AS starPrice, mb.username AS botUsername FROM bot_files bf LEFT JOIN managed_bots mb ON mb.bot_id = bf.bot_id ORDER BY bf.download_count DESC LIMIT 10`),
      ]);

      const toMap = (rows, key = 'cnt') => {
        const m = new Map();
        for (const r of rows || []) {
          if (r?.day) m.set(String(r.day), Number(r[key] || 0));
        }
        return m;
      };

      const uMap = toMap(userRows);
      const bMap = toMap(botRows);
      const fMap = toMap(fileRows);
      const sMap = toMap(starRows, 'total');
      const csMap = toMap(childStarRows, 'total');

      const series = [];
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date((nowSec - i * 86400) * 1000).toISOString().slice(0, 10);
        series.push({
          date: d,
          users: uMap.get(d) || 0,
          bots: bMap.get(d) || 0,
          files: fMap.get(d) || 0,
          stars: (sMap.get(d) || 0) + (csMap.get(d) || 0),
        });
      }

      return {
        days,
        series,
        topBots: topBots || [],
        topFiles: topFiles || [],
      };
    }

    case 'listAuditLogs': {
      await requirePerm(callerId, 'audit.view');
      const page = Math.max(0, parseFiniteInt(payload.page, 0));
      const pageSize = Math.max(5, Math.min(50, parseFiniteInt(payload.pageSize, 20)));
      const actionFilter = String(payload.actionFilter || '').trim();

      const whereCond = actionFilter ? eq(adminAuditLogs.action, actionFilter) : undefined;
      const [items, total] = await Promise.all([
        (whereCond
          ? db.select().from(adminAuditLogs).where(whereCond)
          : db.select().from(adminAuditLogs)
        )
          .orderBy(desc(adminAuditLogs.id))
          .limit(pageSize)
          .offset(page * pageSize)
          .all(),
        whereCond ? db.$count(adminAuditLogs, whereCond) : db.$count(adminAuditLogs),
      ]);

      return { items: items || [], total, page, pageSize };
    }

    case 'exportReport': {
      const reportType = String(payload.type || 'users');
      if (reportType === 'users') {
        await requirePerm(callerId, 'users.view');
        const rows = await db
          .select({
            chatId: chats.chatId,
            username: chats.username,
            firstName: chats.firstName,
            languageCode: chats.languageCode,
            status: chats.status,
            isBanned: chats.isBanned,
            extraBotSlots: chats.extraBotSlots,
            vipUntil: chats.vipUntil,
            createdAt: chats.createdAt,
          })
          .from(chats)
          .where(eq(chats.type, 'private'))
          .orderBy(desc(chats.createdAt))
          .limit(5000)
          .all();
        return { type: 'users', rows: rows || [] };
      }
      if (reportType === 'bots') {
        await requirePerm(callerId, 'bots.view');
        const rows = await db
          .select({
            botId: managedBots.botId,
            username: managedBots.username,
            ownerUserId: managedBots.ownerUserId,
            role: managedBots.role,
            status: managedBots.status,
            createdAt: managedBots.createdAt,
          })
          .from(managedBots)
          .orderBy(desc(managedBots.createdAt))
          .limit(5000)
          .all();
        return { type: 'bots', rows: rows || [] };
      }
      if (reportType === 'payments') {
        await requirePerm(callerId, 'dashboard.view');
        const rows = await db
          .select()
          .from(starPayments)
          .orderBy(desc(starPayments.createdAt))
          .limit(5000)
          .all();
        return { type: 'payments', rows: rows || [] };
      }
      throw new EndpointError('Unknown report type', { code: 'INVALID_INPUT' });
    }

    case 'exportConfig': {
      if (!adminManager.isSuperAdmin(callerId)) {
        throw new EndpointError('Only root superadmins can export platform config', { code: 'FORBIDDEN' });
      }
      const [settingsAll, sponsorsAll, adminsAll] = await Promise.all([
        platformSettingsService.getAll(),
        db
          .select()
          .from(globalForceJoinChannels)
          .orderBy(asc(globalForceJoinChannels.sortOrder), asc(globalForceJoinChannels.id))
          .all(),
        db.select().from(platformAdmins).all(),
      ]);
      await logAdminAction({
        adminUserId: callerId,
        action: 'config.export',
        targetType: 'system',
      });
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: settingsAll,
        sponsors: sponsorsAll || [],
        admins: (adminsAll || []).map((a) => ({
          userId: a.userId,
          role: a.role,
          label: a.label,
          permissions: a.permissions,
        })),
      };
    }

    case 'importConfig': {
      if (!adminManager.isSuperAdmin(callerId)) {
        throw new EndpointError('Only root superadmins can import platform config', { code: 'FORBIDDEN' });
      }
      const cfg = payload?.config && typeof payload.config === 'object' ? payload.config : payload;
      if (!cfg || typeof cfg !== 'object') {
        throw new EndpointError('Invalid config JSON object', { code: 'INVALID_INPUT' });
      }

      let importedSettings = false;
      let importedSponsors = 0;
      let importedAdmins = 0;

      if (cfg.settings && typeof cfg.settings === 'object') {
        await platformSettingsService.setMany(cfg.settings);
        importedSettings = true;
      }

      if (Array.isArray(cfg.sponsors)) {
        await db.delete(globalForceJoinMembers).run();
        await db.delete(globalForceJoinLogs).run();
        await db.delete(globalForceJoinChannels).run();
        for (let i = 0; i < cfg.sponsors.length; i++) {
          const s = cfg.sponsors[i];
          if (!s?.title || !/^https?:\/\//i.test(String(s.inviteLink || ''))) continue;
          await db
            .insert(globalForceJoinChannels)
            .values({
              title: String(s.title).slice(0, 80),
              inviteLink: String(s.inviteLink).slice(0, 300),
              chatId: s.chatId ? Number(s.chatId) : null,
              checkMode: ['real_check', 'soft_once', 'soft_cooldown'].includes(s.checkMode) ? s.checkMode : 'real_check',
              applyOn: ['all', 'manager', 'both', 'uploader', 'relay'].includes(s.applyOn) ? s.applyOn : 'all',
              cooldownHours: Math.max(1, parseFiniteInt(s.cooldownHours, 24)),
              targetScope: s.targetScope === 'selected' ? 'selected' : 'all',
              targetBotIds: Array.isArray(s.targetBotIds) ? s.targetBotIds.map(Number).filter((n) => n > 0) : [],
              targetImpressions: Math.max(0, parseFiniteInt(s.targetImpressions, 0)),
              startsAt: s.startsAt ? parseFiniteInt(s.startsAt, 0) || null : null,
              endsAt: s.endsAt ? parseFiniteInt(s.endsAt, 0) || null : null,
              isActive: s.isActive !== false,
              sortOrder: i,
              updatedAt: new Date(),
            })
            .run();
          importedSponsors++;
        }
      }

      if (Array.isArray(cfg.admins)) {
        for (const a of cfg.admins) {
          const uid = Number(a?.userId);
          if (!Number.isSafeInteger(uid) || uid <= 0 || adminManager.isSuperAdmin(uid)) continue;
          await adminManager.upsertAdmin({
            userId: uid,
            role: a.role === 'superadmin' ? 'superadmin' : 'admin',
            label: a.label || '',
            permissions: Array.isArray(a.permissions) ? a.permissions : ['dashboard.view'],
            addedBy: callerId,
          });
          importedAdmins++;
        }
      }

      await logAdminAction({
        adminUserId: callerId,
        action: 'config.import',
        targetType: 'system',
        details: { importedSettings, importedSponsors, importedAdmins },
      });

      return {
        ok: true,
        importedSettings,
        importedSponsors,
        importedAdmins,
        settings: await platformSettingsService.getAll(),
      };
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
      await logAdminAction({
        adminUserId: callerId,
        action: 'admin.upsert',
        targetType: 'admin',
        targetId: uid,
        details: { label: payload.label || '' },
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
      await logAdminAction({
        adminUserId: callerId,
        action: 'admin.remove',
        targetType: 'admin',
        targetId: uid,
      });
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
      await logAdminAction({
        adminUserId: callerId,
        action: 'settings.update',
        targetType: 'settings',
        details: { keys: Object.keys(payload || {}).slice(0, 20) },
      });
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
        broadcastTemplates,
        broadcastJobs,
        adminAuditLogs,
        globalForceJoinMembers,
        globalForceJoinLogs,
        globalForceJoinChannels,
        botForceJoinMembers,
        botForceJoinChannels,
        botFileVaultMessages,
        botFilePurchases,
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
