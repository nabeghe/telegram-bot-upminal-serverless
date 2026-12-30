import { db, api } from 'sdk';
import { eq, and } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { mergeBotSettings } from '../services/ManagedBotService.js';

const TEMPLATE_VARS = {
  welcome: '{user_name}, {bot_username}',
  default_user: '{user_name}, {bot_username}',
  delete_notice: '{delete_seconds}, {file_name}',
  force_join_prompt: '{user_name}, {bot_username}',
  upload_success: '{file_name}, {storage_info}, {vault_count}, {link}',
};

export class BotSettingsActivity extends Activity {
  constructor() {
    super('bot_settings', { showDefaultNav: true });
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

    if (this.state.step === 'auto_delete') {
      const platform = await platformSettingsService.getAll();
      const merged = mergeBotSettings(bot.settings, platform);
      const cur = Number(merged.autoDeleteSeconds || 0);
      const kb = inlineKeyboard();
      for (const sec of [10, 15, 20]) {
        kb.button(`${cur === sec ? '✅ ' : ''}${sec}s`, `bset:set_del:${sec}`, cur === sec ? { style: 'success' } : {});
      }
      kb.row();
      for (const sec of [30, 45, 60]) {
        kb.button(`${cur === sec ? '✅ ' : ''}${sec}s`, `bset:set_del:${sec}`, cur === sec ? { style: 'success' } : {});
      }
      kb.row()
        .button(
          `${cur === 0 ? '✅ ' : ''}${i18n.t('manager:settings.disabled_val', {}, lang)}`,
          'bset:set_del:0',
          cur === 0 ? { style: 'danger' } : {},
        )
        .button(i18n.t('core:nav.cancel', {}, lang), 'bset:cancel')
        .row();
      return {
        ...richMessage()
          .header('⏱', i18n.t('manager:settings.btn_auto_delete', {}, lang))
          .quote(i18n.t('manager:settings.ask_auto_delete', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }

    if (this.state.step?.startsWith('tpl:')) {
      const field = this.state.step.slice(4);
      const kb = inlineKeyboard()
        .button(i18n.t('core:nav.cancel', {}, lang), 'bset:cancel', { style: 'danger' })
        .row();
      return {
        ...richMessage()
          .header('✏️', i18n.t('manager:settings.title', { username: bot.username }, lang))
          .quote(i18n.t('manager:settings.ask_template', { field, vars: TEMPLATE_VARS[field] || '' }, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }

    const platform = await platformSettingsService.getAll();
    const merged = mergeBotSettings(bot.settings, platform);

    if (this.state.step === 'lang_mode') {
      const curMode = merged.languageMode || 'both';
      const kb = inlineKeyboard();
      for (const m of ['both', 'fa', 'en']) {
        const active = curMode === m;
        const label = `${active ? '✅ ' : ''}${i18n.t(`manager:settings.lang_mode_${m}`, {}, lang)}`;
        kb.button(label, `bset:set_lang:${m}`, active ? { style: 'success' } : {}).row();
      }
      kb.button(i18n.t('core:nav.cancel', {}, lang), 'bset:cancel').row();
      return {
        ...richMessage()
          .header('🌐', i18n.t('manager:settings.btn_lang_mode', {}, lang))
          .quote(i18n.t('manager:settings.ask_lang_mode', {}, lang))
          .build(),
        keyboard: kb.buildRows(),
      };
    }

    const delVal =
      merged.autoDeleteSeconds > 0
        ? i18n.t('manager:settings.seconds_val', { sec: merged.autoDeleteSeconds }, lang)
        : i18n.t('manager:settings.disabled_val', {}, lang);
    const langModeVal = i18n.t(`manager:settings.lang_mode_${merged.languageMode || 'both'}`, {}, lang);

    const msg = richMessage()
      .header('⚙️', i18n.t('manager:settings.title', { username: bot.username }, lang))
      .card([
        { icon: '⏱', label: i18n.t('manager:settings.label_auto_delete', {}, lang), value: delVal },
        {
          icon: '🔒',
          label: i18n.t('manager:settings.label_protect_content', {}, lang),
          value: i18n.t(`core:status.${merged.protectContent ? 'enabled' : 'disabled'}`, {}, lang),
        },
        { icon: '🌐', label: i18n.t('manager:settings.label_lang_mode', {}, lang), value: langModeVal },
        { icon: '⚡', label: i18n.t('manager:settings.label_cache_ttl', {}, lang), value: `${merged.forceJoinCacheTtl}s` },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(
        i18n.t(
          merged.autoDeleteSeconds > 0 ? 'manager:settings.btn_toggle_del_off' : 'manager:settings.btn_toggle_del_on',
          {},
          lang,
        ),
        'bset:toggle_auto_delete',
        { style: merged.autoDeleteSeconds > 0 ? 'success' : undefined },
      )
      .button(i18n.t('manager:settings.btn_auto_delete', {}, lang), 'bset:auto_delete', { style: 'primary' })
      .row()
      .button(
        i18n.t(
          merged.protectContent ? 'manager:settings.btn_protect_off' : 'manager:settings.btn_protect_on',
          {},
          lang,
        ),
        'bset:toggle_protect',
      )
      .button(i18n.t('manager:settings.btn_lang_mode', {}, lang), 'bset:lang_mode')
      .row()
      .button(i18n.t('manager:settings.btn_welcome', {}, lang), 'bset:tpl:welcome')
      .button(i18n.t('manager:settings.btn_default_msg', {}, lang), 'bset:tpl:default_user')
      .row()
      .button(i18n.t('manager:settings.btn_delete_notice', {}, lang), 'bset:tpl:delete_notice')
      .button(i18n.t('manager:settings.btn_fj_msg', {}, lang), 'bset:tpl:force_join_prompt')
      .row()
      .button(i18n.t('manager:settings.btn_upload_ok', {}, lang), 'bset:tpl:upload_success')
      .row();

    return { ...msg, keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const data = callbackQuery.data || '';
    if (data === 'bset:toggle_auto_delete' || data === 'bset:toggle_protect') {
      const bot = await this._loadBot(ctx);
      if (!bot) return false;
      const platform = await platformSettingsService.getAll();
      const merged = mergeBotSettings(bot.settings, platform);
      const current = bot.settings && typeof bot.settings === 'object' ? { ...bot.settings } : {};

      if (data === 'bset:toggle_auto_delete') {
        if (merged.autoDeleteSeconds > 0) {
          current.lastAutoDeleteSeconds = merged.autoDeleteSeconds;
          current.autoDeleteSeconds = 0;
        } else {
          current.autoDeleteSeconds = Math.max(10, Number(current.lastAutoDeleteSeconds || platform.defaultAutoDeleteSeconds || 30));
        }
      } else {
        current.protectContent = !merged.protectContent;
      }

      await db
        .update(managedBots)
        .set({ settings: current, updatedAt: new Date() })
        .where(eq(managedBots.botId, bot.botId))
        .run();
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bset:lang_mode') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'lang_mode' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bset:cancel') {
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('bset:set_lang:')) {
      const mode = data.split(':')[2];
      if (!['both', 'fa', 'en'].includes(mode)) return false;
      const bot = await this._loadBot(ctx);
      if (!bot) return false;
      const current = bot.settings && typeof bot.settings === 'object' ? { ...bot.settings } : {};
      current.languageMode = mode;
      if (mode === 'fa' || mode === 'en') {
        current.language = mode;
      }
      await db
        .update(managedBots)
        .set({ settings: current, updatedAt: new Date() })
        .where(eq(managedBots.botId, bot.botId))
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'bset:auto_delete') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'auto_delete' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('bset:set_del:')) {
      const bot = await this._loadBot(ctx);
      if (!bot) return false;
      const sec = Math.max(0, Math.min(86400 * 7, Math.floor(Number(data.split(':')[2] || 0))));
      const current = bot.settings && typeof bot.settings === 'object' ? { ...bot.settings } : {};
      if (sec > 0) current.lastAutoDeleteSeconds = sec;
      current.autoDeleteSeconds = sec;
      await db
        .update(managedBots)
        .set({ settings: current, updatedAt: new Date() })
        .where(eq(managedBots.botId, bot.botId))
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('bset:tpl:')) {
      await ctx.navigation.updateState(ctx.chatId, { step: data.slice(5) });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    const text = (message.text || '').trim();
    if (!text || !this.state.step) return false;
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const current = bot.settings && typeof bot.settings === 'object' ? { ...bot.settings } : {};

    if (this.state.step === 'auto_delete') {
      const sec = Number(text);
      if (!Number.isFinite(sec) || sec < 0 || sec > 86400 * 7) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      const cleanSec = Math.floor(sec);
      current.autoDeleteSeconds = cleanSec;
      if (cleanSec > 0) {
        current.lastAutoDeleteSeconds = cleanSec;
      }
    } else if (this.state.step.startsWith('tpl:')) {
      const field = this.state.step.slice(4);
      if (!Object.prototype.hasOwnProperty.call(TEMPLATE_VARS, field)) return false;
      current.messages = { ...(current.messages || {}) };
      current.messages[field] = text.toLowerCase() === 'reset' ? '' : text.slice(0, 2000);
    } else {
      return false;
    }

    await db
      .update(managedBots)
      .set({ settings: current, updatedAt: new Date() })
      .where(eq(managedBots.botId, bot.botId))
      .run();

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage().text(i18n.t('manager:settings.saved_ok', {}, lang)).build(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
    return true;
  }
}
