import { api } from 'sdk';
import { chatTracker } from '../core/chat/ChatTracker.js';
import { navigationManager } from '../core/activity/NavigationManager.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import { i18n } from '../core/i18n/I18n.js';
import { registerAllActivities } from '../activities/registerActivities.js';
import { syncOwnerLanguageToManagedBots } from '../services/ManagedBotService.js';
import { forceJoinService } from '../uploader/ForceJoinService.js';

registerAllActivities();

export default async function handleCallbackQuery(callbackQuery, ctx) {
  if (!callbackQuery) return;
  // Strictly private chats only — never react to callbacks inside groups/channels or message-less inline callbacks
  if (callbackQuery.message?.chat?.type !== 'private') return;
  const data = callbackQuery.data || '';

  const tracked = await chatTracker.trackUpdate({ callback_query: callbackQuery });
  const { chatId, userId, lang, isBanned } = tracked;

  if (data === 'noop') {
    await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
    return;
  }

  if (isBanned) {
    const rl = await rateLimiter.check('mgr:ban', userId, 2);
    if (rl.allowed) {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.banned', {}, lang),
        show_alert: true,
      });
    }
    return;
  }

  const isAdmin = await adminManager.isAdmin(userId);
  const settings = await platformSettingsService.getAll();
  if (settings.maintenanceMode && !isAdmin) {
    const rl = await rateLimiter.check('mgr:maint', userId, 2);
    if (rl.allowed) {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.maintenance', {}, lang),
        show_alert: true,
      });
    }
    return;
  }

  if (!isAdmin) {
    const rl = await rateLimiter.check('mgr', userId, settings.rateLimitPerMinute);
    if (!rl.allowed) {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.rate_limited', {}, lang),
        show_alert: true,
      });
      return;
    }
  }

  const navCtx = {
    chatId,
    userId,
    lang,
    isAdmin,
    editMessageId: callbackQuery.message?.message_id || null,
    navigation: navigationManager,
    update: ctx?.update,
  };

  try {
    // Global Platform Sponsor Force-Join verification button on Manager Bot
    if (data === 'mgr:fj:verify') {
      const fjCheck = await forceJoinService.checkManagerSponsors({
        platformSettings: settings,
        userId,
        isAdmin,
        isConfirmClick: true,
      });
      if (!fjCheck.passed) {
        const prompt = forceJoinService.buildManagerPromptPayload({
          channels: fjCheck.channels,
          platformSettings: settings,
          lang,
        });
        if (callbackQuery.message?.message_id) {
          try {
            await api.editMessageText({
              chat_id: chatId,
              message_id: callbackQuery.message.message_id,
              ...prompt,
            });
          } catch {}
        }
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('uploader:still_not_joined', {}, lang),
          show_alert: true,
        });
        return;
      }

      if (callbackQuery.message?.message_id) {
        try {
          await api.deleteMessage({ chat_id: chatId, message_id: callbackQuery.message.message_id });
        } catch {}
      }
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: '✅' });
      await navigationManager.goHome(chatId, navCtx, { forceNewMessage: true });
      return;
    }

    // Enforce Global Platform Sponsor Force-Join on Manager Bot callbacks (admins exempt)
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
        await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return;
      }
    }

    // Global out-of-activity callbacks
    if (data === 'nav:home') {
      await navigationManager.goHome(chatId, navCtx);
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data === 'nav:back') {
      await navigationManager.goBack(chatId, navCtx);
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data === 'lang:toggle') {
      const nextLang = lang === 'fa' ? 'en' : 'fa';
      await chatTracker.setLanguage(chatId, nextLang);
      await syncOwnerLanguageToManagedBots(userId, nextLang);
      navCtx.lang = nextLang;
      await navigationManager.rerender(chatId, navCtx);
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:lang.switched', {}, nextLang),
      });
      return;
    }

    // Direct jump to Vault Channels setup from bot creation notification
    if (data.startsWith('botlist:vaults:')) {
      const botId = Number(data.split(':')[2]);
      await navigationManager.navigate(chatId, 'bot_vaults', { botId }, navCtx);
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    // Allow jumping directly to a managed bot from creation notification
    if (data.startsWith('botlist:open:')) {
      const botId = Number(data.split(':')[2]);
      await navigationManager.navigate(chatId, 'bot_detail', { botId }, navCtx);
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    // Active activity callback dispatch
    const { activity } = await navigationManager.getActiveActivity(chatId);
    if (activity) {
      const handled = await activity.onCallback(callbackQuery, navCtx);
      if (handled) {
        try {
          await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        } catch {
          // Activity may have already answered with alert
        }
        return;
      }
    }

    await api.answerCallbackQuery({
      callback_query_id: callbackQuery.id,
      text: i18n.t('core:errors.unknown_action', {}, lang),
    });
  } catch (err) {
    console.error('Callback handler error:', err);
    try {
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.generic', {}, lang),
        show_alert: true,
      });
    } catch {}
  }
}
