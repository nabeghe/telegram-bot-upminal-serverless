import { db } from 'sdk';
import { eq } from 'sdk/db';
import { userVaults } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, replyKeyboard } from '../core/ui/RichMessage.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota, getUserPortfolioStats } from '../services/ManagedBotService.js';

export function buildHomeReplyKeyboard({ lang = 'fa', isAdmin = false, canCreate = true } = {}) {
  const rk = replyKeyboard({ resize: true, oneTime: false, isPersistent: false });

  if (canCreate) {
    rk.requestManagedBot(i18n.t('manager:home.btn_create', {}, lang), {
      requestId: 1,
      style: 'primary',
    }).row();
  } else {
    rk.text(i18n.t('manager:home.btn_create', {}, lang), { style: 'primary' }).row();
  }

  rk.text(i18n.t('manager:home.kb_my_vaults', {}, lang))
    .text(i18n.t('manager:home.kb_my_bots', {}, lang))
    .row()
    .text(i18n.t('core:lang.switch_btn', {}, lang))
    .text(i18n.t('manager:home.btn_help', {}, lang))
    .row();

  if (isAdmin) {
    // ReplyKeyboard `web_app` buttons omit `initData` in Telegram Bot API, causing
    // `Telegram.WebApp.Serverless.call` to fail with `WebAppServerlessInitDataUnavailable`.
    // Always use a text button here so `message.js` routes to `AdminLaunchActivity`,
    // which opens the Mini App via an InlineKeyboard `web_app` button (with signed `initData`).
    rk.text(i18n.t('manager:home.btn_admin', {}, lang), { style: 'success' }).row();
  }

  return rk.buildMarkup();
}

export class HomeActivity extends Activity {
  constructor() {
    super('home', { showDefaultNav: false });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const settings = await platformSettingsService.getAll();
    const botName = lang === 'fa' ? settings.botNameFa : settings.botNameEn;
    const stats = await getUserPortfolioStats(ctx.userId);
    const vaultsCount = await db.$count(userVaults, eq(userVaults.ownerUserId, Number(ctx.userId)));
    const isAdmin = await adminManager.isAdmin(ctx.userId);
    const quota = await getUserBotQuota(ctx.userId, settings);
    const canCreate = Boolean(settings.allowNewBots && quota.canCreate);

    const msg = richMessage()
      .header('⚡️', i18n.t('manager:home.title', { bot_name: botName }, lang))
      .text(i18n.t('manager:home.subtitle', {}, lang))
      .card([
        { icon: '🤖', label: i18n.t('manager:home.stats_bots', {}, lang), value: stats.botsCount },
        { icon: '🗄', label: i18n.t('manager:home.stats_vaults', {}, lang), value: vaultsCount },
        { icon: '📁', label: i18n.t('manager:home.stats_files', {}, lang), value: stats.filesCount },
        { icon: '📥', label: i18n.t('manager:home.stats_downloads', {}, lang), value: stats.downloadsCount },
      ])
      .build();

    const replyMarkup = buildHomeReplyKeyboard({ lang, isAdmin, canCreate });

    return { ...msg, replyMarkup };
  }

  async onCallback(callbackQuery, ctx) {
    const data = callbackQuery.data || '';
    if (data === 'home:create') {
      await ctx.navigation.navigate(ctx.chatId, 'create_bot', {}, ctx);
      return true;
    }
    if (data === 'home:bots') {
      await ctx.navigation.navigate(ctx.chatId, 'bot_list', { page: 0 }, ctx);
      return true;
    }
    if (data === 'home:vaults') {
      await ctx.navigation.navigate(ctx.chatId, 'my_vaults', { page: 0 }, ctx);
      return true;
    }
    if (data === 'home:help') {
      await ctx.navigation.navigate(ctx.chatId, 'help', {}, ctx);
      return true;
    }
    if (data === 'home:admin') {
      await ctx.navigation.navigate(ctx.chatId, 'admin_launch', {}, ctx);
      return true;
    }
    return false;
  }
}
