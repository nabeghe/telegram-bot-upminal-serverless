import { db, api } from 'sdk';
import { eq, and } from 'sdk/db';
import { managedBots, botAdmins, botFiles, botChats, chats } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard, replyKeyboard, removeKeyboard } from '../core/ui/RichMessage.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';

export class BotAdminsActivity extends Activity {
  constructor() {
    super('bot_admins', { showDefaultNav: true });
  }

  async _loadBot(ctx) {
    return db
      .select()
      .from(managedBots)
      .where(and(eq(managedBots.botId, Number(this.state.botId)), eq(managedBots.ownerUserId, Number(ctx.userId))))
      .get();
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const bot = await this._loadBot(ctx);
    if (!bot) return { ...richMessage().text(i18n.t('core:errors.unknown_action', {}, lang)).build(), keyboard: [] };

    if (this.state.step === 'ask_user_id') {
      const msg = richMessage()
        .header('👮', i18n.t('manager:bot_admins.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:bot_admins.ask_user_id', {}, lang))
        .build();
      const kb = inlineKeyboard()
        .button(i18n.t('core:nav.cancel', {}, lang), 'badmin:cancel', { style: 'danger' })
        .row();
      return { ...msg, keyboard: kb.buildRows() };
    }

    const list = await db.select().from(botAdmins).where(eq(botAdmins.botId, bot.botId)).all();
    const msgBuilder = richMessage()
      .header('👮', i18n.t('manager:bot_admins.title', { username: bot.username }, lang))
      .text(i18n.t('manager:bot_admins.desc', { username: bot.username }, lang));

    const kb = inlineKeyboard();
    if (list.length === 0) {
      msgBuilder.quote(i18n.t('manager:bot_admins.empty', {}, lang));
    } else {
      for (const a of list) {
        const uploadedCount = await db.$count(
          botFiles,
          and(eq(botFiles.botId, bot.botId), eq(botFiles.uploaderUserId, Number(a.userId))),
        );
        const badge = a.canUpload ? '🟢' : '⚪️';
        const display = `${badge} ${a.label || a.userId} (${uploadedCount}📁)`;
        kb.button(display, `badmin:toggle:${a.id}`)
          .button('🗑', `badmin:del:${a.id}`, { style: 'danger' })
          .row();
      }
    }

    kb.button(i18n.t('manager:bot_admins.btn_add', {}, lang), 'badmin:add', { style: 'primary' }).row();
    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async _sendUserPickerKeyboard(ctx, bot) {
    const lang = ctx.lang || 'fa';
    const requestId = Math.floor(Date.now() % 2147483000) + 10;
    const rk = replyKeyboard({ resize: true, oneTime: true })
      .requestUsers(i18n.t('manager:bot_admins.btn_pick_user', {}, lang), {
        requestId,
        maxQuantity: 1,
        userIsBot: false,
        requestName: true,
        requestUsername: true,
        style: 'primary',
      })
      .row()
      .text(i18n.t('core:nav.cancel', {}, lang), { style: 'danger' })
      .buildMarkup();

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage()
        .header('👮', i18n.t('manager:bot_admins.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:bot_admins.ask_user_id', {}, lang))
        .build(),
      reply_markup: rk,
    });
  }

  async onCallback(callbackQuery, ctx) {
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data === 'badmin:add') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_user_id' });
      await this._sendUserPickerKeyboard(ctx, bot);
      return true;
    }
    if (data === 'badmin:cancel') {
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('badmin:toggle:')) {
      const id = Number(data.split(':')[2]);
      const row = await db
        .select()
        .from(botAdmins)
        .where(and(eq(botAdmins.id, id), eq(botAdmins.botId, bot.botId)))
        .get();
      if (row) {
        await db.update(botAdmins).set({ canUpload: !row.canUpload }).where(eq(botAdmins.id, id)).run();
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('badmin:del:')) {
      const id = Number(data.split(':')[2]);
      await db.delete(botAdmins).where(and(eq(botAdmins.id, id), eq(botAdmins.botId, bot.botId))).run();
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async _resolveTargetUser(message, bot) {
    // 1. Native Telegram User Picker (`users_shared`)
    const shared = message.users_shared?.users?.[0];
    if (shared?.user_id) {
      const name = [shared.first_name, shared.last_name].filter(Boolean).join(' ')
        || (shared.username ? `@${shared.username}` : `User ${shared.user_id}`);
      return { userId: Number(shared.user_id), label: name.slice(0, 64) };
    }

    // 2. Forwarded message from user
    const fwdUser = message.forward_origin?.sender_user || message.forward_from;
    if (fwdUser?.id) {
      const name = [fwdUser.first_name, fwdUser.last_name].filter(Boolean).join(' ')
        || (fwdUser.username ? `@${fwdUser.username}` : `User ${fwdUser.id}`);
      return { userId: Number(fwdUser.id), label: name.slice(0, 64) };
    }

    const text = (message.text || '').trim();
    if (!text) return null;

    // 3. Numeric User ID
    if (/^\d+$/.test(text)) {
      const uid = Number(text);
      if (uid > 0) return { userId: uid, label: `Uploader ${uid}` };
    }

    // 4. @username lookup in bot_chats or platform chats
    if (text.startsWith('@') && text.length > 2) {
      const uname = text.slice(1).toLowerCase();
      const bc = await db
        .select()
        .from(botChats)
        .where(eq(botChats.botId, bot.botId))
        .all();
      const matchBotChat = bc.find((c) => c.username && c.username.toLowerCase() === uname);
      if (matchBotChat) {
        return { userId: Number(matchBotChat.chatId), label: matchBotChat.name || `@${matchBotChat.username}` };
      }

      const allChats = await db.select().from(chats).where(eq(chats.type, 'private')).all();
      const matchGlobal = allChats.find((c) => c.username && c.username.toLowerCase() === uname);
      if (matchGlobal) {
        const label = [matchGlobal.firstName, matchGlobal.lastName].filter(Boolean).join(' ') || `@${matchGlobal.username}`;
        return { userId: Number(matchGlobal.chatId), label: label.slice(0, 64) };
      }
    }

    return null;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    if (this.state.step !== 'ask_user_id') return false;
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const text = (message.text || '').trim();
    if (text === i18n.t('core:nav.cancel', {}, lang)) {
      await api.sendMessage({
        chat_id: ctx.chatId,
        ...richMessage().text(i18n.t('core:nav.cancel', {}, lang)).build(),
        reply_markup: removeKeyboard(),
      });
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    const target = await this._resolveTargetUser(message, bot);
    if (!target || !target.userId) {
      await api.sendMessage({
        chat_id: ctx.chatId,
        ...richMessage().quote(i18n.t('manager:bot_admins.user_not_found', {}, lang)).build(),
      });
      return true;
    }

    // Safe select -> update / insert (no composite onConflictDoUpdate dialect issues)
    const existing = await db
      .select()
      .from(botAdmins)
      .where(and(eq(botAdmins.botId, bot.botId), eq(botAdmins.userId, target.userId)))
      .get();

    if (existing) {
      await db
        .update(botAdmins)
        .set({ label: target.label, canUpload: true })
        .where(eq(botAdmins.id, existing.id))
        .run();
    } else {
      await db
        .insert(botAdmins)
        .values({
          botId: bot.botId,
          userId: target.userId,
          label: target.label,
          canUpload: true,
          permissions: ['upload', 'files'],
        })
        .run();
    }

    // Best-effort Rich welcome notification to the newly added uploader via the Managed Bot
    try {
      const childClient = new BotApiClient(bot.token);
      await childClient.sendMessage({
        chat_id: target.userId,
        ...richMessage()
          .header('🎉', i18n.t('uploader:admin_added_title', {}, lang))
          .quote(i18n.t('uploader:admin_added_desc', { bot_username: bot.username }, lang))
          .build(),
      });
    } catch {
      // User may not have started the child bot yet — ignore silently
    }

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage()
        .text(i18n.t('manager:bot_admins.added_ok', { user_id: `${target.label} (${target.userId})` }, lang))
        .build(),
      reply_markup: removeKeyboard(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
    return true;
  }
}
