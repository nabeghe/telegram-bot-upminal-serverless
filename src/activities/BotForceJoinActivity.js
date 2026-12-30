import { db, api } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { managedBots, botForceJoinChannels } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { deleteForceJoinChannelCascade } from '../services/ManagedBotService.js';
import { computeReorderUpdates, nextSortOrder } from '../utils/sortOrder.js';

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

  async _loadChannels(botId) {
    return db
      .select()
      .from(botForceJoinChannels)
      .where(eq(botForceJoinChannels.botId, botId))
      .orderBy(asc(botForceJoinChannels.sortOrder), asc(botForceJoinChannels.id))
      .all();
  }

  async _reorderChannel(botId, channelId, direction) {
    const rows = await this._loadChannels(botId);
    const { moved, updates } = computeReorderUpdates(rows, channelId, direction);
    if (moved && updates.length > 0) {
      for (const u of updates) {
        await db
          .update(botForceJoinChannels)
          .set({ sortOrder: u.sortOrder })
          .where(and(eq(botForceJoinChannels.id, u.id), eq(botForceJoinChannels.botId, botId)))
          .run();
      }
    }
    return moved;
  }

  _scopeLabel(applyOn, lang) {
    if (applyOn === 'relay') return i18n.t('manager:force_join.btn_apply_relay', {}, lang);
    if (applyOn === 'both') return i18n.t('manager:force_join.btn_apply_both', {}, lang);
    return i18n.t('manager:force_join.btn_apply_uploader', {}, lang);
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const bot = await this._loadBot(ctx);
    if (!bot) return { ...richMessage().text(i18n.t('core:errors.unknown_action', {}, lang)).build(), keyboard: [] };

    // --- Add wizard steps ---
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

    // --- Edit channel steps ---
    if (this.state.editChannelId && this.state.step) {
      if (this.state.step === 'edit_title') {
        const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel_edit', { style: 'danger' }).row();
        return {
          ...richMessage()
            .header('✏️', i18n.t('manager:force_join.btn_edit_title', {}, lang))
            .quote(i18n.t('manager:force_join.ask_title', {}, lang))
            .build(),
          keyboard: kb.buildRows(),
        };
      }
      if (this.state.step === 'edit_link') {
        const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel_edit', { style: 'danger' }).row();
        return {
          ...richMessage()
            .header('🔗', i18n.t('manager:force_join.btn_edit_link', {}, lang))
            .quote(i18n.t('manager:force_join.ask_link', {}, lang))
            .build(),
          keyboard: kb.buildRows(),
        };
      }
      if (this.state.step === 'edit_apply_on') {
        const kb = inlineKeyboard()
          .button(i18n.t('manager:force_join.btn_apply_uploader', {}, lang), 'fj:setapply:uploader', { style: 'primary' })
          .row()
          .button(i18n.t('manager:force_join.btn_apply_relay', {}, lang), 'fj:setapply:relay')
          .row()
          .button(i18n.t('manager:force_join.btn_apply_both', {}, lang), 'fj:setapply:both', { style: 'success' })
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel_edit', { style: 'danger' })
          .row();
        return {
          ...richMessage()
            .header('📍', i18n.t('manager:force_join.btn_edit_apply', {}, lang))
            .quote(i18n.t('manager:force_join.ask_apply_on', {}, lang))
            .build(),
          keyboard: kb.buildRows(),
        };
      }
      if (this.state.step === 'edit_mode') {
        const kb = inlineKeyboard()
          .button(i18n.t('manager:force_join.btn_mode_permanent', {}, lang), 'fj:setmode:permanent', { style: 'primary' })
          .button(i18n.t('manager:force_join.btn_mode_quota', {}, lang), 'fj:setmode:quota')
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel_edit', { style: 'danger' })
          .row();
        return {
          ...richMessage()
            .header('🎯', i18n.t('manager:force_join.btn_edit_mode', {}, lang))
            .quote(i18n.t('manager:force_join.ask_mode', {}, lang))
            .build(),
          keyboard: kb.buildRows(),
        };
      }
      if (this.state.step === 'edit_quota') {
        const kb = inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'fj:cancel_edit', { style: 'danger' }).row();
        return {
          ...richMessage()
            .header('🎯', i18n.t('manager:force_join.btn_edit_mode', {}, lang))
            .quote(i18n.t('manager:force_join.ask_quota', {}, lang))
            .build(),
          keyboard: kb.buildRows(),
        };
      }
    }

    // --- Delete confirmation ---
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

    const channels = await this._loadChannels(bot.botId);

    // --- Single Channel Detail / Manage View ---
    if (this.state.selectedChannelId) {
      const idx = channels.findIndex((c) => c.id === Number(this.state.selectedChannelId));
      if (idx !== -1) {
        const ch = channels[idx];
        const modeVal =
          ch.mode === 'quota'
            ? i18n.t('manager:force_join.mode_quota_val', { current: ch.currentJoins || 0, target: ch.targetJoins || 0 }, lang)
            : i18n.t('manager:force_join.mode_permanent_val', {}, lang);

        const detailMsg = richMessage()
          .header('📢', ch.title || String(ch.chatId))
          .card([
            {
              icon: ch.isActive ? '🟢' : '⚪️',
              label: i18n.t('manager:force_join.label_status', {}, lang),
              value: i18n.t(`core:status.${ch.isActive ? 'enabled' : 'disabled'}`, {}, lang),
            },
            { icon: '🆔', label: i18n.t('manager:force_join.label_chat_id', {}, lang), value: String(ch.chatId) },
            { icon: '🔗', label: i18n.t('manager:force_join.label_link', {}, lang), value: ch.inviteLink || '-' },
            { icon: '📍', label: i18n.t('manager:force_join.label_apply_on', {}, lang), value: this._scopeLabel(ch.applyOn, lang) },
            { icon: '🎯', label: i18n.t('manager:force_join.label_mode', {}, lang), value: modeVal },
            { icon: '🔢', label: i18n.t('manager:force_join.label_order', {}, lang), value: `#${idx + 1} / ${channels.length}` },
          ])
          .build();

        const kb = inlineKeyboard()
          .button(
            ch.isActive
              ? i18n.t('manager:force_join.btn_deactivate', {}, lang)
              : i18n.t('manager:force_join.btn_activate', {}, lang),
            `fj:toggle:${ch.id}`,
            { style: ch.isActive ? undefined : 'success' },
          )
          .row()
          .button(i18n.t('manager:force_join.btn_edit_title', {}, lang), `fj:edit:title:${ch.id}`, { style: 'primary' })
          .button(i18n.t('manager:force_join.btn_edit_link', {}, lang), `fj:edit:link:${ch.id}`, { style: 'primary' })
          .row()
          .button(i18n.t('manager:force_join.btn_edit_apply', {}, lang), `fj:edit:apply:${ch.id}`)
          .button(i18n.t('manager:force_join.btn_edit_mode', {}, lang), `fj:edit:mode:${ch.id}`)
          .row();

        if (channels.length > 1) {
          if (idx > 0) kb.button(i18n.t('manager:force_join.btn_move_up', {}, lang), `fj:vup:${ch.id}`);
          if (idx < channels.length - 1) kb.button(i18n.t('manager:force_join.btn_move_down', {}, lang), `fj:vdown:${ch.id}`);
          kb.row();
        }

        kb.button(i18n.t('manager:force_join.btn_remove', {}, lang), `fj:del:${ch.id}`, { style: 'danger' })
          .row()
          .button(i18n.t('manager:force_join.btn_back_list', {}, lang), 'fj:list')
          .row();

        return { ...detailMsg, keyboard: kb.buildRows() };
      }
      this.state.selectedChannelId = null;
    }

    // --- Channels List View ---
    const msgBuilder = richMessage()
      .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
      .text(i18n.t('manager:force_join.desc', {}, lang));

    const kb = inlineKeyboard();
    if (channels.length === 0) {
      msgBuilder.quote(i18n.t('manager:force_join.empty', {}, lang));
    } else {
      msgBuilder.quote(i18n.t('manager:force_join.list_hint', {}, lang));
      for (let idx = 0; idx < channels.length; idx++) {
        const ch = channels[idx];
        const badge = ch.isActive ? '🟢' : '⚪️';
        const scopeTag = ch.applyOn === 'both' ? '🔁' : ch.applyOn === 'relay' ? '🔀' : '📦';
        const quotaInfo = ch.mode === 'quota' ? ` (${ch.currentJoins}/${ch.targetJoins})` : '';
        kb.button(`${idx + 1}. ${badge}${scopeTag} ${ch.title}${quotaInfo}`, `fj:view:${ch.id}`);
        if (channels.length > 1) {
          if (idx > 0) kb.button('⬆️', `fj:move:up:${ch.id}`);
          if (idx < channels.length - 1) kb.button('⬇️', `fj:move:down:${ch.id}`);
        }
        kb.row();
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
      const currentChannels = await this._loadChannels(bot.botId);
      if (currentChannels.length >= maxFj) {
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
          sortOrder: nextSortOrder(currentChannels),
        })
        .run();
    }

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage().text(i18n.t('manager:force_join.added_ok', { title: d.title }, lang)).build(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null, draft: null, selectedChannelId: null, editChannelId: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data === 'fj:cancel') {
      await ctx.navigation.updateState(ctx.chatId, {
        step: null,
        draft: null,
        confirmDeleteId: null,
        editChannelId: null,
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'fj:cancel_edit') {
      await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'fj:list') {
      await ctx.navigation.updateState(ctx.chatId, {
        selectedChannelId: null,
        editChannelId: null,
        step: null,
        confirmDeleteId: null,
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:view:')) {
      const id = Number(data.split(':')[2]);
      await ctx.navigation.updateState(ctx.chatId, {
        selectedChannelId: id,
        editChannelId: null,
        step: null,
        confirmDeleteId: null,
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:move:')) {
      const [, , direction, rawId] = data.split(':');
      const id = Number(rawId);
      if (id && (direction === 'up' || direction === 'down')) {
        await this._reorderChannel(bot.botId, id, direction);
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:vup:') || data.startsWith('fj:vdown:')) {
      const direction = data.startsWith('fj:vup:') ? 'up' : 'down';
      const id = Number(data.split(':')[2]);
      if (id) {
        await this._reorderChannel(bot.botId, id, direction);
      }
      await ctx.navigation.updateState(ctx.chatId, { selectedChannelId: id });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:edit:')) {
      const [, , field, rawId] = data.split(':');
      const id = Number(rawId);
      const stepMap = {
        title: 'edit_title',
        link: 'edit_link',
        apply: 'edit_apply_on',
        mode: 'edit_mode',
      };
      const step = stepMap[field];
      if (!step || !id) return false;
      await ctx.navigation.updateState(ctx.chatId, { selectedChannelId: id, editChannelId: id, step });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:setapply:')) {
      const applyOn = data.split(':')[2];
      const id = Number(this.state.editChannelId || this.state.selectedChannelId);
      if (id && ['uploader', 'relay', 'both'].includes(applyOn)) {
        await db
          .update(botForceJoinChannels)
          .set({ applyOn })
          .where(and(eq(botForceJoinChannels.id, id), eq(botForceJoinChannels.botId, bot.botId)))
          .run();
      }
      await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null, selectedChannelId: id });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('fj:setmode:')) {
      const mode = data.split(':')[2];
      const id = Number(this.state.editChannelId || this.state.selectedChannelId);
      if (mode === 'permanent' && id) {
        await db
          .update(botForceJoinChannels)
          .set({ mode: 'permanent', targetJoins: 0 })
          .where(and(eq(botForceJoinChannels.id, id), eq(botForceJoinChannels.botId, bot.botId)))
          .run();
        await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null, selectedChannelId: id });
        await ctx.navigation.rerender(ctx.chatId, ctx);
        return true;
      }
      if (mode === 'quota' && id) {
        await ctx.navigation.updateState(ctx.chatId, { step: 'edit_quota', editChannelId: id, selectedChannelId: id });
        await ctx.navigation.rerender(ctx.chatId, ctx);
        return true;
      }
      return false;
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
      await ctx.navigation.updateState(ctx.chatId, {
        step: 'ask_chat',
        draft: {},
        confirmDeleteId: null,
        selectedChannelId: null,
        editChannelId: null,
      });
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
      await ctx.navigation.updateState(ctx.chatId, {
        confirmDeleteId: null,
        selectedChannelId: null,
        editChannelId: null,
        step: null,
      });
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

    // --- Edit mode text inputs ---
    if (this.state.editChannelId) {
      const editId = Number(this.state.editChannelId);
      if (this.state.step === 'edit_title') {
        await db
          .update(botForceJoinChannels)
          .set({ title: text.slice(0, 64) })
          .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
          .run();
        await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null, selectedChannelId: editId });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
        return true;
      }
      if (this.state.step === 'edit_link') {
        const validUrl = /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(text);
        if (!validUrl) {
          await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        await db
          .update(botForceJoinChannels)
          .set({ inviteLink: text.slice(0, 300) })
          .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
          .run();
        await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null, selectedChannelId: editId });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
        return true;
      }
      if (this.state.step === 'edit_quota') {
        const target = Number(text);
        if (!Number.isFinite(target) || target < 1) {
          await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        await db
          .update(botForceJoinChannels)
          .set({ mode: 'quota', targetJoins: Math.floor(target) })
          .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
          .run();
        await ctx.navigation.updateState(ctx.chatId, { step: null, editChannelId: null, selectedChannelId: editId });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
        return true;
      }
    }

    if (this.state.step === 'ask_title') {
      draft.title = text.slice(0, 64);
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_link', draft });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'ask_link') {
      const validUrl = /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(text);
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
