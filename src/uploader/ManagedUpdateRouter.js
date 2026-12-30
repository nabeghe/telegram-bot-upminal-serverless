import { db, kv } from 'sdk';
import { eq, and, desc, sql } from 'sdk/db';
import {
  managedBots,
  botChats,
  botFiles,
  botBatches,
  botFilePurchases,
  botForceJoinChannels,
  botForceJoinMembers,
} from '../../tgcloud/schema.js';
import { BotApiClient, redactBotToken } from '../core/telegram/BotApiClient.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { normalizeLang, i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import {
  mergeBotSettings,
  resolvePublicBotUsername,
  resolveManagedBotLang,
  deleteBatchCascade,
} from '../services/ManagedBotService.js';
import { isPaidStarsFilesAllowed } from '../services/ManagedBotCascade.js';
import { formatUploaderMessage } from './MessageFormatter.js';
import { generateBatchSecret } from './SecretGenerator.js';
import { detectMedia, getMaxBatchFiles, uploadHandler } from './UploadHandler.js';
import { forceJoinService } from './ForceJoinService.js';
import { fileDeliveryService } from './FileDeliveryService.js';
import { relayHandler } from './RelayHandler.js';
import { resolveBotAdminAccess, hasBotPerm } from '../core/auth/BotAdminPermissions.js';
import { inBotAdminPanel, trackAndReplaceBotMenu } from './InBotAdminPanel.js';

export class ManagedUpdateRouter {
  async processUpdates(bot, updates = [], platformSettings) {
    let maxUpdateId = bot.lastUpdateId || 0;
    let lastUpdateError = null;
    if (!Array.isArray(updates) || updates.length === 0) {
      return { maxUpdateId, lastUpdateError };
    }

    const client = new BotApiClient(bot.token);
    const botSettings = mergeBotSettings(bot.settings, platformSettings);

    for (let i = 0; i < updates.length; i++) {
      const upd = updates[i];
      const msg = upd?.message;

      // Coalesce consecutive private-chat media messages sharing the same media_group_id
      if (bot.role !== 'relay' && msg?.chat?.type === 'private' && msg.media_group_id && detectMedia(msg)) {
        const groupId = String(msg.media_group_id);
        const chatId = Number(msg.chat.id);
        const grouped = [msg];
        let lastIdx = i;
        while (lastIdx + 1 < updates.length) {
          const nextMsg = updates[lastIdx + 1]?.message;
          if (
            nextMsg?.chat?.type === 'private' &&
            Number(nextMsg.chat.id) === chatId &&
            String(nextMsg.media_group_id || '') === groupId &&
            detectMedia(nextMsg)
          ) {
            grouped.push(nextMsg);
            lastIdx += 1;
          } else {
            break;
          }
        }

        try {
          await this._handleMediaGroupMessages(bot, botSettings, platformSettings, client, grouped);
        } catch (err) {
          lastUpdateError = redactBotToken(err?.description || err?.message || 'Media group handler error').slice(0, 250);
          console.error(`Managed bot ${bot.botId} media_group ${groupId} error:`, lastUpdateError);
        }

        for (let k = i; k <= lastIdx; k++) {
          if (updates[k].update_id > maxUpdateId) maxUpdateId = updates[k].update_id;
        }
        i = lastIdx;
        continue;
      }

      try {
        await this.processUpdate(bot, upd, platformSettings);
        if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
      } catch (err) {
        lastUpdateError = redactBotToken(err?.description || err?.message || 'Update handler error').slice(0, 250);
        console.error(`Managed bot ${bot.botId} update ${upd.update_id} error:`, lastUpdateError);
        if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
      }
    }

    return { maxUpdateId, lastUpdateError };
  }

  async _handleMediaGroupMessages(bot, botSettings, platformSettings, client, messages) {
    const first = messages[0];
    if (!first?.from || first.chat?.type !== 'private') return;

    const userRow = await this._upsertBotChat(bot, first.chat, first.from, botSettings);
    const lang = userRow.lang;
    const chatId = first.chat.id;
    const userId = first.from.id;

    if (userRow.isBanned && Number(userId) !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`bot:ban:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:banned', {}, lang)).build(),
        });
      }
      return;
    }

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(userId))) {
      const rl = await rateLimiter.check(`bot:maint:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        const maintText = lang === 'fa' ? platformSettings.maintenanceMessageFa : platformSettings.maintenanceMessageEn;
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(maintText || i18n.t('core:errors.maintenance', {}, lang)).build(),
        });
      }
      return;
    }

    const access = await resolveBotAdminAccess(bot, userId);
    const canUpload = hasBotPerm(access, 'upload');
    if (!canUpload) {
      const rl = await rateLimiter.check(`bot:${bot.botId}`, userId, platformSettings?.rateLimitPerMinute ?? 25);
      if (!rl.allowed) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:errors.rate_limited', {}, lang)).build(),
        });
        return;
      }
      const fallback = formatUploaderMessage(
        'default_user',
        { user_name: userRow.name, bot_username: bot.username },
        botSettings,
        lang,
      );
      await client.sendMessage({ chat_id: chatId, ...richMessage().raw(fallback).build() });
      return;
    }

    if (userRow.pendingPayload === 'adm:wiz') {
      const handled = await inBotAdminPanel.handleWizardMedia({
        bot,
        platformSettings,
        client,
        chatId,
        messages,
        lang,
      });
      if (handled) return;
    }

    const activeBatchId = userRow.pendingPayload?.startsWith('batch:')
      ? Number(userRow.pendingPayload.slice(6))
      : null;

    await uploadHandler.handleMediaGroup({
      bot,
      botSettings,
      platformSettings,
      client,
      messages,
      lang,
      batchId: activeBatchId,
      showManageButton: hasBotPerm(access, 'files'),
    });
  }

  async processUpdate(bot, update, platformSettings) {
    const client = new BotApiClient(bot.token);
    const botSettings = mergeBotSettings(bot.settings, platformSettings);

    // Lightweight Anti-Ban Relay Bot mode
    if (bot.role === 'relay') {
      await relayHandler.handle({ bot, botSettings, platformSettings, client, update });
      return;
    }

    if (update.my_chat_member) {
      await this._handleMyChatMember(bot, update.my_chat_member);
      return;
    }

    if (update.chat_member) {
      await this._handleChatMember(bot, botSettings, platformSettings, client, update.chat_member);
      return;
    }

    if (update.pre_checkout_query) {
      await this._handlePreCheckoutQuery(bot, platformSettings, client, update.pre_checkout_query);
      return;
    }

    if (update.callback_query) {
      await this._handleCallback(bot, botSettings, platformSettings, client, update.callback_query);
      return;
    }

    if (update.message) {
      await this._handleMessage(bot, botSettings, platformSettings, client, update.message);
    }
  }

  async _handlePreCheckoutQuery(bot, platformSettings, client, query) {
    if (!query?.id) return;
    const reject = async (msg) => {
      try {
        await client.answerPreCheckoutQuery({
          pre_checkout_query_id: query.id,
          ok: false,
          error_message: msg,
        });
      } catch {}
    };

    const buyerId = Number(query.from?.id || 0);
    if (!buyerId) {
      await reject('Invalid buyer.');
      return;
    }

    const rl = await rateLimiter.check(`precheckout:${bot.botId}`, buyerId, 15);
    if (!rl.allowed) {
      await reject('Too many checkout attempts. Please wait a moment.');
      return;
    }

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(buyerId))) {
      await reject('Platform is currently under maintenance. Please try again later.');
      return;
    }

    const payload = String(query.invoice_payload || '');
    const m = payload.match(/^unlock:(file|batch):(\d+)$/);
    if (!m || query.currency !== 'XTR') {
      await reject('Invalid invoice payload.');
      return;
    }

    if (buyerId !== Number(bot.ownerUserId)) {
      const buyerRow = await db
        .select({ isBanned: botChats.isBanned })
        .from(botChats)
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, buyerId)))
        .get();
      if (buyerRow?.isBanned) {
        await reject('Your account is restricted on this bot.');
        return;
      }
    }

    const targetType = m[1];
    const targetId = Number(m[2]);
    const tbl = targetType === 'batch' ? botBatches : botFiles;
    const item = await db
      .select()
      .from(tbl)
      .where(and(eq(tbl.id, targetId), eq(tbl.botId, bot.botId)))
      .get();

    const price = Math.max(0, Number(item?.starPrice || 0));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!item || !item.isActive || price <= 0 || Number(query.total_amount) !== price) {
      await reject('This item is no longer available or price changed.');
      return;
    }
    const paidAllowed = await isPaidStarsFilesAllowed(bot.ownerUserId, platformSettings);
    if (!paidAllowed.allowed) {
      await reject('This paid item is temporarily unavailable.');
      return;
    }
    if (item.expiresAt && item.expiresAt > 0 && nowSec > item.expiresAt) {
      await reject('This link has expired.');
      return;
    }
    if (item.maxDownloads && item.maxDownloads > 0 && (item.downloadCount || 0) >= item.maxDownloads) {
      await reject('Download limit for this item has been reached.');
      return;
    }

    const alreadyPaid = await db
      .select({ id: botFilePurchases.id })
      .from(botFilePurchases)
      .where(
        and(
          eq(botFilePurchases.botId, bot.botId),
          eq(botFilePurchases.targetType, targetType),
          eq(botFilePurchases.targetId, targetId),
          eq(botFilePurchases.buyerUserId, buyerId),
        ),
      )
      .get();
    if (alreadyPaid) {
      await reject('You have already unlocked this item. Open the link again.');
      return;
    }

    try {
      await client.answerPreCheckoutQuery({
        pre_checkout_query_id: query.id,
        ok: true,
      });
    } catch {}
  }

  async _upsertBotChat(bot, chat, user, botSettings = {}) {
    const botId = Number(bot.botId);
    const chatId = Number(chat.id);
    const isPrivate = chat.type === 'private';
    const name = isPrivate
      ? [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.username || String(chatId)
      : chat.title || String(chatId);
    const username = isPrivate ? (user?.username || null) : (chat.username || null);
    const defaultLang = normalizeLang(botSettings.language, 'fa');
    const initialLang = isPrivate
      ? resolveManagedBotLang({ bot, botSettings, telegramUser: user })
      : defaultLang;

    const existing = await db
      .select()
      .from(botChats)
      .where(and(eq(botChats.botId, botId), eq(botChats.chatId, chatId)))
      .get();

    if (existing) {
      await db
        .update(botChats)
        .set({
          name,
          username,
          status: 'active',
          lastActiveAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(botChats.id, existing.id))
        .run();
      const effectiveLang = resolveManagedBotLang({ bot, botSettings, userRow: existing, telegramUser: user });
      return { ...existing, name, username, lang: effectiveLang };
    }

    try {
      await db
        .insert(botChats)
        .values({
          botId,
          chatId,
          type: chat.type || 'private',
          username,
          name,
          languageCode: initialLang,
          status: 'active',
          isBanned: false,
          lastActiveAt: new Date(),
          updatedAt: new Date(),
        })
        .run();
    } catch {
      // Concurrent insert for the same (botId, chatId) — update instead
      await db
        .update(botChats)
        .set({
          name,
          username,
          status: 'active',
          lastActiveAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(botChats.botId, botId), eq(botChats.chatId, chatId)))
        .run();
    }

    return { botId, chatId, name, username, isBanned: false, pendingPayload: null, lang: initialLang };
  }

  async _sendUnlockInvoice({ client, chatId, targetType, targetId, price, title, lang }) {
    await client.sendInvoice({
      chat_id: chatId,
      title: i18n.t('uploader:paid.invoice_title', { title: String(title || '').slice(0, 32) }, lang),
      description: i18n.t('uploader:paid.invoice_desc', { price }, lang),
      payload: `unlock:${targetType}:${targetId}`,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: i18n.t('uploader:paid.invoice_label', {}, lang), amount: price }],
    });
  }

  async _handleMessage(bot, botSettings, platformSettings, client, message) {
    if (message.chat?.type !== 'private' || !message.from) return;

    const userRow = await this._upsertBotChat(bot, message.chat, message.from, botSettings);

    // Handle Telegram Stars payment for Paid File / Batch unlock on this child bot
    if (message.successful_payment?.currency === 'XTR') {
      const sp = message.successful_payment;
      const payload = String(sp.invoice_payload || '');
      const m = payload.match(/^unlock:(file|batch):(\d+)$/);
      if (m) {
        const targetType = m[1];
        const targetId = Number(m[2]);
        const chargeId = String(sp.telegram_payment_charge_id || `child_xtr_${Date.now()}`);
        try {
          await db
            .insert(botFilePurchases)
            .values({
              botId: bot.botId,
              targetType,
              targetId,
              buyerUserId: Number(message.from.id),
              starsPaid: Number(sp.total_amount || 0),
              chargeId,
            })
            .onConflictDoNothing({ target: botFilePurchases.chargeId })
            .run();
        } catch {}

        const tbl = targetType === 'batch' ? botBatches : botFiles;
        const item = await db
          .select()
          .from(tbl)
          .where(and(eq(tbl.id, targetId), eq(tbl.botId, bot.botId)))
          .get();

        if (item?.secret) {
          if (targetType === 'batch') {
            await fileDeliveryService.deliverBatch({
              bot,
              botSettings,
              client,
              chatId: message.chat.id,
              secret: item.secret,
              lang: userRow.lang,
            });
          } else {
            await fileDeliveryService.deliver({
              bot,
              botSettings,
              client,
              chatId: message.chat.id,
              secret: item.secret,
              lang: userRow.lang,
            });
          }
        }
        return;
      }
    }
    const lang = userRow.lang;
    const chatId = message.chat.id;
    const userId = message.from.id;

    if (userRow.isBanned && Number(userId) !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`bot:ban:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:banned', {}, lang)).build(),
        });
      }
      return;
    }

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(userId))) {
      const rl = await rateLimiter.check(`bot:maint:${bot.botId}`, userId, 1);
      if (rl.allowed) {
        const maintText = lang === 'fa' ? platformSettings.maintenanceMessageFa : platformSettings.maintenanceMessageEn;
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(maintText || i18n.t('core:errors.maintenance', {}, lang)).build(),
        });
      }
      return;
    }

    const access = await resolveBotAdminAccess(bot, userId);
    const canUpload = hasBotPerm(access, 'upload');

    // Rate limit regular users strictly, and apply a high safety cap for bot admins/owners to prevent flood bans
    const baseLimit = platformSettings?.rateLimitPerMinute ?? 25;
    const effectiveLimit = access.isActive ? Math.max(120, baseLimit * 4) : baseLimit;
    const rl = await rateLimiter.check(`bot:${bot.botId}`, userId, effectiveLimit);
    if (!rl.allowed) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('core:errors.rate_limited', {}, lang)).build(),
      });
      return;
    }

    const text = (message.text || '').trim();

    // 0. `/start` always takes precedence (deep-link retrieval OR reset to Admin Panel / Welcome)
    if (/^\/start(?:@\S+)?(?:\s|$)/i.test(text)) {
      const payload = text.split(/\s+/)[1] || '';
      if (/^[fb]-[A-Za-z0-9_-]{4,48}$/.test(payload)) {
        await this._deliverWithForceJoin({
          bot,
          botSettings,
          platformSettings,
          client,
          chatId,
          userId,
          userName: userRow.name,
          secret: payload,
          lang,
          isConfirmClick: false,
        });
        return;
      }

      if (userRow.pendingPayload) {
        await db
          .update(botChats)
          .set({ pendingPayload: null, updatedAt: new Date() })
          .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
          .run();
        await kv.delete(`wiz:${bot.botId}:${chatId}`).catch(() => {});
        await kv.delete(`fj_wiz:${bot.botId}:${chatId}`).catch(() => {});
      }

      if (access.isActive) {
        await inBotAdminPanel.renderHome({ bot, botSettings, client, chatId, access, lang });
        return;
      }

      const replyText = formatUploaderMessage(
        'welcome',
        { user_name: userRow.name, bot_username: bot.username },
        botSettings,
        lang,
      );
      const welcomePayload = {
        chat_id: chatId,
        ...richMessage().raw(replyText).build(),
      };
      if (botSettings.languageMode === 'both') {
        welcomePayload.reply_markup = inlineKeyboard()
          .button(i18n.t('core:lang.switch_btn', {}, lang), 'lang:toggle')
          .row()
          .buildMarkup();
      }
      const sent = await client.sendMessage(welcomePayload);
      if (sent?.message_id) {
        await trackAndReplaceBotMenu({ botId: bot.botId, client, chatId, newMessageId: sent.message_id });
      }
      return;
    }

    // 0.5 Pending In-Bot Admin Panel flow (wizard, link search, edit field, add sub-admin)
    if (access.isActive && userRow.pendingPayload?.startsWith('adm:')) {
      const handled = await inBotAdminPanel.handlePendingMessage({
        bot,
        platformSettings,
        client,
        message,
        userRow,
        access,
        lang,
      });
      if (handled) return;
    }

    // 1. Authorized uploader sending media -> quick upload to vaults (or append to active batch)
    if (canUpload && detectMedia(message)) {
      const activeBatchId = userRow.pendingPayload?.startsWith('batch:')
        ? Number(userRow.pendingPayload.slice(6))
        : null;
      await uploadHandler.handle({
        bot,
        botSettings,
        platformSettings,
        client,
        message,
        lang,
        batchId: activeBatchId,
        showManageButton: hasBotPerm(access, 'files'),
      });
      return;
    }

    if (canUpload && text === '/batch') {
      await this._startBatchSession({ bot, platformSettings, client, chatId, userId, lang });
      return;
    }

    if (canUpload && text === '/done' && userRow.pendingPayload?.startsWith('batch:')) {
      const batchId = Number(userRow.pendingPayload.slice(6));
      await this._finishBatchSession({
        bot,
        client,
        chatId,
        batchId,
        lang,
        showManageButton: hasBotPerm(access, 'files'),
      });
      return;
    }

    if (canUpload && text === '/cancel' && userRow.pendingPayload?.startsWith('batch:')) {
      const batchId = Number(userRow.pendingPayload.slice(6));
      await this._cancelBatchSession({ bot, client, chatId, batchId, lang });
      return;
    }

    if (hasBotPerm(access, 'files') && text === '/myfiles') {
      await this._sendRecentUploaderFiles({ bot, client, chatId, userId, lang });
      return;
    }

    // 2.5 Pending file/batch password entry (`pwd:<secret>`)
    if (text && userRow.pendingPayload?.startsWith('pwd:')) {
      if (text === '/cancel') {
        await db
          .update(botChats)
          .set({ pendingPayload: null, updatedAt: new Date() })
          .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
          .run();
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:nav.cancel', {}, lang)).build(),
        });
        return;
      }

      const secret = userRow.pendingPayload.slice(4);
      const isBatch = secret.startsWith('b-');
      const item = isBatch
        ? await db
            .select()
            .from(botBatches)
            .where(and(eq(botBatches.botId, bot.botId), eq(botBatches.secret, secret)))
            .get()
        : await db
            .select()
            .from(botFiles)
            .where(and(eq(botFiles.botId, bot.botId), eq(botFiles.secret, secret)))
            .get();

      if (!item || !item.isActive) {
        await db
          .update(botChats)
          .set({ pendingPayload: null, updatedAt: new Date() })
          .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
          .run();
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:file_not_found', {}, lang)).build(),
        });
        return;
      }

      const pwdFailKey = `pwd_fail:${bot.botId}:${userId}:${secret}`;
      const prevFails = Number((await kv.get(pwdFailKey).catch(() => 0)) || 0);
      if (prevFails >= 5) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('core:errors.rate_limited', {}, lang)).build(),
        });
        return;
      }

      if (item.password && text !== item.password) {
        await kv.set(pwdFailKey, prevFails + 1, { ttl: 900 }).catch(() => {});
        const cancelKb = inlineKeyboard()
          .button(i18n.t('core:nav.cancel', {}, lang), 'pwd:cancel', { style: 'danger' })
          .row();
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:password_wrong', {}, lang)).build(),
          reply_markup: cancelKb.buildMarkup(),
        });
        return;
      }

      await kv.delete(pwdFailKey).catch(() => {});

      // Password matched! Clear pending state, delete user's password message for privacy
      await db
        .update(botChats)
        .set({ pendingPayload: null, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
        .run();
      try {
        await client.deleteMessage({ chat_id: chatId, message_id: message.message_id });
      } catch {}

      // Re-verify Force-Join (in case user left channels while at password prompt)
      const fjCheck = await forceJoinService.checkAll({
        bot,
        botSettings,
        platformSettings,
        client,
        userId,
        role: 'uploader',
        isConfirmClick: false,
      });
      if (!fjCheck.passed) {
        await db
          .update(botChats)
          .set({ pendingPayload: secret, updatedAt: new Date() })
          .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
          .run();
        const prompt = forceJoinService.buildPromptPayload({
          type: fjCheck.type,
          channels: fjCheck.channels,
          secret,
          userName: userRow.name,
          bot,
          botSettings,
          platformSettings,
          lang,
        });
        await client.sendMessage({ chat_id: chatId, ...prompt });
        return;
      }

      // Enforce Pay-to-Unlock Stars paywall even after password unlock
      const nowSec = Math.floor(Date.now() / 1000);
      const itemExpired = item.expiresAt && item.expiresAt > 0 && nowSec > item.expiresAt;
      const itemLimitHit = item.maxDownloads && item.maxDownloads > 0 && (item.downloadCount || 0) >= item.maxDownloads;
      if (Number(item.starPrice || 0) > 0 && !itemExpired && !itemLimitHit && !access?.isActive) {
        const targetType = isBatch ? 'batch' : 'file';
        const paid = await db
          .select({ id: botFilePurchases.id })
          .from(botFilePurchases)
          .where(
            and(
              eq(botFilePurchases.botId, bot.botId),
              eq(botFilePurchases.targetType, targetType),
              eq(botFilePurchases.targetId, item.id),
              eq(botFilePurchases.buyerUserId, Number(userId)),
            ),
          )
          .get();
        if (!paid) {
          const paidAllowed = await isPaidStarsFilesAllowed(bot.ownerUserId, platformSettings);
          if (!paidAllowed.allowed) {
            await client.sendMessage({
              chat_id: chatId,
              ...richMessage().quote(i18n.t('uploader:paid.owner_vip_expired', {}, lang)).build(),
            });
            return;
          }
          await this._sendUnlockInvoice({
            client,
            chatId,
            targetType,
            targetId: item.id,
            price: Number(item.starPrice),
            title: isBatch ? (item.folder || `#${item.id}`) : (item.fileName || `#${item.id}`),
            lang,
          });
          return;
        }
      }

      if (isBatch) {
        await fileDeliveryService.deliverBatch({ bot, botSettings, client, chatId, secret, lang });
      } else {
        await fileDeliveryService.deliver({ bot, botSettings, client, chatId, secret, lang });
      }
      return;
    }

    // 3. Uniform fallback reply for regular users
    const fallbackText = formatUploaderMessage(
      canUpload ? 'admin_help' : 'default_user',
      { user_name: userRow.name, bot_username: bot.username },
      botSettings,
      lang,
    );
    await client.sendMessage({
      chat_id: chatId,
      ...richMessage().raw(fallbackText).build(),
    });
  }

  async _handleCallback(bot, botSettings, platformSettings, client, callbackQuery) {
    const data = callbackQuery.data || '';
    const chat = callbackQuery.message?.chat || { id: callbackQuery.from.id, type: 'private' };
    if (chat.type !== 'private') return;

    const userRow = await this._upsertBotChat(bot, chat, callbackQuery.from, botSettings);
    const lang = userRow.lang;

    if (userRow.isBanned && Number(callbackQuery.from.id) !== Number(bot.ownerUserId)) {
      const rl = await rateLimiter.check(`bot:ban:${bot.botId}`, callbackQuery.from.id, 2);
      if (rl.allowed) {
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('uploader:banned', {}, lang),
          show_alert: true,
        });
      }
      return;
    }

    if (platformSettings?.maintenanceMode && !(await adminManager.isAdmin(callbackQuery.from.id))) {
      const rl = await rateLimiter.check(`bot:maint:${bot.botId}`, callbackQuery.from.id, 2);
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

    const callerAccess = await resolveBotAdminAccess(bot, callbackQuery.from.id);
    const cbBaseLimit = platformSettings?.rateLimitPerMinute ?? 25;
    const cbLimit = callerAccess.isActive ? Math.max(120, cbBaseLimit * 4) : cbBaseLimit;
    const rl = await rateLimiter.check(`bot:${bot.botId}`, callbackQuery.from.id, cbLimit);
    if (!rl.allowed) {
      await client.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.rate_limited', {}, lang),
        show_alert: true,
      });
      return;
    }

    if (data === 'pwd:cancel') {
      await db
        .update(botChats)
        .set({ pendingPayload: null, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chat.id)))
        .run();
      if (callbackQuery.message?.message_id) {
        try {
          await client.deleteMessage({ chat_id: chat.id, message_id: callbackQuery.message.message_id });
        } catch {}
      }
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:nav.cancel', {}, lang) });
      return;
    }

    if (data.startsWith('adm:')) {
      await inBotAdminPanel.handleCallback({ bot, client, callbackQuery, access: callerAccess, lang });
      return;
    }

    if (data === 'batch:start') {
      if (hasBotPerm(callerAccess, 'upload')) {
        await this._startBatchSession({
          bot,
          platformSettings,
          client,
          chatId: chat.id,
          userId: callbackQuery.from.id,
          lang,
        });
      }
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data.startsWith('batch:finish:')) {
      const batchId = Number(data.split(':')[2]);
      const callerId = Number(callbackQuery.from.id);
      if (!hasBotPerm(callerAccess, 'upload')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, show_alert: true, text: i18n.t('core:errors.unauthorized', {}, lang) });
        return;
      }
      const batch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.id, batchId), eq(botBatches.botId, bot.botId)))
        .get();
      if (!batch || batch.isActive || (!callerAccess.isOwner && Number(batch.uploaderUserId) !== callerId)) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, show_alert: true, text: i18n.t('core:errors.unauthorized', {}, lang) });
        return;
      }
      await this._finishBatchSession({
        bot,
        client,
        chatId: chat.id,
        batchId,
        lang,
        showManageButton: hasBotPerm(callerAccess, 'files'),
      });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data.startsWith('batch:cancel:')) {
      const batchId = Number(data.split(':')[2]);
      const callerId = Number(callbackQuery.from.id);
      if (!hasBotPerm(callerAccess, 'upload')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, show_alert: true, text: i18n.t('core:errors.unauthorized', {}, lang) });
        return;
      }
      const batch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.id, batchId), eq(botBatches.botId, bot.botId)))
        .get();
      if (!batch || batch.isActive || (!callerAccess.isOwner && Number(batch.uploaderUserId) !== callerId)) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, show_alert: true, text: i18n.t('core:errors.unauthorized', {}, lang) });
        return;
      }
      await this._cancelBatchSession({ bot, client, chatId: chat.id, batchId, lang });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data === 'myfiles') {
      const access = await resolveBotAdminAccess(bot, callbackQuery.from.id);
      if (hasBotPerm(access, 'files')) {
        await this._sendRecentUploaderFiles({
          bot,
          client,
          chatId: chat.id,
          userId: callbackQuery.from.id,
          lang,
        });
      }
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return;
    }

    if (data === 'lang:toggle') {
      if (botSettings.languageMode !== 'both') {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return;
      }
      const nextLang = lang === 'fa' ? 'en' : 'fa';
      await db
        .update(botChats)
        .set({ languageCode: nextLang, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chat.id)))
        .run();

      // If the bot owner switches language inside their child bot, update that bot's default language independently
      if (Number(callbackQuery.from.id) === Number(bot.ownerUserId)) {
        const nextSettings = {
          ...(bot.settings && typeof bot.settings === 'object' ? bot.settings : {}),
          language: nextLang,
        };
        await db
          .update(managedBots)
          .set({ settings: nextSettings, updatedAt: new Date() })
          .where(eq(managedBots.botId, bot.botId))
          .run();
      }

      const access = await resolveBotAdminAccess(bot, callbackQuery.from.id);
      if (access.isActive) {
        await inBotAdminPanel.renderHome({
          bot,
          botSettings,
          client,
          chatId: chat.id,
          access,
          lang: nextLang,
          messageId: callbackQuery.message?.message_id || null,
        });
      } else {
        const replyText = formatUploaderMessage(
          'welcome',
          { user_name: userRow.name, bot_username: bot.username },
          { ...botSettings, language: nextLang },
          nextLang,
        );
        const kb = inlineKeyboard()
          .button(i18n.t('core:lang.switch_btn', {}, nextLang), 'lang:toggle')
          .row();

        if (callbackQuery.message?.message_id) {
          try {
            await client.editMessageText({
              chat_id: chat.id,
              message_id: callbackQuery.message.message_id,
              ...richMessage().raw(replyText).build(),
              reply_markup: kb.buildMarkup(),
            });
          } catch {}
        }
      }

      await client.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:lang.switched', {}, nextLang),
      });
      return;
    }

    if (data.startsWith('verify:')) {
      const secret = data.slice(7);
      const passed = await this._deliverWithForceJoin({
        bot,
        botSettings,
        platformSettings,
        client,
        chatId: chat.id,
        userId: callbackQuery.from.id,
        userName: userRow.name,
        secret,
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
  }

  async _deliverWithForceJoin({
    bot,
    botSettings,
    platformSettings,
    client,
    chatId,
    userId,
    userName,
    secret,
    lang,
    isConfirmClick,
    promptMessageId = null,
  }) {
    const check = await forceJoinService.checkAll({
      bot,
      botSettings,
      platformSettings,
      client,
      userId,
      role: 'uploader',
      isConfirmClick,
    });

    if (!check.passed) {
      await db
        .update(botChats)
        .set({ pendingPayload: secret, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
        .run();

      const prompt = forceJoinService.buildPromptPayload({
        type: check.type,
        channels: check.channels,
        secret,
        userName,
        bot,
        botSettings,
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

    const nowSec = Math.floor(Date.now() / 1000);

    // Batch link (`b-<secret>`) vs Single file (`f-<secret>`)
    if (secret.startsWith('b-')) {
      const batch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.botId, bot.botId), eq(botBatches.secret, secret)))
        .get();

      const batchExpired = batch?.expiresAt && batch.expiresAt > 0 && nowSec > batch.expiresAt;
      const batchLimitHit = batch?.maxDownloads && batch.maxDownloads > 0 && (batch.downloadCount || 0) >= batch.maxDownloads;

      if (batch && batch.isActive && batch.password && !batchExpired && !batchLimitHit) {
        await db
          .update(botChats)
          .set({ pendingPayload: `pwd:${secret}`, updatedAt: new Date() })
          .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
          .run();

        const cancelKb = inlineKeyboard()
          .button(i18n.t('core:nav.cancel', {}, lang), 'pwd:cancel', { style: 'danger' })
          .row();
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:password_prompt', {}, lang), { raw: true }).build(),
          reply_markup: cancelKb.buildMarkup(),
        });
        return true;
      }

      // Pay-to-Unlock with Telegram Stars (non-admins)
      if (batch && batch.isActive && Number(batch.starPrice || 0) > 0 && !batchExpired && !batchLimitHit) {
        const access = await resolveBotAdminAccess(bot, userId);
        if (!access?.isActive) {
          const paid = await db
            .select({ id: botFilePurchases.id })
            .from(botFilePurchases)
            .where(
              and(
                eq(botFilePurchases.botId, bot.botId),
                eq(botFilePurchases.targetType, 'batch'),
                eq(botFilePurchases.targetId, batch.id),
                eq(botFilePurchases.buyerUserId, Number(userId)),
              ),
            )
            .get();
          if (!paid) {
            const paidAllowed = await isPaidStarsFilesAllowed(bot.ownerUserId, platformSettings);
            if (!paidAllowed.allowed) {
              await client.sendMessage({
                chat_id: chatId,
                ...richMessage().quote(i18n.t('uploader:paid.owner_vip_expired', {}, lang)).build(),
              });
              return true;
            }
            await this._sendUnlockInvoice({
              client,
              chatId,
              targetType: 'batch',
              targetId: batch.id,
              price: Number(batch.starPrice),
              title: batch.folder || `#${batch.id}`,
              lang,
            });
            return true;
          }
        }
      }

      await db
        .update(botChats)
        .set({ pendingPayload: null, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
        .run();
      await fileDeliveryService.deliverBatch({ bot, botSettings, client, chatId, secret, lang });
      return true;
    }

    // Check if the file is password-protected before delivering (after expiry/limit checks)
    const file = await db
      .select()
      .from(botFiles)
      .where(and(eq(botFiles.botId, bot.botId), eq(botFiles.secret, secret)))
      .get();

    const fileExpired = file?.expiresAt && file.expiresAt > 0 && nowSec > file.expiresAt;
    const fileLimitHit = file?.maxDownloads && file.maxDownloads > 0 && (file.downloadCount || 0) >= file.maxDownloads;

    if (file && file.isActive && file.password && !fileExpired && !fileLimitHit) {
      await db
        .update(botChats)
        .set({ pendingPayload: `pwd:${secret}`, updatedAt: new Date() })
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
        .run();

      const cancelKb = inlineKeyboard()
        .button(i18n.t('core:nav.cancel', {}, lang), 'pwd:cancel', { style: 'danger' })
        .row();
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:password_prompt', {}, lang), { raw: true }).build(),
        reply_markup: cancelKb.buildMarkup(),
      });
      return true;
    }

    // Pay-to-Unlock with Telegram Stars (non-admins)
    if (file && file.isActive && Number(file.starPrice || 0) > 0 && !fileExpired && !fileLimitHit) {
      const access = await resolveBotAdminAccess(bot, userId);
      if (!access?.isActive) {
        const paid = await db
          .select({ id: botFilePurchases.id })
          .from(botFilePurchases)
          .where(
            and(
              eq(botFilePurchases.botId, bot.botId),
              eq(botFilePurchases.targetType, 'file'),
              eq(botFilePurchases.targetId, file.id),
              eq(botFilePurchases.buyerUserId, Number(userId)),
            ),
          )
          .get();
        if (!paid) {
          const paidAllowed = await isPaidStarsFilesAllowed(bot.ownerUserId, platformSettings);
          if (!paidAllowed.allowed) {
            await client.sendMessage({
              chat_id: chatId,
              ...richMessage().quote(i18n.t('uploader:paid.owner_vip_expired', {}, lang)).build(),
            });
            return true;
          }
          await this._sendUnlockInvoice({
            client,
            chatId,
            targetType: 'file',
            targetId: file.id,
            price: Number(file.starPrice),
            title: file.fileName || `#${file.id}`,
            lang,
          });
          return true;
        }
      }
    }

    // Clear pending payload & deliver
    await db
      .update(botChats)
      .set({ pendingPayload: null, updatedAt: new Date() })
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
      .run();

    await fileDeliveryService.deliver({ bot, botSettings, client, chatId, secret, lang });
    return true;
  }

  async _startBatchSession({ bot, platformSettings = null, client, chatId, userId, lang }) {
    const secret = generateBatchSecret(12);
    const inserted = await db
      .insert(botBatches)
      .values({
        botId: bot.botId,
        ownerUserId: bot.ownerUserId,
        uploaderUserId: Number(userId),
        secret,
        fileIds: [],
        isActive: false,
      })
      .returning({ id: botBatches.id });

    const batchId = inserted?.[0]?.id;
    if (!batchId) return;

    await db
      .update(botChats)
      .set({ pendingPayload: `batch:${batchId}`, updatedAt: new Date() })
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
      .run();

    const maxBatchFiles = getMaxBatchFiles(platformSettings);
    const maxLabel = maxBatchFiles > 0 ? String(maxBatchFiles) : '∞';

    const kb = inlineKeyboard()
      .button(i18n.t('core:nav.cancel', {}, lang), `batch:cancel:${batchId}`, { style: 'danger' })
      .row();

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .header('📦', i18n.t('uploader:batch_started_title', {}, lang))
        .quote(i18n.t('uploader:batch_started_desc', { max: maxLabel }, lang))
        .build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _cancelBatchSession({ bot, client, chatId, batchId, lang }) {
    await db
      .update(botChats)
      .set({ pendingPayload: null, updatedAt: new Date() })
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
      .run();
    if (batchId) {
      await deleteBatchCascade(bot.botId, Number(batchId));
    }
    await client.sendMessage({
      chat_id: chatId,
      ...richMessage().quote(i18n.t('uploader:batch_cancelled', {}, lang)).build(),
    });
  }

  async _finishBatchSession({ bot, client, chatId, batchId, lang, showManageButton = false }) {
    await db
      .update(botChats)
      .set({ pendingPayload: null, updatedAt: new Date() })
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, chatId)))
      .run();

    const batch = await db
      .select()
      .from(botBatches)
      .where(and(eq(botBatches.id, Number(batchId)), eq(botBatches.botId, bot.botId)))
      .get();

    const count = Array.isArray(batch?.fileIds) ? batch.fileIds.length : 0;
    if (!batch || count === 0) {
      if (batch) {
        await db.delete(botBatches).where(and(eq(botBatches.id, batch.id), eq(botBatches.botId, bot.botId))).run();
      }
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:batch_empty', {}, lang)).build(),
      });
      return;
    }

    await db.update(botBatches).set({ isActive: true }).where(eq(botBatches.id, batch.id)).run();
    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${batch.secret}`;

    const kb = inlineKeyboard()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row();
    if (showManageButton) {
      kb.button(i18n.t('uploader:panel.btn_manage_item', {}, lang), `adm:pack:open:${batch.id}`)
        .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
        .row();
    }

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .header('📦', i18n.t('uploader:batch_ready_title', {}, lang))
        .quote(i18n.t('uploader:batch_ready_desc', { count, link }, lang), { raw: true })
        .build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _sendRecentUploaderFiles({ bot, client, chatId, userId, lang }) {
    const files = await db
      .select()
      .from(botFiles)
      .where(and(eq(botFiles.botId, bot.botId), eq(botFiles.uploaderUserId, Number(userId))))
      .orderBy(desc(botFiles.id))
      .limit(5)
      .all();

    if (files.length === 0) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:my_files_empty', {}, lang)).build(),
      });
      return;
    }

    const publicUsername = await resolvePublicBotUsername(bot);
    const kb = inlineKeyboard();
    const rows = [];
    for (const f of files) {
      const link = `https://t.me/${publicUsername}?start=${f.secret}`;
      rows.push({
        icon: '📄',
        label: (f.fileName || f.secret).slice(0, 28),
        value: `${f.downloadCount || 0} ⬇`,
      });
      kb.copy(`📋 ${(f.fileName || f.secret).slice(0, 24)}`, link, { style: 'primary' }).row();
    }

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .header('📁', i18n.t('uploader:my_files_title', {}, lang))
        .card(rows)
        .build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _handleMyChatMember(bot, payload) {
    const chat = payload?.chat;
    if (!chat?.id) return;
    const status = payload?.new_chat_member?.status;
    let botStatus = 'active';
    if (status === 'kicked') botStatus = 'blocked';
    else if (status === 'left') botStatus = 'left';

    const existing = await db
      .select()
      .from(botChats)
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, Number(chat.id))))
      .get();

    if (existing) {
      await db
        .update(botChats)
        .set({ status: botStatus, updatedAt: new Date() })
        .where(eq(botChats.id, existing.id))
        .run();
    } else {
      try {
        await db
          .insert(botChats)
          .values({
            botId: bot.botId,
            chatId: Number(chat.id),
            type: chat.type || 'private',
            name: chat.title || chat.first_name || String(chat.id),
            username: chat.username || null,
            status: botStatus,
            updatedAt: new Date(),
          })
          .run();
      } catch {}
    }
  }

  async _handleChatMember(bot, botSettings, platformSettings, client, payload) {
    const chatId = Number(payload?.chat?.id);
    const user = payload?.new_chat_member?.user;
    const status = payload?.new_chat_member?.status;
    if (!chatId || !user?.id || !status) return;

    const ch = await db
      .select()
      .from(botForceJoinChannels)
      .where(and(eq(botForceJoinChannels.botId, bot.botId), eq(botForceJoinChannels.chatId, chatId)))
      .get();
    if (!ch) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const existingMember = await db
      .select()
      .from(botForceJoinMembers)
      .where(and(eq(botForceJoinMembers.channelId, ch.id), eq(botForceJoinMembers.userId, Number(user.id))))
      .get();

    const isNowMember = status === 'member' || status === 'administrator' || status === 'creator';
    const shouldCountQuota = isNowMember && ch.mode === 'quota' && !existingMember?.counted;
    let didMarkCounted = false;

    if (existingMember) {
      await db
        .update(botForceJoinMembers)
        .set({
          status,
          counted: existingMember.counted || shouldCountQuota,
          checkedAt: nowSec,
        })
        .where(eq(botForceJoinMembers.id, existingMember.id))
        .run();
      didMarkCounted = shouldCountQuota;
    } else {
      try {
        const ins = await db
          .insert(botForceJoinMembers)
          .values({
            channelId: ch.id,
            botId: bot.botId,
            userId: Number(user.id),
            status,
            counted: shouldCountQuota,
            checkedAt: nowSec,
          })
          .onConflictDoNothing()
          .run();
        if (shouldCountQuota && (!ins || ins.rowsAffected === undefined || ins.rowsAffected > 0)) {
          didMarkCounted = true;
        }
      } catch {}
    }

    if (didMarkCounted) {
      await db
        .update(botForceJoinChannels)
        .set({
          currentJoins: sql`${botForceJoinChannels.currentJoins} + 1`,
          isActive: ch.targetJoins > 0
            ? sql`CASE WHEN ${botForceJoinChannels.currentJoins} + 1 >= ${ch.targetJoins} THEN 0 ELSE ${botForceJoinChannels.isActive} END`
            : ch.isActive,
        })
        .where(eq(botForceJoinChannels.id, ch.id))
        .run();
    }

    // Auto-deliver pending file/batch if user just joined!
    if (isNowMember) {
      const userRow = await db
        .select()
        .from(botChats)
        .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, Number(user.id))))
        .get();
      const pending = userRow?.pendingPayload || '';
      if ((pending.startsWith('f-') || pending.startsWith('b-')) && !userRow.isBanned) {
        await this._deliverWithForceJoin({
          bot,
          botSettings,
          platformSettings,
          client,
          chatId: Number(user.id),
          userId: Number(user.id),
          userName: userRow.name || user.first_name || 'User',
          secret: pending,
          lang: resolveManagedBotLang({ bot, botSettings, userRow, telegramUser: user }),
          isConfirmClick: false,
        });
      }
    }
  }
}

export const managedUpdateRouter = new ManagedUpdateRouter();
