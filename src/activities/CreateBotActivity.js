import { api } from 'sdk';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard, replyKeyboard, removeKeyboard } from '../core/ui/RichMessage.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota } from '../services/ManagedBotService.js';

export class CreateBotActivity extends Activity {
  constructor() {
    super('create_bot', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const settings = await platformSettingsService.getAll();
    const quota = await getUserBotQuota(ctx.userId, settings);

    if (!settings.allowNewBots || !quota.canCreate) {
      const msgBuilder = richMessage()
        .header('🚫', i18n.t('manager:create.title', {}, lang))
        .quote(
          i18n.t(
            'manager:create.limit_reached_quota',
            {
              owned: quota.ownedCount,
              free: quota.freeLimit,
              extra: quota.extraSlots,
              max: quota.effectiveLimit,
            },
            lang,
          ),
        );

      const kb = inlineKeyboard();
      if (settings.allowNewBots && quota.canBuyMore) {
        kb.button(
          i18n.t('manager:create.btn_buy_slot', { price: quota.starPrice }, lang),
          'create:buy_slot',
          { style: 'success' },
        ).row();
      }
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    if (this.state.step === 'ask_name') {
      const msg = richMessage()
        .header('✏️', i18n.t('manager:create.title', {}, lang))
        .quote(i18n.t('manager:create.ask_name', {}, lang))
        .build();
      return { ...msg, keyboard: [] };
    }

    if (this.state.step === 'ask_username') {
      const msg = richMessage()
        .header('✏️', i18n.t('manager:create.title', {}, lang))
        .quote(i18n.t('manager:create.ask_username', {}, lang))
        .build();
      return { ...msg, keyboard: [] };
    }

    const msg = richMessage()
      .header('🚀', i18n.t('manager:create.title', {}, lang))
      .text(i18n.t('manager:create.desc', {}, lang))
      .hint(i18n.t('manager:create.ready_hint', {}, lang))
      .build();

    const kb = inlineKeyboard()
      .button(i18n.t('manager:create.btn_request_bot', {}, lang), 'create:launch_picker', { style: 'primary' })
      .row()
      .button(i18n.t('manager:create.btn_custom_name', {}, lang), 'create:custom')
      .row();

    return { ...msg, keyboard: kb.buildRows() };
  }

  async _sendManagedBotKeyboard(ctx, suggestedName = '', suggestedUsername = '') {
    const lang = ctx.lang || 'fa';
    const requestId = Math.floor(Date.now() % 2147483000) + 1;
    const rk = replyKeyboard({ resize: true, oneTime: true })
      .requestManagedBot(i18n.t('manager:create.btn_request_bot', {}, lang), {
        requestId,
        suggestedName: suggestedName || undefined,
        suggestedUsername: suggestedUsername || undefined,
        style: 'primary',
      })
      .row()
      .text(i18n.t('core:nav.cancel', {}, lang), { style: 'danger' })
      .buildMarkup();

    const msg = richMessage()
      .header('🤖', i18n.t('manager:create.title', {}, lang))
      .quote(i18n.t('manager:create.ready_hint', {}, lang))
      .build();

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...msg,
      reply_markup: rk,
    });
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    if (data === 'create:buy_slot') {
      const settings = await platformSettingsService.getAll();
      const quota = await getUserBotQuota(ctx.userId, settings);
      if (!quota.canBuyMore) return true;

      await api.sendInvoice({
        chat_id: ctx.chatId,
        title: i18n.t('manager:create.stars_invoice_title', {}, lang),
        description: i18n.t('manager:create.stars_invoice_desc', { price: quota.starPrice }, lang),
        payload: `extra_bot_slot:${ctx.userId}`,
        provider_token: '',
        currency: 'XTR',
        prices: [{ label: i18n.t('manager:create.stars_invoice_label', {}, lang), amount: quota.starPrice }],
      });
      return true;
    }
    if (data === 'create:launch_picker') {
      await this._sendManagedBotKeyboard(ctx, this.state.suggestedName, this.state.suggestedUsername);
      return true;
    }
    if (data === 'create:custom') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_name' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    const text = (message.text || '').trim();
    if (!text) return false;

    if (text === i18n.t('core:nav.cancel', {}, lang)) {
      await api.sendMessage({
        chat_id: ctx.chatId,
        ...richMessage().text(i18n.t('core:nav.cancel', {}, lang)).build(),
        reply_markup: removeKeyboard(),
      });
      await ctx.navigation.goHome(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'ask_name') {
      await ctx.navigation.updateState(ctx.chatId, { suggestedName: text.slice(0, 64), step: 'ask_username' });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'ask_username') {
      const cleaned = text.replace(/^@/, '').trim();
      await ctx.navigation.updateState(ctx.chatId, { suggestedUsername: cleaned, step: null });
      await this._sendManagedBotKeyboard(ctx, this.state.suggestedName, cleaned);
      return true;
    }

    return false;
  }
}
