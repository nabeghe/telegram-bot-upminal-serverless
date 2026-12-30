import { db, api, kv } from 'sdk';
import { eq, and, sql } from 'sdk/db';
import { chats, managedBots, starPayments } from '../../tgcloud/schema.js';
import { chatTracker } from '../core/chat/ChatTracker.js';
import { navigationManager } from '../core/activity/NavigationManager.js';
import { Intent } from '../core/activity/Intent.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { registerAllActivities } from '../activities/registerActivities.js';
import {
  buildHomeReplyKeyboard,
  getSupportButtonLabel,
  buildSupportReplyPayload,
  getVipButtonLabel,
  sendVipInvoice,
} from '../activities/HomeActivity.js';
import { forceJoinService } from '../uploader/ForceJoinService.js';
import {
  provisionManagedBot,
  getManagerBotUsername,
  getUserBotQuota,
  syncOwnerLanguageToManagedBots,
} from '../services/ManagedBotService.js';
import { formatShortDate } from '../utils/formatDate.js';

registerAllActivities();

export default async function handleMessage(message, ctx) {
  if (!message || message.chat?.type !== 'private') return;

  const tracked = await chatTracker.trackUpdate({ message });
  const { chatId, userId, lang, isBanned } = tracked;

  const isAdmin = await adminManager.isAdmin(userId);
  const settings = await platformSettingsService.getAll();

  // Out-of-activity global service message: Telegram Stars Successful Payment.
  // Always record an already-charged payment even if ban/maintenance changed right after pre_checkout_query.
  if (message.successful_payment?.currency === 'XTR') {
    const sp = message.successful_payment;
    const chargeId = String(sp.telegram_payment_charge_id || `xtr_${Date.now()}`);
    const payload = String(sp.invoice_payload || '');

    if (payload.startsWith('extra_bot_slot:')) {
      const existingPayment = await db
        .select()
        .from(starPayments)
        .where(eq(starPayments.chargeId, chargeId))
        .get();

      if (!existingPayment) {
        const ins = await db
          .insert(starPayments)
          .values({
            userId,
            chargeId,
            amount: Number(sp.total_amount || 0),
            slotsGranted: 1,
            payload,
          })
          .onConflictDoNothing({ target: starPayments.chargeId })
          .run();

        if (!ins || ins.rowsAffected === undefined || ins.rowsAffected > 0) {
          await db
            .update(chats)
            .set({
              extraBotSlots: sql`${chats.extraBotSlots} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(chats.chatId, chatId))
            .run();
        }
      }

      if (!isBanned) {
        const quotaAfterPay = await getUserBotQuota(userId, settings);
        const msg = richMessage()
          .header('⭐️', i18n.t('manager:create.stars_paid_title', {}, lang))
          .quote(i18n.t('manager:create.stars_paid_desc', { amount: sp.total_amount }, lang))
          .build();
        await api.sendMessage({
          chat_id: chatId,
          ...msg,
          reply_markup: buildHomeReplyKeyboard({
            lang,
            isAdmin,
            canCreate: Boolean(settings.allowNewBots && quotaAfterPay.canCreate),
            settings,
          }),
        });
      }
      return;
    }

    if (payload.startsWith('vip_sub:')) {
      const existingPayment = await db
        .select()
        .from(starPayments)
        .where(eq(starPayments.chargeId, chargeId))
        .get();

      const durationDays = Math.max(1, Number(settings.vipDurationDays || 30));
      const nowSec = Math.floor(Date.now() / 1000);
      let nextVipUntil = nowSec + durationDays * 86400;

      if (!existingPayment) {
        const ins = await db
          .insert(starPayments)
          .values({
            userId,
            chargeId,
            amount: Number(sp.total_amount || 0),
            slotsGranted: 0,
            payload,
          })
          .onConflictDoNothing({ target: starPayments.chargeId })
          .run();

        if (!ins || ins.rowsAffected === undefined || ins.rowsAffected > 0) {
          const cur = await db
            .select({ vipUntil: chats.vipUntil })
            .from(chats)
            .where(eq(chats.chatId, chatId))
            .get();
          const base = Math.max(nowSec, Number(cur?.vipUntil || 0));
          nextVipUntil = base + durationDays * 86400;
          await db
            .update(chats)
            .set({ vipUntil: nextVipUntil, updatedAt: new Date() })
            .where(eq(chats.chatId, chatId))
            .run();
        }
      }

      if (!isBanned) {
        const quotaAfterPay = await getUserBotQuota(userId, settings);
        const untilDate = formatShortDate(nextVipUntil, lang);
        const paidDescKey =
          settings.vipRequireForPaidFiles !== false
            ? 'manager:vip.paid_desc_paid_files'
            : 'manager:vip.paid_desc';
        const msg = richMessage()
          .header('👑', i18n.t('manager:vip.paid_title', {}, lang))
          .quote(
            i18n.t(
              paidDescKey,
              { days: durationDays, until: untilDate, slots: Number(settings.vipExtraBotSlots || 0) },
              lang,
            ),
          )
          .build();
        await api.sendMessage({
          chat_id: chatId,
          ...msg,
          reply_markup: buildHomeReplyKeyboard({
            lang,
            isAdmin,
            canCreate: Boolean(settings.allowNewBots && quotaAfterPay.canCreate),
            settings,
            isVip: quotaAfterPay.isVip,
          }),
        });
      }
      return;
    }
  }

  if (isBanned) {
    const rl = await rateLimiter.check('mgr:ban', userId, 1);
    if (rl.allowed) {
      await api.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('core:errors.banned', {}, lang)).build(),
      });
    }
    return;
  }

  if (settings.maintenanceMode && !isAdmin) {
    const rl = await rateLimiter.check('mgr:maint', userId, 1);
    if (rl.allowed) {
      const maintText = lang === 'fa' ? settings.maintenanceMessageFa : settings.maintenanceMessageEn;
      await api.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(maintText || i18n.t('core:errors.maintenance', {}, lang)).build(),
      });
    }
    return;
  }

  if (!isAdmin && !message.successful_payment && !message.managed_bot_created) {
    const rl = await rateLimiter.check('mgr', userId, settings.rateLimitPerMinute);
    if (!rl.allowed) {
      await api.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('core:errors.rate_limited', {}, lang)).build(),
      });
      return;
    }
  }

  const navCtx = {
    chatId,
    userId,
    lang,
    isAdmin,
    navigation: navigationManager,
    update: ctx?.update,
  };

  // Out-of-activity global service message: Managed Bot Created!
  if (message.managed_bot_created?.bot) {
    const botUser = message.managed_bot_created.bot;
    const res = await provisionManagedBot({ ownerUserId: userId, botUser, lang });
    const quotaAfterCreate = await getUserBotQuota(userId, settings);
    const homeRk = buildHomeReplyKeyboard({
      lang,
      isAdmin,
      canCreate: Boolean(settings.allowNewBots && quotaAfterCreate.canCreate),
      settings,
    });

    if (!res.ok) {
      if (res.reason === 'LIMIT_REACHED') {
        await api.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('manager:create.limit_reached', { max: res.max }, lang)).build(),
          reply_markup: homeRk,
        });
      } else if (res.reason === 'NEW_BOTS_DISABLED') {
        await api.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('manager:create.disabled', {}, lang)).build(),
          reply_markup: homeRk,
        });
      } else {
        await api.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:errors.generic', {}, lang)).build(),
          reply_markup: homeRk,
        });
      }
      return;
    }

    const shouldNotify = await kv.add(`created_notice:${res.bot.botId}`, 1, { ttl: 30 }).catch(() => true);
    if (!shouldNotify) {
      // Even if managed_bot handler already sent the inline notification, refresh the Home ReplyKeyboard
      // when quota is exhausted so the Create Bot button reflects the updated state.
      if (!quotaAfterCreate.canCreate) {
        await api.sendMessage({
          chat_id: chatId,
          ...richMessage().header('🎉', i18n.t('manager:create.created_title', {}, lang)).build(),
          reply_markup: homeRk,
        });
      }
      return;
    }

    const msg = richMessage()
      .header('🎉', i18n.t('manager:create.created_title', {}, lang))
      .quote(i18n.t('manager:create.created_desc', { username: res.bot.username }, lang), { raw: true })
      .build();

    const kb = inlineKeyboard()
      .url(i18n.t('manager:create.btn_go_telegram', {}, lang), `https://t.me/${res.bot.username}`, { style: 'success' })
      .row()
      .button(i18n.t('manager:create.btn_open_bot', {}, lang), `botlist:open:${res.bot.botId}`, { style: 'primary' })
      .row()
      .button(i18n.t('manager:create.btn_add_vault_now', {}, lang), `botlist:vaults:${res.bot.botId}`)
      .row();

    if (!quotaAfterCreate.canCreate) {
      await api.sendMessage({
        chat_id: chatId,
        ...richMessage().header('🎉', i18n.t('manager:create.created_title', {}, lang)).build(),
        reply_markup: homeRk,
      });
    }
    await api.sendMessage({
      chat_id: chatId,
      ...msg,
      reply_markup: kb.buildMarkup(),
    });
    return;
  }

  const text = (message.text || '').trim();

  // Global Platform Sponsor Force-Join on Manager Bot (platform admins are exempt)
  if (!isAdmin && settings.sponsorForceJoinEnabled !== false) {
    const fjCheck = await forceJoinService.checkManagerSponsors({
      platformSettings: settings,
      userId,
      isAdmin,
      isConfirmClick: false,
    });
    if (!fjCheck.passed) {
      const prompt = forceJoinService.buildManagerPromptPayload({
        channels: fjCheck.channels,
        platformSettings: settings,
        lang,
      });
      try {
        await api.sendMessage({ chat_id: chatId, ...prompt });
      } catch (err) {
        if (err?.code === 400 && /can't parse entities/i.test(String(err?.description || ''))) {
          const { parse_mode: _ignored, ...plainPrompt } = prompt;
          await api.sendMessage({ chat_id: chatId, ...plainPrompt });
        } else {
          throw err;
        }
      }
      return;
    }
  }

  // Out-of-activity global commands
  if (text.startsWith('/start')) {
    // Ensure Manager Bot's @username is cached for child bots' deep links
    await getManagerBotUsername();

    const startArg = text.split(/\s+/)[1] || '';
    if (startArg.startsWith('vaults_')) {
      const targetBotId = Number(startArg.slice(7));
      if (Number.isFinite(targetBotId) && targetBotId > 0) {
        const ownedBot = await db
          .select()
          .from(managedBots)
          .where(and(eq(managedBots.botId, targetBotId), eq(managedBots.ownerUserId, userId)))
          .get();
        if (ownedBot) {
          await navigationManager.navigate(chatId, 'bot_vaults', { botId: targetBotId }, navCtx, {
            forceNewMessage: true,
          });
          return;
        }
      }
    }

    if (startArg === 'buy_vip') {
      await navigationManager.goHome(chatId, navCtx, { forceNewMessage: true });
      const sent = await sendVipInvoice({ chatId, userId, settings, lang });
      if (!sent) {
        await api.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('manager:vip.disabled', {}, lang)).build(),
        });
      }
      return;
    }

    await navigationManager.goHome(chatId, navCtx, { forceNewMessage: true });
    return;
  }

  if (text === '/admin' || text.startsWith('/admin ')) {
    await navigationManager.navigate(chatId, 'admin_launch', {}, navCtx, { forceNewMessage: true });
    return;
  }

  // Global Persistent ReplyKeyboard Main Menu buttons (match both fa & en)
  // Use FLAG_NEW_TASK so top-level tab switches never pile up stale wizard states in the back-stack.
  const matchesKey = (key) => text === i18n.t(key, {}, 'fa') || text === i18n.t(key, {}, 'en');
  if (matchesKey('manager:home.kb_my_bots')) {
    await navigationManager.navigate(chatId, 'bot_list', { page: 0 }, navCtx, {
      flags: Intent.FLAG_NEW_TASK,
      forceNewMessage: true,
    });
    return;
  }
  if (matchesKey('manager:home.kb_my_vaults')) {
    await navigationManager.navigate(chatId, 'my_vaults', { page: 0 }, navCtx, {
      flags: Intent.FLAG_NEW_TASK,
      forceNewMessage: true,
    });
    return;
  }
  if (matchesKey('manager:home.btn_help')) {
    await navigationManager.navigate(chatId, 'help', {}, navCtx, {
      flags: Intent.FLAG_NEW_TASK,
      forceNewMessage: true,
    });
    return;
  }
  if (matchesKey('manager:home.btn_create')) {
    await navigationManager.navigate(chatId, 'create_bot', {}, navCtx, {
      flags: Intent.FLAG_NEW_TASK,
      forceNewMessage: true,
    });
    return;
  }
  if (isAdmin && matchesKey('manager:home.btn_admin')) {
    await navigationManager.navigate(chatId, 'admin_launch', {}, navCtx, {
      flags: Intent.FLAG_NEW_TASK,
      forceNewMessage: true,
    });
    return;
  }
  if (matchesKey('core:lang.switch_btn')) {
    const nextLang = lang === 'fa' ? 'en' : 'fa';
    await chatTracker.setLanguage(chatId, nextLang);
    await syncOwnerLanguageToManagedBots(userId, nextLang);
    navCtx.lang = nextLang;
    await navigationManager.goHome(chatId, navCtx, { forceNewMessage: true });
    return;
  }
  if (settings.vipEnabled && Number(settings.vipStarPrice || 0) > 0) {
    const vipCandidates = new Set(
      [
        getVipButtonLabel(settings, 'fa', false),
        getVipButtonLabel(settings, 'en', false),
        getVipButtonLabel(settings, 'fa', true),
        getVipButtonLabel(settings, 'en', true),
      ].filter(Boolean),
    );
    if (vipCandidates.has(text)) {
      await sendVipInvoice({ chatId, userId, settings, lang });
      return;
    }
  }
  if (settings.supportEnabled) {
    const supportCandidates = new Set(
      [
        getSupportButtonLabel(settings, 'fa'),
        getSupportButtonLabel(settings, 'en'),
        i18n.t('manager:home.btn_support', {}, 'fa'),
        i18n.t('manager:home.btn_support', {}, 'en'),
      ].filter(Boolean),
    );
    if (supportCandidates.has(text)) {
      await api.sendMessage({
        chat_id: chatId,
        ...buildSupportReplyPayload(settings, lang),
      });
      return;
    }
  }

  // Dispatch to active Activity
  const { activity } = await navigationManager.getActiveActivity(chatId);
  if (activity) {
    const handled = await activity.onMessage(message, navCtx);
    if (handled) return;
  }

  // Default fallback: show home menu
  await navigationManager.goHome(chatId, navCtx, { forceNewMessage: true });
}
