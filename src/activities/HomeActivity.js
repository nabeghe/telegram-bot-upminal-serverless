import { db } from 'sdk';
import { eq } from 'sdk/db';
import { userVaults } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserPortfolioStats } from '../services/ManagedBotService.js';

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

    const msg = richMessage()
      .header('⚡️', i18n.t('manager:home.title', { bot_name: botName }, lang))
      .text(i18n.t('manager:home.subtitle', {}, lang))
      .card([
        { icon: '🤖', label: i18n.t('manager:home.stats_bots', {}, lang), value: stats.botsCount },
        { icon: '📁', label: i18n.t('manager:home.stats_files', {}, lang), value: stats.filesCount },
        { icon: '📥', label: i18n.t('manager:home.stats_downloads', {}, lang), value: stats.downloadsCount },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(i18n.t('manager:home.btn_create', {}, lang), 'home:create', { style: 'primary' })
      .row()
      .button(i18n.t('manager:home.btn_my_vaults', { count: vaultsCount }, lang), 'home:vaults')
      .button(i18n.t('manager:home.btn_my_bots', { count: stats.botsCount }, lang), 'home:bots')
      .row()
      .button(i18n.t('core:lang.switch_btn', {}, lang), 'lang:toggle')
      .button(i18n.t('manager:home.btn_help', {}, lang), 'home:help')
      .row();

    if (isAdmin) {
      const miniAppUrl = process.env.MINIAPP_URL || '';
      if (miniAppUrl) {
        kb.webApp(i18n.t('manager:home.btn_admin', {}, lang), miniAppUrl, { style: 'success' }).row();
      } else {
        kb.button(i18n.t('manager:home.btn_admin', {}, lang), 'home:admin', { style: 'success' }).row();
      }
    }

    return { ...msg, keyboard: kb.buildRows() };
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
