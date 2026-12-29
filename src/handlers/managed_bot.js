import { api, kv } from 'sdk';
import { chatTracker } from '../core/chat/ChatTracker.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { provisionManagedBot } from '../services/ManagedBotService.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

/**
 * Telegram Bot API `managed_bot` update handler (`ManagedBotUpdated`).
 * Triggered whenever a user creates a Managed Bot under our Manager Bot
 * or when its token/ownership changes.
 */
export default async function handleManagedBot(managedBotUpdate) {
  if (!managedBotUpdate?.bot || !managedBotUpdate?.user) return;

  const tracked = await chatTracker.trackUpdate({ managed_bot: managedBotUpdate });
  const { userId, lang, isBanned } = tracked;
  if (isBanned) return;

  const isAdmin = await adminManager.isAdmin(userId);
  const settings = await platformSettingsService.getAll();
  if (settings.maintenanceMode && !isAdmin) {
    try {
      const maintText = lang === 'fa' ? settings.maintenanceMessageFa : settings.maintenanceMessageEn;
      await api.sendMessage({
        chat_id: userId,
        ...richMessage().quote(maintText || i18n.t('core:errors.maintenance', {}, lang)).build(),
      });
    } catch {}
    return;
  }

  const res = await provisionManagedBot({
    ownerUserId: userId,
    botUser: managedBotUpdate.bot,
    lang,
  });

  if (!res.ok) {
    if (res.reason === 'LIMIT_REACHED') {
      try {
        await api.sendMessage({
          chat_id: userId,
          ...richMessage().quote(i18n.t('manager:create.limit_reached', { max: res.max }, lang)).build(),
        });
      } catch {}
    } else if (res.reason === 'NEW_BOTS_DISABLED') {
      try {
        await api.sendMessage({
          chat_id: userId,
          ...richMessage().quote(i18n.t('manager:create.disabled', {}, lang)).build(),
        });
      } catch {}
    }
    return;
  }

  // Send a welcome/sync notification at most once (deduplicated with message.managed_bot_created)
  if (res.isNew) {
    const shouldNotify = await kv.add(`created_notice:${res.bot.botId}`, 1, { ttl: 30 }).catch(() => true);
    if (!shouldNotify) return;
    try {
      const msg = richMessage()
        .header('🎉', i18n.t('manager:create.created_title', {}, lang))
        .quote(i18n.t('manager:create.created_desc', { username: res.bot.username }, lang), { raw: true })
        .build();
      const kb = inlineKeyboard()
        .url(i18n.t('manager:create.btn_go_telegram', {}, lang), `https://t.me/${res.bot.username}`, { style: 'success' })
        .row()
        .button(i18n.t('manager:create.btn_open_bot', {}, lang), `botlist:open:${res.bot.botId}`, { style: 'primary' })
        .row()
        .button(i18n.t('manager:create.btn_add_vault_now', {}, lang), `botlist:vaults:${res.bot.botId}`)
        .row();
      await api.sendMessage({
        chat_id: userId,
        ...msg,
        reply_markup: kb.buildMarkup(),
      });
    } catch {}
  }
}
