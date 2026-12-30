import { api, kv } from 'sdk';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota } from '../services/ManagedBotService.js';
import { buildHomeReplyKeyboard } from './HomeActivity.js';

export class CreateBotActivity extends Activity {
  constructor() {
    super('create_bot', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    if (!this.state.isRelay) {
      // Clear any abandoned Relay creation marker so normal Uploader creation isn't hijacked
      await kv.delete(`pending_bot_role:${ctx.userId}`).catch(() => {});
    }
    const settings = await platformSettingsService.getAll();
    const quota = await getUserBotQuota(ctx.userId, settings);

    if (!settings.allowNewBots) {
      return {
        ...richMessage()
          .header('🚫', i18n.t('manager:create.title', {}, lang))
          .quote(i18n.t('manager:create.disabled', {}, lang))
          .build(),
        keyboard: [],
      };
    }

    if (!quota.canCreate) {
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
      if (quota.canBuyMore) {
        kb.button(
          i18n.t('manager:create.btn_buy_slot', { price: quota.starPrice }, lang),
          'create:buy_slot',
          { style: 'success' },
        ).row();
      }
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    const isAdmin = await adminManager.isAdmin(ctx.userId);
    const msg = richMessage()
      .header('🚀', i18n.t('manager:create.title', {}, lang))
      .quote(i18n.t('manager:create.ready_hint', {}, lang))
      .build();

    return {
      ...msg,
      replyMarkup: buildHomeReplyKeyboard({ lang, isAdmin, canCreate: true, settings }),
    };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    if (data === 'create:buy_slot') {
      const settings = await platformSettingsService.getAll();
      const quota = await getUserBotQuota(ctx.userId, settings);
      if (!settings.allowNewBots || !quota.canBuyMore) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t(!settings.allowNewBots ? 'manager:create.disabled' : 'core:errors.unknown_action', {}, lang),
          show_alert: true,
        });
        return true;
      }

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
    return false;
  }
}
