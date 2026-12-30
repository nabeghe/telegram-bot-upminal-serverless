import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { chats } from '../../tgcloud/schema.js';
import { adminManager } from '../core/auth/AdminManager.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota } from '../services/ManagedBotCascade.js';

/**
 * Telegram Bot API `pre_checkout_query` handler for Telegram Stars (XTR) extra bot slot purchases.
 */
export default async function handlePreCheckoutQuery(query) {
  if (!query?.id) return;

  const reject = async (errorMessage) => {
    await api.answerPreCheckoutQuery({
      pre_checkout_query_id: query.id,
      ok: false,
      error_message: errorMessage,
    });
  };

  const buyerId = Number(query.from?.id || 0);
  const payload = String(query.invoice_payload || '');
  const settings = await platformSettingsService.getAll();

  const isSlotPurchase = payload.startsWith('extra_bot_slot:');
  const isVipPurchase = payload.startsWith('vip_sub:');

  if (!buyerId || query.currency !== 'XTR' || (!isSlotPurchase && !isVipPurchase)) {
    await reject('Invalid or expired Stars invoice. Please try again.');
    return;
  }

  const chatRow = await db.select().from(chats).where(eq(chats.chatId, buyerId)).get();
  if (chatRow?.isBanned) {
    await reject('Your account is restricted from making purchases.');
    return;
  }

  const isAdmin = await adminManager.isAdmin(buyerId);
  if (settings.maintenanceMode && !isAdmin) {
    await reject('The platform is currently under maintenance. Please try again later.');
    return;
  }

  if (isVipPurchase) {
    const payloadUserId = Number(payload.slice('vip_sub:'.length).split(':')[0] || 0);
    const vipPrice = Math.max(0, Number(settings.vipStarPrice || 0));
    if (
      payloadUserId !== buyerId ||
      !settings.vipEnabled ||
      vipPrice <= 0 ||
      Number(query.total_amount) !== vipPrice
    ) {
      await reject('VIP subscription is unavailable or price changed. Please try again.');
      return;
    }
    await api.answerPreCheckoutQuery({
      pre_checkout_query_id: query.id,
      ok: true,
    });
    return;
  }

  const payloadUserId = Number(payload.slice('extra_bot_slot:'.length).split(':')[0] || 0);
  const expectedPrice = Math.max(0, Number(settings.extraBotStarPrice || 0));

  if (
    payloadUserId !== buyerId ||
    expectedPrice <= 0 ||
    Number(query.total_amount) !== expectedPrice
  ) {
    await reject('Invalid or expired Stars invoice. Please try again.');
    return;
  }

  if (!settings.allowNewBots) {
    await reject('Creating new bots is currently disabled.');
    return;
  }

  const quota = await getUserBotQuota(buyerId, settings);
  if (!quota.canBuyMore) {
    await reject('You have reached the maximum allowed bot slots.');
    return;
  }

  await api.answerPreCheckoutQuery({
    pre_checkout_query_id: query.id,
    ok: true,
  });
}
