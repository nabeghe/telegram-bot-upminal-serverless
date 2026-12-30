import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import { managedBots, botChats } from '../../tgcloud/schema.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { i18n } from '../core/i18n/I18n.js';
import { mergeBotSettings, resolveManagedBotLang } from '../services/ManagedBotService.js';
import { formatUploaderMessage } from './MessageFormatter.js';
import { forceJoinService } from './ForceJoinService.js';

/**
 * Lightweight Anti-Ban Relay / Redirector Bot Handler.
 * Never sends media files; optionally enforces Force-Join (`applyOn: 'relay' | 'both'`),
 * then redirects `/start <payload>` traffic to the active target Uploader Bot.
 */
export class RelayHandler {
  async handle({ bot, botSettings, platformSettings = {}, client, update }) {
    if (update?.callback_query) {
      await this._handleCallback({ bot, botSettings, platformSettings, client, callbackQuery: update.callback_query });
      return;
    }

    const message = update?.message;
    if (!message || message.chat?.type !== 'private') return;

    const chatId = message.chat.id;
    const from = message.from || message.chat;
    const userId = Number(from?.id || chatId);
    const userName = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || String(chatId);
    const lang = resolveManagedBotLang({ bot, botSettings, telegramUser: from });
    const text = (message.text || '').trim();

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(userId))) {
      const rl = await rateLimiter.check(`relay:maint:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        const maintText = lang === 'fa' ? platformSettings.maintenanceMessageFa : platformSettings.maintenanceMessageEn;
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(maintText || i18n.t('core:errors.maintenance', {}, lang)).build(),
        });
      }
      return;
    }

    const relayUserRow = await this._upsertRelayChat(bot, message.chat, from, lang);
    if (relayUserRow?.isBanned && userId !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`relay:ban:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:errors.banned', {}, lang)).build(),
        });
      }
      return;
    }

    if (userId !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`relay:${bot.botId}`, userId, platformSettings?.rateLimitPerMinute || 30);
      if (!rl.allowed) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:errors.rate_limited', {}, lang)).build(),
        });
        return;
      }
    }

    const targetBot = await this._resolveTarget(bot);
    if (!targetBot) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:relay_no_target', {}, lang)).build(),
      });
      return;
    }

    const isOwner = userId === Number(bot.ownerUserId);
    const targetUserRow = !isOwner
      ? await db
          .select({ isBanned: botChats.isBanned })
          .from(botChats)
          .where(and(eq(botChats.botId, targetBot.botId), eq(botChats.chatId, userId)))
          .get()
      : null;
    if (targetUserRow?.isBanned) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('core:errors.banned', {}, lang)).build(),
      });
      return;
    }

    const match = text.match(/^\/start(?:@\S+)?\s+(\S+)/i);
    if (match) {
      const payload = match[1].trim();
      if (/^[fb]-[A-Za-z0-9_-]{4,48}$/.test(payload)) {
        await this._sendRedirectWithForceJoin({
          bot,
          targetBot,
          botSettings,
          platformSettings,
          client,
          chatId,
          userId,
          userName,
          payload,
          lang,
          isConfirmClick: false,
        });
        return;
      }
    }

    const mainLink = `https://t.me/${targetBot.username}`;
    const welcomeText = formatUploaderMessage(
      'relay_welcome_message',
      {
        user_name: userName,
        bot_username: targetBot.username,
        relay_username: bot.username,
        link: mainLink,
        secret: '',
      },
      botSettings,
      lang,
    );
    const kb = inlineKeyboard()
      .url(i18n.t('uploader:relay_welcome_button', {}, lang), mainLink, { style: 'primary' })
      .row();

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage().raw(welcomeText).build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _upsertRelayChat(bot, chat, from, lang) {
    const botId = Number(bot.botId);
    const chatId = Number(chat?.id || from?.id || 0);
    if (!chatId) return null;
    const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || String(chatId);
    const username = from?.username || null;
    const existing = await db
      .select()
      .from(botChats)
      .where(and(eq(botChats.botId, botId), eq(botChats.chatId, chatId)))
      .get();
    if (existing) {
      try {
        await db
          .update(botChats)
          .set({ name, username, status: 'active', lastActiveAt: new Date(), updatedAt: new Date() })
          .where(eq(botChats.id, existing.id))
          .run();
      } catch {}
      return existing;
    }
    try {
      await db
        .insert(botChats)
        .values({
          botId,
          chatId,
          type: 'private',
          username,
          name,
          languageCode: lang,
          status: 'active',
          isBanned: false,
          lastActiveAt: new Date(),
          updatedAt: new Date(),
        })
        .run();
    } catch {}
    return { isBanned: false };
  }

  async _resolveTarget(bot) {
    if (!bot.targetBotId) return null;
    if (Number(bot.targetBotId) === Number(bot.botId)) return null;
    const targetBot = await db
      .select()
      .from(managedBots)
      .where(eq(managedBots.botId, Number(bot.targetBotId)))
      .get();
    if (
      !targetBot ||
      !targetBot.username ||
      targetBot.status !== 'active' ||
      (targetBot.role && targetBot.role !== 'uploader')
    ) {
      return null;
    }
    return targetBot;
  }

  async _handleCallback({ bot, botSettings, platformSettings, client, callbackQuery }) {
    if (callbackQuery.message?.chat?.type && callbackQuery.message.chat.type !== 'private') return;
    const data = callbackQuery.data || '';
    if (!data.startsWith('verify:')) return;

    const chatId = callbackQuery.message?.chat?.id || callbackQuery.from.id;
    const userId = Number(callbackQuery.from.id);
    const userName =
      [callbackQuery.from.first_name, callbackQuery.from.last_name].filter(Boolean).join(' ') ||
      callbackQuery.from.username ||
      String(userId);
    const lang = resolveManagedBotLang({ bot, botSettings, telegramUser: callbackQuery.from });
    const payload = data.slice(7);

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(userId))) {
      const rl = await rateLimiter.check(`relay:maint:${bot.botId}`, userId, 2);
      if (rl.allowed) {
        const maintText = lang === 'fa' ? platformSettings.maintenanceMessageFa : platformSettings.maintenanceMessageEn;
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: (maintText || i18n.t('core:errors.maintenance', {}, lang)).slice(0, 190),
          show_alert: true,
        });
      }
      return;
    }

    const relayUserRow = await this._upsertRelayChat(bot, callbackQuery.message?.chat, callbackQuery.from, lang);
    if (relayUserRow?.isBanned && userId !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`relay:ban:${bot.botId}`, userId, 2);
      if (rl.allowed) {
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('core:errors.banned', {}, lang),
          show_alert: true,
        });
      }
      return;
    }

    if (userId !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`relay:${bot.botId}`, userId, platformSettings?.rateLimitPerMinute || 30);
      if (!rl.allowed) {
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('core:errors.rate_limited', {}, lang),
          show_alert: true,
        });
        return;
      }
    }

    const targetBot = await this._resolveTarget(bot);
    if (!targetBot) {
      await client.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('uploader:relay_no_target', {}, lang),
        show_alert: true,
      });
      return;
    }

    const isOwner = userId === Number(bot.ownerUserId);
    const targetUserRow = !isOwner
      ? await db
          .select({ isBanned: botChats.isBanned })
          .from(botChats)
          .where(and(eq(botChats.botId, targetBot.botId), eq(botChats.chatId, userId)))
          .get()
      : null;
    if (targetUserRow?.isBanned) {
      await client.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.banned', {}, lang),
        show_alert: true,
      });
      return;
    }

    const passed = await this._sendRedirectWithForceJoin({
      bot,
      targetBot,
      botSettings,
      platformSettings,
      client,
      chatId,
      userId,
      userName,
      payload,
      lang,
      isConfirmClick: true,
      promptMessageId: callbackQuery.message?.message_id || null,
    });

    await client.answerCallbackQuery({
      callback_query_id: callbackQuery.id,
      text: passed ? '✅' : i18n.t('uploader:still_not_joined', {}, lang),
      show_alert: !passed,
    });
  }

  async _sendRedirectWithForceJoin({
    bot,
    targetBot,
    botSettings,
    platformSettings,
    client,
    chatId,
    userId,
    userName,
    payload,
    lang,
    isConfirmClick,
    promptMessageId = null,
  }) {
    const targetClient = targetBot.token ? new BotApiClient(targetBot.token) : null;
    const targetBotSettings = mergeBotSettings(targetBot.settings, platformSettings);
    const check = await forceJoinService.checkAll({
      bot: targetBot,
      relayBotId: bot.botId,
      botSettings: targetBotSettings,
      platformSettings,
      client,
      fallbackClient: targetClient,
      userId,
      role: 'relay',
      isConfirmClick,
    });

    if (!check.passed) {
      const prompt = forceJoinService.buildPromptPayload({
        type: check.type,
        channels: check.channels,
        secret: payload,
        userName,
        bot: targetBot,
        botSettings: targetBotSettings,
        platformSettings,
        lang,
      });
      if (promptMessageId) {
        try {
          await client.editMessageText({ chat_id: chatId, message_id: promptMessageId, ...prompt });
          return false;
        } catch (err) {
          if (/message is not modified/i.test(String(err?.description || ''))) {
            return false;
          }
        }
      }
      await client.sendMessage({ chat_id: chatId, ...prompt });
      return false;
    }

    if (promptMessageId) {
      try {
        await client.deleteMessage({ chat_id: chatId, message_id: promptMessageId });
      } catch {}
    }

    const targetLink = `https://t.me/${targetBot.username}?start=${encodeURIComponent(payload)}`;
    const vars = {
      user_name: userName,
      bot_username: targetBot.username,
      relay_username: bot.username,
      link: targetLink,
      secret: payload,
    };

    const msgText = formatUploaderMessage('relay_redirect_message', vars, botSettings, lang);
    const rawBtnTemplate =
      String(botSettings?.messages?.relay_button_text || '').trim() ||
      i18n.t('uploader:relay_button_text', {}, lang);
    const btnText =
      rawBtnTemplate.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m)).trim() ||
      i18n.t('uploader:relay_button_text', {}, lang);

    const kb = inlineKeyboard()
      .url(btnText, targetLink, { style: 'primary' })
      .row();

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage().raw(msgText).build(),
      reply_markup: kb.buildMarkup(),
    });
    return true;
  }
}

export const relayHandler = new RelayHandler();
