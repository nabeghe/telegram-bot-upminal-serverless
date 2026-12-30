import { db, api } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { managedBots, botForceJoinChannels } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { deleteForceJoinChannelCascade } from '../services/ManagedBotService.js';

export class BotForceJoinActivity extends Activity {
  constructor() {
    super('bot_force_join', { showDefaultNav: true });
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

    if (this.state.step === 'ask_chat') {
      const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' }).row();
      return {
        ...richMessage()
          .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_chat', { username: bot.username }, lang), { raw: true })
          .build(),
        keyboard: kb.buildRows(),
      };
    }
    if (this.state.step === 'ask_title') {
      const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' }).row();
      return {
        ...richMessage()
          .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_title', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }
    if (this.state.step === 'ask_link') {
      const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' }).row();
      return {
        ...richMessage()
          .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_link', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }
    if (this.state.step === 'ask_apply_on') {
      const kb = inlineKeyboard()
        .button(i18n.t('manager:force_join.btn_apply_uploader', {}, lang), 'fj:apply:uploader', { style: 'primary' })
        .row()
        .button(i18n.t('manager:force_join.btn_apply_relay', {}, lang), 'fj:apply:relay')
        .row()
        .button(i18n.t('manager:force_join.btn_apply_both', {}, lang), 'fj:apply:both', { style: 'success' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' })
        .row();
      return {
        ...richMessage()
          .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_apply_on', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }
    if (this.state.step === 'ask_mode') {
      const kb = inlineKeyboard()
        .button(i18n.t('manager:force_join.btn_mode_permanent', {}, lang), 'fj:mode:permanent', { style: 'primary' })
        .button(i18n.t('manager:force_join.btn_mode_quota', {}, lang), 'fj:mode:quota')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' })
        .row();
      return {
        ...richMessage()
          .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_mode', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }
    if (this.state.step === 'ask_quota') {
      const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel', { style: 'danger' }).row();
      return {
        ...richMessage()
          .header('🎯', i18n.t('manager:force_join.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:force_join.ask_quota', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }

    if (this.state.confirmDeleteId) {
      const ch = await db
        .select()
        .from(botForceJoinChannels)
        .where(and(eq(botForceJoinChannels.id, Number(this.state.confirmDeleteId)), eq(botForceJoinChannels.botId, bot.botId)))
        .get();
      if (ch) {
        const confirmMsg = richMessage()
          .header('🗑', ch.title || String(ch.chatId))
          .quote(i18n.t('manager:force_join.confirm_remove', { title: ch.title || String(ch.chatId) }, lang))
          .build();
        const confirmKb = inlineKeyboard()
          .button(i18n.t('manager:force_join.btn_confirm_remove', {}, lang), `fj:delok:${ch.id}`, { style: 'danger' })
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), 'fj:delno')
          .row();
        return { ...confirmMsg, keyboard: confirmKb.buildRows() };
      }
      this.state.confirmDeleteId = null;
    }

    const channels = await db
      .select()
      .from(botForceJoinChannels)
      .where(eq(botForceJoinChannels.botId, bot.botId))
      .orderBy(asc(botForceJoinChannels.sortOrder), asc(botForceJoinChannels.id))
      .all();

    const msgBuilder = richMessage()
      .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
      .text(i18n.t('manager:force_join.desc', {}, lang));

    const kb = inlineKeyboard();
    if (channels.length === 0) {
      msgBuilder.quote(i18n.t('manager:force_join.empty', {}, lang));
    } else {
      for (const ch of channels) {
        const badge = ch.isActive ? '🟢' : '⚪️';
        const scopeTag = ch.applyOn === 'both' ? '🔁' : ch.applyOn === 'relay' ? '🔀' : '📦';
        const quotaInfo = ch.mode === 'quota' ? ` (${ch.currentJoins}/${ch.targetJoins})` : '';
        kb.button(`${badge}${scopeTag} ${ch.title}${quotaInfo}`, `fj:toggle:${ch.id}`)
          .button('🗑', `fj:del:${ch.id}`, { style: 'danger' })
          .row();
      }
    }

    kb.button(i18n.t('manager:force_join.btn_add', {}, lang), 'fj:add', { style: 'primary' }).row();
    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async _saveDraftChannel(ctx, bot, mode, targetJoins = 0) {
    const lang = ctx.lang || 'fa';
    const d = this.state.draft || {};
    const parsedChatId = Number(d.chatId);
    if (!Number.isSafeInteger(parsedChatId) || parsedChatId === 0) {
      await ctx.navigation.updateState(ctx.chatId, { step: null, draft: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return;
    }
    const applyOn = ['uploader', 'relay', 'both'].includes(d.applyOn) ? d.applyOn : 'uploader';
    const existing = await db
      .select()
      .from(botForceJoinChannels)
      .where(and(eq(botForceJoinChannels.botId, bot.botId), eq(botForceJoinChannels.chatId, parsedChatId)))
      .get();

    if (existing) {
      await db
        .update(botForceJoinChannels)
        .set({
          title: d.title || 'Channel',
          inviteLink: d.inviteLink || 'https://t.me/',
          mode,
          applyOn,
          targetJoins: Number(targetJoins || 0),
          isActive: true,
        })
        .where(eq(botForceJoinChannels.id, existing.id))
        .run();
    } else {
      const settings = await platformSettingsService.getAll();
      const maxFj = Number(settings.maxForceJoinPerBot || 5);
      const currentCount = await db.$count(botForceJoinChannels, eq(botForceJoinChannels.botId, bot.botId));
      if (currentCount >= maxFj) {
        await api.sendMessage({
          chat_id: ctx.chatId,
          ...richMessage().quote(i18n.t('manager:force_join.limit_reached', { max: maxFj }, lang)).build(),
        });
        await ctx.navigation.updateState(ctx.chatId, { step: null, draft: null });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
        return;
      }
      await db
        .insert(botForceJoinChannels)
        .values({
          botId: bot.botId,
          chatId: parsedChatId,
          title: d.title || 'Channel',
          inviteLink: d.inviteLink || 'https://t.me/',
          mode,
          applyOn,
          targetJoins: Number(targetJoins || 0),
          currentJoins: 0,
          isActive: true,
          sortOrder: 0,
        })
        .run();
    }

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage().text(i18n.t('manager:force_join.added_ok', { title: d.title }, lang)).build(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null, draft: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data === 'fj:cancel') {
      await ctx.navigation.updateState(ctx.chatId, { step: null, draft: null, confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'fj:add') {
      const settings = await platformSettingsService.getAll();
      const maxFj = Number(settings.maxForceJoinPerBot || 5);
      const currentCount = await db.$count(botForceJoinChannels, eq(botForceJoinChannels.botId, bot.botId));
      if (currentCount >= maxFj) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:force_join.limit_reached', { max: maxFj }, lang),
          show_alert: true,
        });
        return true;
      }
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_chat', draft: {}, confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:apply:')) {
      const applyOn = data.split(':')[2];
      const draft = { ...(this.state.draft || {}), applyOn };
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_mode', draft });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'fj:mode:permanent') {
      await this._saveDraftChannel(ctx, bot, 'permanent', 0);
      return true;
    }
    if (data === 'fj:mode:quota') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_quota' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:toggle:')) {
      const id = Number(data.split(':')[2]);
      const row = await db
        .select()
        .from(botForceJoinChannels)
        .where(and(eq(botForceJoinChannels.id, id), eq(botForceJoinChannels.botId, bot.botId)))
        .get();
      if (row) {
        await db.update(botForceJoinChannels).set({ isActive: !row.isActive }).where(eq(botForceJoinChannels.id, id)).run();
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:del:')) {
      const id = Number(data.split(':')[2]);
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: id });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'fj:delno') {
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:delok:')) {
      const id = Number(data.split(':')[2]);
      await deleteForceJoinChannelCascade(bot.botId, id);
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    if (!this.state.step) return false;
    const text = (message.text || '').trim();
    const forwardedChatId =
      message.forward_origin?.chat?.id ||
      message.forward_origin?.sender_chat?.id ||
      message.forward_from_chat?.id ||
      null;
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const draft = { ...(this.state.draft || {}) };

    if (this.state.step === 'ask_chat') {
      const chatInput = forwardedChatId ?? text;
      if (!chatInput) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      try {
        const client = new BotApiClient(bot.token);
        const info = await client.getChat({ chat_id: chatInput });
        if (!['channel', 'group', 'supergroup'].includes(info?.type)) {
          throw new Error('Target must be a channel or group');
        }
        const member = await client.getChatMember({ chat_id: Number(info.id), user_id: Number(bot.botId) });
        if (!['administrator', 'creator'].includes(member?.status)) {
          throw new Error('Bot must be an administrator in this channel/group');
        }
        draft.chatId = Number(info.id);
        draft.suggestedTitle = info.title || info.username || String(info.id);
        await ctx.navigation.updateState(ctx.chatId, { step: 'ask_title', draft });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      } catch (err) {
        await api.sendMessage({
          chat_id: ctx.chatId,
          ...richMessage()
            .quote(i18n.t('manager:vaults.verify_failed', { username: bot.username, error: err?.description || err?.message || 'Error' }, lang))
            .build(),
        });
      }
      return true;
    }

    if (!text) {
      await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
      return true;
    }

    if (this.state.step === 'ask_title') {
      draft.title = text.slice(0, 64);
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_link', draft });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'ask_link') {
      let validUrl = false;
      try {
        const u = new URL(text);
        validUrl = (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname) && !/\s/.test(text);
      } catch {}
      if (!validUrl) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      draft.inviteLink = text;
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_apply_on', draft });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'ask_quota') {
      const target = Number(text);
      if (!Number.isFinite(target) || target < 1) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      await this._saveDraftChannel(ctx, bot, 'quota', Math.floor(target));
      return true;
    }

    return false;
  }
}
