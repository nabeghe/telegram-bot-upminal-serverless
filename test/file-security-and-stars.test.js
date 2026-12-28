import { describe, it, expect, vi, beforeEach } from 'vitest';
import { api, db } from 'sdk';
import handlePreCheckoutQuery from '../src/handlers/pre_checkout_query.js';

describe('Telegram Stars Pre-Checkout Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.select.mockReturnValue({
      from: () => ({
        all: async () => [{ key: 'extraBotStarPrice', value: 50 }],
      }),
    });
  });

  it('approves valid XTR extra_bot_slot checkout queries', async () => {
    await handlePreCheckoutQuery({
      id: 'pcq_1',
      currency: 'XTR',
      total_amount: 50,
      invoice_payload: 'extra_bot_slot:96521356',
    });

    expect(api.answerPreCheckoutQuery).toHaveBeenCalledWith({
      pre_checkout_query_id: 'pcq_1',
      ok: true,
    });
  });

  it('rejects tampered amounts or invalid payloads', async () => {
    await handlePreCheckoutQuery({
      id: 'pcq_2',
      currency: 'XTR',
      total_amount: 1,
      invoice_payload: 'extra_bot_slot:96521356',
    });

    expect(api.answerPreCheckoutQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        pre_checkout_query_id: 'pcq_2',
        ok: false,
      }),
    );
  });
});
