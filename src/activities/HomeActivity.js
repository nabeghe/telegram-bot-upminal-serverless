import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { userVaults } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, replyKeyboard, inlineKeyboard } from '../core/ui/RichMessage.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota, getUserPortfolioStats } from '../services/ManagedBotService.js';
import { formatShortDate } from '../utils/formatDate.js';

export function getSupportButtonLabel(settings, lang = 'fa') {
  if (!settings?.supportEnabled) return null;
  const handle = String(settings.supportHandle || '').trim();
  const customMsg = String(
    lang === 'fa' ? settings.supportMessageFa || '' : settings.supportMessageEn || '',
  ).trim();
  if (!handle && !customMsg) return null;
  const customLabel = String(
    lang === 'fa' ? settings.supportButtonTextFa || '' : settings.supportButtonTextEn || '',
  ).trim();
  return customLabel || i18n.t('manager:home.btn_support', {}, lang);
}

export function buildSupportReplyPayload(settings, lang = 'fa') {
  const rawHandle = String(settings?.supportHandle || '').trim();
  let displayHandle = rawHandle;
  let contactUrl = null;

  const tgUrlMatch = rawHandle.match(/^https?:\/\/(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i);
  if (tgUrlMatch) {
    contactUrl = rawHandle;
    displayHandle = `@${tgUrlMatch[1]}`;
  } else if (/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(rawHandle)) {
    contactUrl = rawHandle;
  } else if (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(rawHandle)) {
    const uname = rawHandle.replace(/^@/, '');
    displayHandle = `@${uname}`;
    contactUrl = `https://t.me/${uname}`;
  }

  const customMsg = String(
    lang === 'fa' ? settings?.supportMessageFa || '' : settings?.supportMessageEn || '',
  ).trim();

  const msg = richMessage().header('💬', i18n.t('manager:support.title', {}, lang));
  if (customMsg) {
    msg.quote(customMsg);
    if (displayHandle && !customMsg.includes(displayHandle) && !customMsg.includes(rawHandle)) {
      msg.card([
        { icon: '👤', label: i18n.t('manager:support.id_label', {}, lang), value: displayHandle },
      ]);
    }
  } else if (displayHandle) {
    msg.quote(i18n.t('manager:support.desc', { handle: displayHandle }, lang));
  }

  const payload = msg.build();
  if (contactUrl) {
    payload.reply_markup = inlineKeyboard()
      .url(i18n.t('manager:support.btn_contact', {}, lang), contactUrl, { style: 'primary' })
      .row()
      .buildMarkup();
  }
  return payload;
}

export function getVipButtonLabel(settings, lang = 'fa', isVip = false) {
  const price = Math.max(0, Number(settings?.vipStarPrice || 0));
  if (!settings?.vipEnabled || price <= 0) return null;
  const days = Math.max(1, Number(settings?.vipDurationDays || 30));
  return i18n.t(isVip ? 'manager:vip.btn_extend' : 'manager:vip.btn_buy', { price, days }, lang);
}

export async function sendVipInvoice({ chatId, userId, settings, lang = 'fa' }) {
  const price = Math.max(0, Number(settings?.vipStarPrice || 0));
  const days = Math.max(1, Number(settings?.vipDurationDays || 30));
  if (!settings?.vipEnabled || price <= 0) return false;
  const descKey =
    settings?.vipRequireForPaidFiles !== false
      ? 'manager:vip.invoice_desc_paid_files'
      : 'manager:vip.invoice_desc';
  await api.sendInvoice({
    chat_id: chatId,
    title: i18n.t('manager:vip.invoice_title', { days }, lang),
    description: i18n.t(
      descKey,
      { days, slots: Number(settings.vipExtraBotSlots || 0) },
      lang,
    ),
    payload: `vip_sub:${userId}:${days}`,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: i18n.t('manager:vip.invoice_label', { days }, lang), amount: price }],
  });
  return true;
}

export function buildHomeReplyKeyboard({ lang = 'fa', isAdmin = false, canCreate = true, settings = null, isVip = false } = {}) {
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

  const vipLabel = getVipButtonLabel(settings, lang, isVip);
  if (vipLabel) {
    rk.text(vipLabel, { style: 'primary' }).row();
  }

  if (isAdmin) {
    // ReplyKeyboard `web_app` buttons omit `initData` in Telegram Bot API, causing
    // `Telegram.WebApp.Serverless.call` to fail with `WebAppServerlessInitDataUnavailable`.
    // Always use a text button here so `message.js` routes to `AdminLaunchActivity`,
    // which opens the Mini App via an InlineKeyboard `web_app` button (with signed `initData`).
    rk.text(i18n.t('manager:home.btn_admin', {}, lang), { style: 'success' }).row();
  }

  const supportLabel = getSupportButtonLabel(settings, lang);
  if (supportLabel) {
    rk.text(supportLabel).row();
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

    const cardRows = [
      { icon: '🤖', label: i18n.t('manager:home.stats_bots', {}, lang), value: stats.botsCount },
      { icon: '🗄', label: i18n.t('manager:home.stats_vaults', {}, lang), value: vaultsCount },
      { icon: '📁', label: i18n.t('manager:home.stats_files', {}, lang), value: stats.filesCount },
      { icon: '📥', label: i18n.t('manager:home.stats_downloads', {}, lang), value: stats.downloadsCount },
    ];
    if (quota.isVip) {
      const untilDate = formatShortDate(quota.vipUntil, lang);
      cardRows.push({
        icon: '👑',
        label: i18n.t('manager:vip.status_label', {}, lang),
        value: i18n.t('manager:vip.active_until', { until: untilDate }, lang),
      });
    }

    const msg = richMessage()
      .header('⚡️', i18n.t('manager:home.title', { bot_name: botName }, lang))
      .text(i18n.t('manager:home.subtitle', {}, lang))
      .card(cardRows)
      .build();

    const replyMarkup = buildHomeReplyKeyboard({ lang, isAdmin, canCreate, settings, isVip: quota.isVip });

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
    if (data === 'home:buy_vip') {
      const lang = ctx.lang || 'fa';
      const settings = await platformSettingsService.getAll();
      const sent = await sendVipInvoice({ chatId: ctx.chatId, userId: ctx.userId, settings, lang });
      if (!sent) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:vip.disabled', {}, lang),
          show_alert: true,
        });
        return true;
      }
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id }).catch(() => {});
      return true;
    }
    return false;
  }
}
