import { api } from 'sdk';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';

/**
 * Telegram Bot API `pre_checkout_query` handler for Telegram Stars (XTR) extra bot slot purchases.
 */
export default async function handlePreCheckoutQuery(query) {
  if (!query?.id) return;

  const payload = String(query.invoice_payload || '');
  const settings = await platformSettingsService.getAll();
  const expectedPrice = Math.max(0, Number(settings.extraBotStarPrice || 0));

  if (
    !payload.startsWith('extra_bot_slot:') ||
    query.currency !== 'XTR' ||
    expectedPrice <= 0 ||
    Number(query.total_amount) !== expectedPrice
  ) {
    await api.answerPreCheckoutQuery({
      pre_checkout_query_id: query.id,
      ok: false,
      error_message: 'Invalid or expired Stars invoice. Please try again.',
    });
    return;
  }

  await api.answerPreCheckoutQuery({
    pre_checkout_query_id: query.id,
    ok: true,
  });
}
