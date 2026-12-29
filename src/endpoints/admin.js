import { db, kv, tasks, EndpointError } from 'sdk';
import { eq, and, desc, asc, sql } from 'sdk/db';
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
} from '../../tgcloud/schema.js';
import { adminManager, ALL_ADMIN_PERMISSIONS } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { deleteManagedBotCascade } from '../services/ManagedBotService.js';

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length === 0 || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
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
      await requirePerm(callerId, 'dashboard.view');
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
        settings,
        callerChat,
      ] = await Promise.all([
        db.$count(chats, eq(chats.type, 'private')),
        db.$count(chats, eq(chats.status, 'active')),
        db.$count(chats, eq(chats.status, 'blocked')),
        db.$count(chats, eq(chats.isBanned, true)),
        db.$count(managedBots),
        db.$count(managedBots, eq(managedBots.status, 'active')),
        db.$count(managedBots, eq(managedBots.status, 'suspended')),
        db.$count(botFiles),
        db.get(sql`SELECT COALESCE(SUM(download_count), 0) AS total FROM bot_files`),
        db.$count(globalForceJoinChannels, eq(globalForceJoinChannels.isActive, true)),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'pending')),
        kv.get('poller:heartbeat'),
        platformSettingsService.getAll(),
        db.select({ languageCode: chats.languageCode }).from(chats).where(eq(chats.chatId, callerId)).get(),
      ]);

      const resolvedLang = callerChat?.languageCode === 'en' ? 'en' : (callerChat?.languageCode === 'fa' ? 'fa' : (settings.defaultLang === 'en' ? 'en' : 'fa'));

      return {
        admin: profile,
        lang: resolvedLang,
        allPermissions: ALL_ADMIN_PERMISSIONS,
        stats: {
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
        },
        settings,
      };
    }

    case 'listSponsorChannels': {
      await requirePerm(callerId, 'sponsor.manage');
      const rows = await db
        .select()
        .from(globalForceJoinChannels)
        .orderBy(asc(globalForceJoinChannels.sortOrder), desc(globalForceJoinChannels.id))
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
      const applyOn = ['both', 'uploader', 'relay'].includes(payload.applyOn)
        ? payload.applyOn
        : 'both';
      const targetScope = payload.targetScope === 'selected' ? 'selected' : 'all';
      const targetBotIds = Array.isArray(payload.targetBotIds)
        ? payload.targetBotIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : [];

      const values = {
        title: title.slice(0, 80),
        inviteLink: inviteLink.slice(0, 300),
        chatId: payload.chatId ? Number(payload.chatId) : null,
        checkMode,
        applyOn,
        cooldownHours: Math.max(1, Number(payload.cooldownHours || 24)),
        targetScope,
        targetBotIds,
        targetImpressions: Math.max(0, Number(payload.targetImpressions || 0)),
        isActive: payload.isActive !== false,
        sortOrder: Number(payload.sortOrder || 0),
        updatedAt: new Date(),
      };

      if (payload.id) {
        await db
          .update(globalForceJoinChannels)
          .set(values)
          .where(eq(globalForceJoinChannels.id, Number(payload.id)))
          .run();
      } else {
        await db.insert(globalForceJoinChannels).values(values).run();
      }

      const items = await db
        .select()
        .from(globalForceJoinChannels)
        .orderBy(asc(globalForceJoinChannels.sortOrder), desc(globalForceJoinChannels.id))
        .all();
      return { items };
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
        pendingCount,
        doneCount,
        failedCount,
        recentDeletions,
        globalCacheCount,
        botCacheCount,
        starsRow,
      ] = await Promise.all([
        kv.get('poller:heartbeat'),
        kv.get('watchdog:heartbeat'),
        kv.get('deletions:heartbeat'),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'pending')),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'done')),
        db.$count(scheduledDeletions, eq(scheduledDeletions.status, 'failed')),
        db.select().from(scheduledDeletions).orderBy(desc(scheduledDeletions.id)).limit(25).all(),
        db.$count(globalForceJoinMembers),
        db.$count(botForceJoinMembers),
        db.get(sql`SELECT COUNT(*) AS txCount, COALESCE(SUM(amount), 0) AS totalStars FROM star_payments`),
      ]);

      return {
        nowSec: Math.floor(Date.now() / 1000),
        pollerHeartbeat: pollerHb || null,
        watchdogHeartbeat: watchdogHb || null,
        deletionsHeartbeat: deletionsHb || null,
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

    case 'purgeCompletedDeletions': {
      await requirePerm(callerId, 'settings.manage');
      await db.delete(scheduledDeletions).where(eq(scheduledDeletions.status, 'done')).run();
      return { ok: true };
    }

    case 'grantExtraBotSlots': {
      await requirePerm(callerId, 'users.manage');
      const chatId = Number(payload.chatId);
      const delta = Number(payload.delta || 1);
      if (!chatId || !Number.isFinite(delta)) {
        throw new EndpointError('Valid chatId and delta required', { code: 'INVALID_INPUT' });
      }
      await db
        .update(chats)
        .set({
          extraBotSlots: sql`MAX(0, COALESCE(${chats.extraBotSlots}, 0) + ${Math.trunc(delta)})`,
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
      const page = Math.max(0, Number(payload.page || 0));
      const pageSize = Math.max(5, Math.min(50, Number(payload.pageSize || 20)));

      const allBots = await db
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
        .orderBy(desc(managedBots.createdAt))
        .all();

      const filtered = q
        ? allBots.filter(
            (b) =>
              String(b.username || '').toLowerCase().includes(q) ||
              String(b.firstName || '').toLowerCase().includes(q) ||
              String(b.botId).includes(q) ||
              String(b.ownerUserId).includes(q),
          )
        : allBots;

      const total = filtered.length;
      const slice = filtered.slice(page * pageSize, (page + 1) * pageSize);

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

      return { botId, status: suspend ? 'suspended' : 'active' };
    }

    case 'deleteManagedBot': {
      await requirePerm(callerId, 'bots.manage');
      const botId = Number(payload.botId);
      if (!botId) throw new EndpointError('botId required', { code: 'INVALID_INPUT' });
      await deleteManagedBotCascade(botId);
      return { deleted: botId };
    }

    case 'listUsers': {
      await requirePerm(callerId, 'users.manage');
      const q = String(payload.q || '').trim().toLowerCase();
      const page = Math.max(0, Number(payload.page || 0));
      const pageSize = Math.max(5, Math.min(50, Number(payload.pageSize || 20)));

      const allUsers = await db
        .select()
        .from(chats)
        .where(eq(chats.type, 'private'))
        .orderBy(desc(chats.lastActiveAt))
        .all();

      const filtered = q
        ? allUsers.filter(
            (u) =>
              String(u.chatId).includes(q) ||
              String(u.username || '').toLowerCase().includes(q) ||
              String(u.firstName || '').toLowerCase().includes(q) ||
              String(u.lastName || '').toLowerCase().includes(q),
          )
        : allUsers;

      const total = filtered.length;
      const items = filtered.slice(page * pageSize, (page + 1) * pageSize);
      return { items, total, page, pageSize };
    }

    case 'listBroadcastTargets': {
      await requirePerm(callerId, 'settings.manage');
      const [managerReachable, allBots, jobs] = await Promise.all([
        db.$count(chats, and(eq(chats.type, 'private'), eq(chats.status, 'active'), eq(chats.isBanned, false))),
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
        db.select().from(broadcastJobs).orderBy(desc(broadcastJobs.id)).limit(20).all(),
      ]);

      let allBotsReachableTotal = 0;
      const botsWithCounts = [];
      for (const b of allBots) {
        const count = await db.$count(
          botChats,
          and(
            eq(botChats.botId, b.botId),
            eq(botChats.type, 'private'),
            eq(botChats.status, 'active'),
            eq(botChats.isBanned, false),
          ),
        );
        if (b.status === 'active') allBotsReachableTotal += count;
        botsWithCounts.push({ ...b, reachableUsers: count });
      }

      return {
        managerReachable,
        allBotsReachableTotal,
        bots: botsWithCounts,
        jobs,
      };
    }

    case 'startBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const targetType = ['manager', 'single_bot', 'all_bots'].includes(payload.targetType)
        ? payload.targetType
        : 'manager';
      const targetBotId = targetType === 'single_bot' ? Number(payload.targetBotId) : null;
      const text = String(payload.text || '').trim();
      if (!text) throw new EndpointError('Broadcast message text is required', { code: 'INVALID_INPUT' });
      if (targetType === 'single_bot' && !targetBotId) {
        throw new EndpointError('targetBotId is required for single_bot broadcast', { code: 'INVALID_INPUT' });
      }

      let totalRecipients = 0;
      if (targetType === 'manager') {
        totalRecipients = await db.$count(
          chats,
          and(eq(chats.type, 'private'), eq(chats.status, 'active'), eq(chats.isBanned, false)),
        );
      } else if (targetType === 'single_bot') {
        totalRecipients = await db.$count(
          botChats,
          and(
            eq(botChats.botId, targetBotId),
            eq(botChats.type, 'private'),
            eq(botChats.status, 'active'),
            eq(botChats.isBanned, false),
          ),
        );
      } else {
        totalRecipients = await db.$count(
          botChats,
          and(eq(botChats.type, 'private'), eq(botChats.status, 'active'), eq(botChats.isBanned, false)),
        );
      }

      const inserted = await db
        .insert(broadcastJobs)
        .values({
          targetType,
          targetBotId,
          text: text.slice(0, 4000),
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

    case 'cancelBroadcast': {
      await requirePerm(callerId, 'settings.manage');
      const jobId = Number(payload.jobId);
      if (!jobId) throw new EndpointError('jobId required', { code: 'INVALID_INPUT' });
      await db
        .update(broadcastJobs)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(broadcastJobs.id, jobId))
        .run();
      return { cancelled: jobId };
    }

    case 'toggleUserBan': {
      await requirePerm(callerId, 'users.ban');
      const chatId = Number(payload.chatId);
      if (adminManager.isSuperAdmin(chatId)) {
        throw new EndpointError('Cannot ban a root superadmin', { code: 'FORBIDDEN' });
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
      if (!profile.isSuperAdmin) {
        throw new EndpointError('Only root superadmins can manage admins', { code: 'FORBIDDEN' });
      }
      const uid = Number(payload.userId);
      if (!uid) throw new EndpointError('Valid userId required', { code: 'INVALID_INPUT' });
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
      if (!profile.isSuperAdmin) {
        throw new EndpointError('Only root superadmins can remove admins', { code: 'FORBIDDEN' });
      }
      const uid = Number(payload.userId);
      if (!uid) throw new EndpointError('Valid userId required', { code: 'INVALID_INPUT' });
      await adminManager.removeAdmin(uid);
      return { removed: uid };
    }

    case 'setLanguage': {
      const nextLang = payload.lang === 'en' ? 'en' : 'fa';
      await db
        .update(chats)
        .set({ languageCode: nextLang, updatedAt: new Date() })
        .where(eq(chats.chatId, callerId))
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
      if (!profile.isSuperAdmin) {
        throw new EndpointError('Only root superadmins can perform a Factory Reset', { code: 'FORBIDDEN' });
      }
      const configuredPassword = String(process.env.FACTORY_RESET_PASSWORD || '').trim();
      if (!configuredPassword) {
        throw new EndpointError('FACTORY_RESET_PASSWORD is not configured in .env', { code: 'NOT_CONFIGURED' });
      }
      if (String(payload.confirmPhrase || '').trim().toUpperCase() !== 'RESET') {
        throw new EndpointError('Confirmation phrase must be RESET', { code: 'INVALID_CONFIRMATION' });
      }
      if (!timingSafeEqualStr(payload.password, configuredPassword)) {
        throw new EndpointError('Invalid Factory Reset password', { code: 'INVALID_PASSWORD' });
      }

      const tablesToWipe = [
        scheduledDeletions,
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
        'manager:username',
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
