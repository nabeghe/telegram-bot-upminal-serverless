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
  const chatRow = buyerId
    ? await db.select().from(chats).where(eq(chats.chatId, buyerId)).get()
    : null;
  const isFa = (chatRow?.languageCode || query.from?.language_code || settings.defaultLang || 'fa') === 'fa';
  const msg = (fa, en) => (isFa ? fa : en);

  const isSlotPurchase = payload.startsWith('extra_bot_slot:');
  const isVipPurchase = payload.startsWith('vip_sub:');

  if (!buyerId || query.currency !== 'XTR' || (!isSlotPurchase && !isVipPurchase)) {
    await reject(msg('فاکتور استارز نامعتبر یا منقضی شده است. لطفاً مجدداً تلاش کنید.', 'Invalid or expired Stars invoice. Please try again.'));
    return;
  }

  if (chatRow?.isBanned) {
    await reject(msg('حساب کاربری شما محدود شده و امکان خرید ندارد.', 'Your account is restricted from making purchases.'));
    return;
  }

  const isAdmin = await adminManager.isAdmin(buyerId);
  if (settings.maintenanceMode && !isAdmin) {
    await reject(msg('پلتفرم در حال بروزرسانی است. لطفاً کمی بعد تلاش کنید.', 'The platform is currently under maintenance. Please try again later.'));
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
      await reject(msg('اشتراک VIP در دسترس نیست یا قیمت آن تغییر کرده است.', 'VIP subscription is unavailable or price changed. Please try again.'));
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
    await reject(msg('فاکتور استارز نامعتبر یا منقضی شده است. لطفاً مجدداً تلاش کنید.', 'Invalid or expired Stars invoice. Please try again.'));
    return;
  }

  if (!settings.allowNewBots) {
    await reject(msg('ساخت ربات جدید در حال حاضر غیرفعال است.', 'Creating new bots is currently disabled.'));
    return;
  }

  const quota = await getUserBotQuota(buyerId, settings);
  if (!quota.canBuyMore) {
    await reject(msg('به حداکثر ظرفیت مجاز ربات رسیده‌اید.', 'You have reached the maximum allowed bot slots.'));
    return;
  }

  await api.answerPreCheckoutQuery({
    pre_checkout_query_id: query.id,
    ok: true,
  });
}
