import { db, api, tasks } from 'sdk';
import { eq, and } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import {
  getManagedBotStats,
  rotateManagedBotToken,
  deleteManagedBotCascade,
} from '../services/ManagedBotService.js';

export class BotDetailActivity extends Activity {
  constructor() {
    super('bot_detail', { showDefaultNav: true });
  }

  async _loadBot(ctx) {
    const botId = Number(this.state.botId);
    if (!botId) return null;
    return db
      .select()
      .from(managedBots)
      .where(and(eq(managedBots.botId, botId), eq(managedBots.ownerUserId, Number(ctx.userId))))
      .get();
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const bot = await this._loadBot(ctx);
    if (!bot) {
      const msg = richMessage().text(i18n.t('core:errors.unknown_action', {}, lang)).build();
      return { ...msg, keyboard: [] };
    }

    if (this.state.confirmRotate) {
      const msg = richMessage()
        .header('🔑', i18n.t('manager:bots.detail_title', { username: bot.username }, lang))
        .quote(i18n.t('manager:bots.confirm_rotate', { username: bot.username }, lang))
        .build();
      const kb = inlineKeyboard()
        .button(i18n.t('manager:bots.btn_confirm_rotate', {}, lang), 'bot:rotate_yes', { style: 'danger' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'bot:rotate_no')
        .row();
      return { ...msg, keyboard: kb.buildRows() };
    }

    if (this.state.confirmDelete) {
      const msg = richMessage()
        .header('🗑', i18n.t('manager:bots.detail_title', { username: bot.username }, lang))
        .quote(i18n.t('manager:bots.confirm_delete', { username: bot.username }, lang))
        .build();
      const kb = inlineKeyboard()
        .button(i18n.t('manager:bots.btn_confirm_delete_archive', {}, lang), 'bot:delete_archive', { style: 'primary' })
        .row()
        .button(i18n.t('manager:bots.btn_confirm_delete', {}, lang), 'bot:delete_yes', { style: 'danger' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'bot:delete_no')
        .row();
      return { ...msg, keyboard: kb.buildRows() };
    }

    const isRelay = bot.role === 'relay';
    const stats = await getManagedBotStats(bot.botId);
    const statusLabel = i18n.t(`core:status.${bot.status || 'active'}`, {}, lang);
    const roleLabel = i18n.t(`manager:bots.role_${isRelay ? 'relay' : 'uploader'}`, {}, lang);

    const cardRows = [
      { icon: '🏷', label: i18n.t('manager:bots.label_name', {}, lang), value: bot.firstName },
      { icon: '🧩', label: i18n.t('manager:bots.label_role', {}, lang), value: roleLabel },
      { icon: '📡', label: i18n.t('manager:bots.label_status', {}, lang), value: statusLabel },
    ];
    if (!isRelay) {
      cardRows.push(
        {
          icon: '🗄',
          label: i18n.t('manager:bots.label_vaults', {}, lang),
          value: stats.vaultsCount > 0 ? stats.vaultsCount : i18n.t('manager:bots.vault_pv_default', {}, lang),
        },
        { icon: '📁', label: i18n.t('manager:bots.label_files', {}, lang), value: stats.filesCount },
        { icon: '📥', label: i18n.t('manager:bots.label_downloads', {}, lang), value: stats.downloadsCount },
        { icon: '👥', label: i18n.t('manager:bots.label_users', {}, lang), value: stats.usersCount },
      );
    }
    if (bot.lastError) {
      cardRows.push({
        icon: '⚠️',
        label: i18n.t('manager:bots.label_error', {}, lang),
        value: String(bot.lastError).slice(0, 250),
        code: true,
      });
    }

    const msgBuilder = richMessage()
      .header('⚙️', i18n.t('manager:bots.detail_title', { username: bot.username }, lang))
      .card(cardRows);

    if (bot.status === 'suspended') {
      msgBuilder.quote(i18n.t('manager:bots.suspended_notice', { reason: bot.suspendReason || '-' }, lang));
    } else {
      msgBuilder.quote(i18n.t('manager:bots.profile_edit_tip', { username: bot.username }, lang), { raw: true });
    }

    const kb = inlineKeyboard()
      .url(i18n.t('manager:create.btn_go_telegram', {}, lang), `https://t.me/${bot.username}`, { style: 'primary' })
      .row();

    if (!isRelay) {
      kb.button(i18n.t('manager:bots.btn_vaults', { count: stats.vaultsCount }, lang), 'bot:vaults')
        .button(i18n.t('manager:bots.btn_files', { count: stats.filesCount }, lang), 'bot:files')
        .row()
        .button(i18n.t('manager:bots.btn_force_join', { count: stats.forceJoinCount }, lang), 'bot:force_join')
        .button(i18n.t('manager:bots.btn_admins', { count: stats.adminsCount }, lang), 'bot:admins')
        .row()
        .button(i18n.t('manager:bots.btn_users', { count: stats.usersCount }, lang), 'bot:users')
        .button(i18n.t('manager:bots.btn_relay', {}, lang), 'bot:relay')
        .row()
        .button(i18n.t('manager:bots.btn_settings', {}, lang), 'bot:settings')
        .row();
    } else {
      kb.button(i18n.t('manager:bots.btn_convert_uploader', {}, lang), 'bot:make_uploader').row();
    }

    if (bot.status !== 'suspended') {
      if (bot.status === 'active') {
        kb.button(i18n.t('manager:bots.btn_pause', {}, lang), 'bot:toggle_status');
      } else if (bot.status === 'paused') {
        kb.button(i18n.t('manager:bots.btn_resume', {}, lang), 'bot:toggle_status', { style: 'success' });
      }
      kb.button(i18n.t('manager:bots.btn_rotate_token', {}, lang), 'bot:rotate_token').row();
    }

    kb.button(i18n.t('manager:bots.btn_delete', {}, lang), 'bot:delete_ask', { style: 'danger' }).row();

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const botId = bot.botId;

    if (data === 'bot:vaults') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_vaults', { botId }, ctx);
      return true;
    }
    if (data === 'bot:files') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_files', { botId, page: 0, filter: 'all' }, ctx);
      return true;
    }
    if (data === 'bot:force_join') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_force_join', { botId }, ctx);
      return true;
    }
    if (data === 'bot:admins') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_admins', { botId }, ctx);
      return true;
    }
    if (data === 'bot:users') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_users', { botId }, ctx);
      return true;
    }
    if (data === 'bot:settings') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_settings', { botId }, ctx);
      return true;
    }
    if (data === 'bot:relay') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_relay', { botId }, ctx);
      return true;
    }
    if (data === 'bot:make_uploader') {
      await db
        .update(managedBots)
        .set({ role: 'uploader', targetBotId: null, updatedAt: new Date() })
        .where(eq(managedBots.botId, botId))
        .run();
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:toggle_status' && bot.status !== 'suspended') {
      const nextStatus = bot.status === 'active' ? 'paused' : 'active';
      await db
        .update(managedBots)
        .set({
          status: nextStatus,
          nextPollAt: nextStatus === 'active' ? Math.floor(Date.now() / 1000) : bot.nextPollAt,
          updatedAt: new Date(),
        })
        .where(eq(managedBots.botId, botId))
        .run();
      if (nextStatus === 'active') {
        try { await tasks.enqueue('pollManagedBots', { trigger: 'resume' }); } catch {}
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:rotate_token') {
      if (bot.status === 'suspended') {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:bots.status_suspended', {}, lang),
          show_alert: true,
        });
        return true;
      }
      await ctx.navigation.updateState(ctx.chatId, { confirmRotate: true, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:rotate_no') {
      await ctx.navigation.updateState(ctx.chatId, { confirmRotate: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:rotate_yes') {
      if (bot.status === 'suspended') {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:bots.status_suspended', {}, lang),
          show_alert: true,
        });
        return true;
      }
      try {
        await rotateManagedBotToken(botId);
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:bots.token_rotated', { username: bot.username }, lang),
          show_alert: true,
        });
      } finally {
        await ctx.navigation.updateState(ctx.chatId, { confirmRotate: false });
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:delete_ask') {
      await ctx.navigation.updateState(ctx.chatId, { confirmDelete: true, confirmRotate: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:delete_no') {
      await ctx.navigation.updateState(ctx.chatId, { confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:delete_archive') {
      await deleteManagedBotCascade(botId, { preserveFiles: true });
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:bots.deleted_archived_ok', { username: bot.username }, lang),
        show_alert: true,
      });
      await ctx.navigation.goBack(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bot:delete_yes') {
      await deleteManagedBotCascade(botId, { preserveFiles: false });
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:bots.deleted_ok', { username: bot.username }, lang),
        show_alert: true,
      });
      await ctx.navigation.goBack(ctx.chatId, ctx);
      return true;
    }
    return false;
  }
}
