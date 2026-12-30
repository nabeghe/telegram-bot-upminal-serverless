import { db, api } from 'sdk';
import { eq, and } from 'sdk/db';
import { managedBots, botChats } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

export class BotUsersActivity extends Activity {
  constructor() {
    super('bot_users', { showDefaultNav: true });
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
      return {
        ...richMessage()
          .header('🔍', i18n.t('manager:bot_users.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:bot_users.ask_user_id', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'busers:cancel', { style: 'danger' }).row().buildRows(),
      };
    }

    const [total, active, blocked, banned] = await Promise.all([
      db.$count(botChats, eq(botChats.botId, bot.botId)),
      db.$count(botChats, and(eq(botChats.botId, bot.botId), eq(botChats.status, 'active'))),
      db.$count(botChats, and(eq(botChats.botId, bot.botId), eq(botChats.status, 'blocked'))),
      db.$count(botChats, and(eq(botChats.botId, bot.botId), eq(botChats.isBanned, true))),
    ]);

    const msg = richMessage()
      .header('👥', i18n.t('manager:bot_users.title', { username: bot.username }, lang))
      .card([
        { icon: '📊', label: i18n.t('manager:bot_users.label_total', {}, lang), value: total },
        { icon: '🟢', label: i18n.t('manager:bot_users.label_active', {}, lang), value: active },
        { icon: '⛔', label: i18n.t('manager:bot_users.label_blocked', {}, lang), value: blocked },
        { icon: '🚫', label: i18n.t('manager:bot_users.label_banned', {}, lang), value: banned },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(i18n.t('manager:bot_users.btn_search', {}, lang), 'busers:ban_toggle', { style: 'primary' })
      .row();

    return { ...msg, keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    if (callbackQuery.data === 'busers:cancel') {
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (callbackQuery.data === 'busers:ban_toggle') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_user_id' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    if (this.state.step !== 'ask_user_id') return false;
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const raw = (message.text || '').trim();
    const uid = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(uid) || uid <= 0 || uid === Number(bot.ownerUserId)) {
      await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
      return true;
    }

    const row = await db
      .select()
      .from(botChats)
      .where(and(eq(botChats.botId, bot.botId), eq(botChats.chatId, Math.floor(uid))))
      .get();

    const nextBanned = row ? !row.isBanned : true;
    if (row) {
      await db
        .update(botChats)
        .set({ isBanned: nextBanned, updatedAt: new Date() })
        .where(eq(botChats.id, row.id))
        .run();
    } else {
      await db
        .insert(botChats)
        .values({
          botId: bot.botId,
          chatId: Math.floor(uid),
          type: 'private',
          status: 'active',
          isBanned: nextBanned,
          updatedAt: new Date(),
        })
        .run();
    }

    const statusLabel = i18n.t(`core:status.${nextBanned ? 'banned' : 'active'}`, {}, lang);
    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage().text(i18n.t('manager:bot_users.ban_toggled', { user_id: Math.floor(uid), status: statusLabel }, lang)).build(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
    return true;
  }
}
