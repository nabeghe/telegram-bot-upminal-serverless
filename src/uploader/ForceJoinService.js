import { db, api } from 'sdk';
import { eq, and, asc, sql } from 'sdk/db';
import {
  chats,
  botAdmins,
  botForceJoinChannels,
  botForceJoinMembers,
  globalForceJoinChannels,
  globalForceJoinMembers,
  globalForceJoinLogs,
} from '../../tgcloud/schema.js';
import { inlineKeyboard, richMessage } from '../core/ui/RichMessage.js';
import { i18n } from '../core/i18n/I18n.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { formatUploaderMessage } from './MessageFormatter.js';

const JOINED_STATUSES = new Set(['member', 'administrator', 'creator']);

export function matchesRole(applyOn, role) {
  const mode = applyOn || 'uploader';
  if (mode === 'all') return true;
  if (mode === 'both') return role === 'uploader' || role === 'relay';
  return mode === role;
}

export async function isBotAdminUser(bot, userId) {
  const uid = Number(userId);
  if (!bot || !Number.isFinite(uid)) return false;
  if (Number(bot.ownerUserId) === uid) return true;
  const row = await db
    .select({ userId: botAdmins.userId, canUpload: botAdmins.canUpload })
    .from(botAdmins)
    .where(and(eq(botAdmins.botId, Number(bot.botId)), eq(botAdmins.userId, uid)))
    .get();
  return Boolean(row && Number(row.userId) === uid && row.canUpload !== false);
}

export class ForceJoinService {
  /**
   * Evaluates BOTH:
   * 1) Global Platform Sponsor Force-Join (default: real verification via Manager Bot `api.getChatMember` + TTL cache)
   * 2) Per-Managed-Bot Force-Join (cached `getChatMember` + quota tracking + `applyOn` placement)
   */
  async checkAll({
    bot,
    relayBotId = null,
    botSettings,
    platformSettings,
    client,
    fallbackClient = null,
    userId,
    role = 'uploader',
    isConfirmClick = false,
    isBotAdmin = null,
    isPlatformAdmin = null,
  }) {
    const platformAdmin =
      isPlatformAdmin !== null ? Boolean(isPlatformAdmin) : await adminManager.isAdmin(userId);
    const botAdmin =
      isBotAdmin !== null ? Boolean(isBotAdmin) : await isBotAdminUser(bot, userId);

    // 1. Platform Global Sponsor Force-Join (platform admins are exempt)
    if (!platformAdmin && platformSettings.sponsorForceJoinEnabled !== false) {
      const sponsorResult = await this._checkGlobalSponsors({
        bot,
        relayBotId,
        platformSettings,
        userId,
        role,
        isConfirmClick,
      });
      if (!sponsorResult.passed) {
        return { passed: false, type: 'sponsor', channels: sponsorResult.channels };
      }
    }

    // 2. Per-Bot Force-Join (bot owner, active bot sub-admins, and platform admins are exempt)
    if (!botAdmin && !platformAdmin) {
      const botResult = await this._checkBotChannels({
        bot,
        botSettings,
        client,
        fallbackClient,
        userId,
        role,
        forceFresh: isConfirmClick,
      });
      if (!botResult.passed) {
        return { passed: false, type: 'bot', channels: botResult.channels };
      }
    }

    return { passed: true };
  }

  /**
   * Evaluates Global Platform Sponsor Force-Join for the Main Manager Bot (`role = 'manager'`).
   * Platform admins are always exempt.
   */
  async checkManagerSponsors({ platformSettings, userId, isAdmin = false, isConfirmClick = false }) {
    if (isAdmin || platformSettings.sponsorForceJoinEnabled === false) {
      return { passed: true, channels: [] };
    }
    return this._checkGlobalSponsors({
      bot: { botId: 0 },
      platformSettings,
      userId,
      role: 'manager',
      isConfirmClick,
    });
  }

  /**
   * Global Sponsor Force-Join:
   * - `real_check` (DEFAULT): Manager Bot (`sdk.api`) calls `api.getChatMember({ chat_id, user_id })`
   *   with DB TTL caching in `global_force_join_members`!
   * - `soft_once` / `soft_cooldown`: Optional fallback modes for external URLs or channels
   *   where the Manager Bot is not an admin.
   */
  async _checkGlobalSponsors({ bot, relayBotId = null, platformSettings, userId, role, isConfirmClick }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const cacheTtl = Math.max(10, Number(platformSettings.globalForceJoinCacheTtl ?? 180));

    // Active VIP users bypass Global Sponsor Force-Join when enabled
    if (platformSettings.vipEnabled && platformSettings.vipSkipSponsor !== false) {
      try {
        const vipRow = await db
          .select({ vipUntil: chats.vipUntil })
          .from(chats)
          .where(eq(chats.chatId, Number(userId)))
          .get();
        if (vipRow?.vipUntil && Number(vipRow.vipUntil) > nowSec) {
          return { passed: true, channels: [] };
        }
      } catch {}
    }

    const activeSponsors = await db
      .select()
      .from(globalForceJoinChannels)
      .where(eq(globalForceJoinChannels.isActive, true))
      .orderBy(asc(globalForceJoinChannels.sortOrder), asc(globalForceJoinChannels.id))
      .all();

    const applicable = activeSponsors.filter((ch) => {
      if (!matchesRole(ch.applyOn || 'both', role)) return false;
      if (ch.startsAt && Number(ch.startsAt) > 0 && nowSec < Number(ch.startsAt)) {
        return false;
      }
      if (ch.endsAt && Number(ch.endsAt) > 0 && nowSec > Number(ch.endsAt)) {
        return false;
      }
      if (ch.targetImpressions > 0 && (ch.currentImpressions || 0) >= ch.targetImpressions) {
        return false;
      }
      if (ch.targetScope === 'selected') {
        if (role === 'manager') return false;
        const ids = Array.isArray(ch.targetBotIds) ? ch.targetBotIds.map(Number) : [];
        return ids.includes(Number(bot.botId)) || (relayBotId ? ids.includes(Number(relayBotId)) : false);
      }
      return true;
    });

    if (applicable.length === 0) return { passed: true, channels: [] };

    const pending = [];

    for (const ch of applicable) {
      const mode = ch.checkMode || (ch.chatId ? 'real_check' : 'soft_once');

      // Real verification via Manager Bot (`sdk.api`) with DB cache
      if (mode === 'real_check' && ch.chatId) {
        const cached = await db
          .select()
          .from(globalForceJoinMembers)
          .where(and(eq(globalForceJoinMembers.channelId, ch.id), eq(globalForceJoinMembers.userId, userId)))
          .get();

        const cacheFresh = !isConfirmClick && cached && nowSec - (cached.checkedAt || 0) < cacheTtl;
        let status = cached?.status || 'left';

        const wasJoinedBefore = JOINED_STATUSES.has(cached?.status || 'left');
        if (!cacheFresh) {
          try {
            const member = await api.getChatMember({ chat_id: Number(ch.chatId), user_id: Number(userId) });
            status = member?.status || 'left';
            await this._upsertGlobalMemberCache(ch.id, userId, status, nowSec);
          } catch (err) {
            const code = Number(err?.code || err?.error_code || 0);
            const desc = String(err?.description || err?.message || '').toLowerCase();
            const isPermanentConfigErr =
              (code === 400 && (desc.includes('chat not found') || desc.includes('user not found') || desc.includes('chat_id is empty') || desc.includes('peer_id_invalid'))) ||
              (code === 403 && (desc.includes('kicked') || desc.includes('not a member') || desc.includes('admin_required') || desc.includes('deactivated')));
            console.warn(`Global sponsor real_check failed (ch=${ch.chatId}, code=${code}):`, err?.description || err?.message);
            if (isPermanentConfigErr) {
              continue;
            }
            // Transient 429/5xx/network error: fail closed instead of silently bypassing
            status = cached?.status || 'left';
          }
        }

        if (JOINED_STATUSES.has(status)) {
          if (isConfirmClick && !wasJoinedBefore) {
            await db
              .update(globalForceJoinChannels)
              .set({ currentClicks: sql`${globalForceJoinChannels.currentClicks} + 1` })
              .where(eq(globalForceJoinChannels.id, ch.id))
              .run();
          }
          continue;
        }

        await db
          .update(globalForceJoinChannels)
          .set({ currentImpressions: sql`${globalForceJoinChannels.currentImpressions} + 1` })
          .where(eq(globalForceJoinChannels.id, ch.id))
          .run();
        pending.push(ch);
        continue;
      }

      // Optional soft modes (`soft_once` / `soft_cooldown`)
      const log = await db
        .select()
        .from(globalForceJoinLogs)
        .where(
          and(
            eq(globalForceJoinLogs.channelId, ch.id),
            eq(globalForceJoinLogs.botId, bot.botId),
            eq(globalForceJoinLogs.userId, userId),
          ),
        )
        .get();

      if (mode === 'soft_cooldown') {
        const cooldownSec = Math.max(1, Number(ch.cooldownHours || 24)) * 3600;
        const recentlyConfirmed = log && log.lastConfirmedAt > 0 && nowSec - log.lastConfirmedAt < cooldownSec;
        if (recentlyConfirmed) continue;

        if (isConfirmClick && log && log.lastPromptedAt > 0) {
          await this._markSponsorConfirmed(ch.id, bot.botId, userId, nowSec);
          continue;
        }

        await this._markSponsorPrompted(ch.id, bot.botId, userId, nowSec);
        pending.push(ch);
        continue;
      }

      // `soft_once`
      if (log && (log.confirmedCount > 0 || log.promptCount > 0)) {
        if (log.confirmedCount === 0) {
          await this._markSponsorConfirmed(ch.id, bot.botId, userId, nowSec);
        }
        continue;
      }

      await this._markSponsorPrompted(ch.id, bot.botId, userId, nowSec);
      pending.push(ch);
    }

    return { passed: pending.length === 0, channels: pending };
  }

  async _upsertGlobalMemberCache(channelId, userId, status, nowSec) {
    const existing = await db
      .select()
      .from(globalForceJoinMembers)
      .where(and(eq(globalForceJoinMembers.channelId, channelId), eq(globalForceJoinMembers.userId, userId)))
      .get();

    if (existing) {
      await db
        .update(globalForceJoinMembers)
        .set({ status, checkedAt: nowSec })
        .where(eq(globalForceJoinMembers.id, existing.id))
        .run();
    } else {
      try {
        await db
          .insert(globalForceJoinMembers)
          .values({ channelId, userId, status, checkedAt: nowSec })
          .run();
      } catch {
        await db
          .update(globalForceJoinMembers)
          .set({ status, checkedAt: nowSec })
          .where(and(eq(globalForceJoinMembers.channelId, channelId), eq(globalForceJoinMembers.userId, userId)))
          .run();
      }
    }
  }

  async _markSponsorPrompted(channelId, botId, userId, nowSec) {
    const existing = await db
      .select()
      .from(globalForceJoinLogs)
      .where(
        and(
          eq(globalForceJoinLogs.channelId, channelId),
          eq(globalForceJoinLogs.botId, botId),
          eq(globalForceJoinLogs.userId, userId),
        ),
      )
      .get();

    if (existing) {
      await db
        .update(globalForceJoinLogs)
        .set({ promptCount: (existing.promptCount || 0) + 1, lastPromptedAt: nowSec })
        .where(eq(globalForceJoinLogs.id, existing.id))
        .run();
    } else {
      try {
        await db
          .insert(globalForceJoinLogs)
          .values({
            channelId,
            botId,
            userId,
            promptCount: 1,
            confirmedCount: 0,
            firstPromptedAt: nowSec,
            lastPromptedAt: nowSec,
            lastConfirmedAt: 0,
          })
          .run();
      } catch {}
    }

    await db
      .update(globalForceJoinChannels)
      .set({ currentImpressions: sql`${globalForceJoinChannels.currentImpressions} + 1` })
      .where(eq(globalForceJoinChannels.id, channelId))
      .run();
  }

  async _markSponsorConfirmed(channelId, botId, userId, nowSec) {
    await db
      .update(globalForceJoinLogs)
      .set({
        confirmedCount: sql`${globalForceJoinLogs.confirmedCount} + 1`,
        lastConfirmedAt: nowSec,
      })
      .where(
        and(
          eq(globalForceJoinLogs.channelId, channelId),
          eq(globalForceJoinLogs.botId, botId),
          eq(globalForceJoinLogs.userId, userId),
        ),
      )
      .run();

    await db
      .update(globalForceJoinChannels)
      .set({ currentClicks: sql`${globalForceJoinChannels.currentClicks} + 1` })
      .where(eq(globalForceJoinChannels.id, channelId))
      .run();
  }

  /**
   * Per-Managed-Bot Force-Join with DB cache, quota tracking, and `applyOn` placement (`uploader` / `relay` / `both`).
   */
  async _checkBotChannels({ bot, botSettings, client, fallbackClient = null, userId, role = 'uploader', forceFresh = false }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const cacheTtl = Math.max(10, Number(botSettings.forceJoinCacheTtl ?? 180));

    const allChannels = await db
      .select()
      .from(botForceJoinChannels)
      .where(and(eq(botForceJoinChannels.botId, bot.botId), eq(botForceJoinChannels.isActive, true)))
      .orderBy(asc(botForceJoinChannels.sortOrder), asc(botForceJoinChannels.id))
      .all();

    const channels = allChannels.filter((ch) => matchesRole(ch.applyOn || 'uploader', role));
    if (channels.length === 0) return { passed: true, channels: [] };

    const missing = [];

    for (const ch of channels) {
      if (ch.mode === 'quota' && ch.targetJoins > 0 && (ch.currentJoins || 0) >= ch.targetJoins) {
        await db.update(botForceJoinChannels).set({ isActive: false }).where(eq(botForceJoinChannels.id, ch.id)).run();
        continue;
      }

      const cached = await db
        .select()
        .from(botForceJoinMembers)
        .where(and(eq(botForceJoinMembers.channelId, ch.id), eq(botForceJoinMembers.userId, userId)))
        .get();

      const cacheFresh = !forceFresh && cached && nowSec - (cached.checkedAt || 0) < cacheTtl;
      let status = cached?.status || 'left';

      if (!cacheFresh) {
        let checked = false;
        let lastErr = null;
        for (const c of [client, fallbackClient].filter(Boolean)) {
          try {
            const member = await c.getChatMember({ chat_id: ch.chatId, user_id: userId });
            status = member?.status || 'left';
            checked = true;
            break;
          } catch (err) {
            lastErr = err;
            // Try fallback client if available
          }
        }
        if (!checked) {
          const code = Number(lastErr?.code || lastErr?.error_code || 0);
          const desc = String(lastErr?.description || lastErr?.message || '').toLowerCase();
          const isPermanentConfigErr =
            (code === 400 && (desc.includes('chat not found') || desc.includes('user not found') || desc.includes('chat_id is empty') || desc.includes('peer_id_invalid'))) ||
            (code === 403 && (desc.includes('kicked') || desc.includes('not a member') || desc.includes('admin_required') || desc.includes('deactivated')));
          if (isPermanentConfigErr) continue;
          // Transient 429/5xx/network error: fail closed using cached status or 'left'
          if (!JOINED_STATUSES.has(status)) {
            missing.push(ch);
          }
          continue;
        }

        const isJoined = JOINED_STATUSES.has(status);
        const shouldCount = isJoined && ch.mode === 'quota' && !cached?.counted;
        let didMarkCounted = false;

        if (cached) {
          await db
            .update(botForceJoinMembers)
            .set({
              status,
              counted: shouldCount ? true : Boolean(cached.counted),
              checkedAt: nowSec,
            })
            .where(eq(botForceJoinMembers.id, cached.id))
            .run();
          didMarkCounted = shouldCount;
        } else {
          try {
            const ins = await db
              .insert(botForceJoinMembers)
              .values({
                channelId: ch.id,
                botId: bot.botId,
                userId,
                status,
                counted: shouldCount,
                checkedAt: nowSec,
              })
              .onConflictDoNothing({ target: [botForceJoinMembers.channelId, botForceJoinMembers.userId] })
              .run();
            didMarkCounted = shouldCount && (!ins || ins.rowsAffected === undefined || ins.rowsAffected > 0);
          } catch {}
        }

        if (didMarkCounted) {
          const nextJoins = (ch.currentJoins || 0) + 1;
          const reached = ch.targetJoins > 0 && nextJoins >= ch.targetJoins;
          await db
            .update(botForceJoinChannels)
            .set({
              currentJoins: sql`${botForceJoinChannels.currentJoins} + 1`,
              isActive: reached ? false : ch.isActive,
            })
            .where(eq(botForceJoinChannels.id, ch.id))
            .run();
        }
      }

      if (!JOINED_STATUSES.has(status)) {
        missing.push(ch);
      }
    }

    return { passed: missing.length === 0, channels: missing };
  }

  /**
   * Build the Rich Message + Styled Inline Keyboard for either sponsor or per-bot force-join.
   */
  buildPromptPayload({ type, channels, secret, userName, bot, botSettings, platformSettings, lang }) {
    let text;
    if (type === 'sponsor') {
      const customSponsor = lang === 'fa' ? platformSettings.sponsorMessageFa : platformSettings.sponsorMessageEn;
      text = customSponsor && customSponsor.trim()
        ? customSponsor
        : i18n.t('uploader:sponsor_prompt', {}, lang);
    } else {
      text = formatUploaderMessage(
        'force_join_prompt',
        { user_name: userName, bot_username: bot.username },
        botSettings,
        lang,
      );
    }

    const kb = inlineKeyboard();
    for (const ch of channels) {
      kb.url(`📢 ${ch.title}`, ch.inviteLink, { style: 'primary' }).row();
    }
    kb.button(i18n.t('uploader:btn_verify_join', {}, lang), `verify:${secret}`, { style: 'success' }).row();

    const rich = richMessage().raw(text).build();
    return {
      ...rich,
      reply_markup: kb.buildMarkup(),
    };
  }

  /**
   * Build the Rich Message + Styled Inline Keyboard for Global Sponsor Force-Join on the Manager Bot.
   */
  buildManagerPromptPayload({ channels, platformSettings, lang }) {
    const customSponsor = lang === 'fa' ? platformSettings.sponsorMessageFa : platformSettings.sponsorMessageEn;
    const text =
      customSponsor && customSponsor.trim()
        ? customSponsor
        : i18n.t('manager:sponsor.prompt', {}, lang);

    const kb = inlineKeyboard();
    for (const ch of channels) {
      kb.url(`📢 ${ch.title}`, ch.inviteLink, { style: 'primary' }).row();
    }
    kb.button(i18n.t('manager:sponsor.btn_verify', {}, lang), 'mgr:fj:verify', { style: 'success' }).row();

    const rich = richMessage().raw(text).build();
    return {
      ...rich,
      reply_markup: kb.buildMarkup(),
    };
  }
}

export const forceJoinService = new ForceJoinService();
