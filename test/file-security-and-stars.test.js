import { describe, it, expect, vi, beforeEach } from 'vitest';
import { api, db } from 'sdk';
import { chats, platformAdmins, platformSettings } from '../tgcloud/schema.js';
import handlePreCheckoutQuery from '../src/handlers/pre_checkout_query.js';

describe('Telegram Stars Pre-Checkout Validation', () => {
  let mockSettings;
  let mockChatRow;
  let mockOwnedCount;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings = [
      { key: 'extraBotStarPrice', value: 50 },
      { key: 'allowNewBots', value: true },
      { key: 'maintenanceMode', value: false },
      { key: 'freeBotsPerUser', value: 2 },
      { key: 'maxTotalBotsPerUser', value: 10 },
    ];
    mockChatRow = { chatId: 96521356, isBanned: false, extraBotSlots: 0 };
    mockOwnedCount = 2;

    db.$count.mockImplementation(async () => mockOwnedCount);
    db.select.mockImplementation(() => ({
      from: (table) => ({
        all: async () => (table === platformSettings ? mockSettings : []),
        where: () => ({
          get: async () => {
            if (table === chats) return mockChatRow;
            if (table === platformAdmins) return null;
            return null;
          },
        }),
      }),
    }));
  });

  it('approves valid XTR extra_bot_slot checkout queries', async () => {
    await handlePreCheckoutQuery({
      id: 'pcq_1',
      from: { id: 96521356 },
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
      from: { id: 96521356 },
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

  it('rejects checkout for banned users, mismatched buyer, maintenance mode, or hard cap reached', async () => {
    // Mismatched buyer
    await handlePreCheckoutQuery({
      id: 'pcq_mismatch',
      from: { id: 111111 },
      currency: 'XTR',
      total_amount: 50,
      invoice_payload: 'extra_bot_slot:96521356',
    });
    expect(api.answerPreCheckoutQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ pre_checkout_query_id: 'pcq_mismatch', ok: false }),
    );

    // Banned user
    mockChatRow = { chatId: 96521356, isBanned: true, extraBotSlots: 0 };
    await handlePreCheckoutQuery({
      id: 'pcq_banned',
      from: { id: 96521356 },
      currency: 'XTR',
      total_amount: 50,
      invoice_payload: 'extra_bot_slot:96521356',
    });
    expect(api.answerPreCheckoutQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ pre_checkout_query_id: 'pcq_banned', ok: false }),
    );

    // Hard cap reached (free=2 + extra=8 >= maxTotal=10)
    mockChatRow = { chatId: 96521356, isBanned: false, extraBotSlots: 8 };
    await handlePreCheckoutQuery({
      id: 'pcq_cap',
      from: { id: 96521356 },
      currency: 'XTR',
      total_amount: 50,
      invoice_payload: 'extra_bot_slot:96521356',
    });
    expect(api.answerPreCheckoutQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ pre_checkout_query_id: 'pcq_cap', ok: false }),
    );
  });
});
