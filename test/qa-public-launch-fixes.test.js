import { describe, it, expect, vi, beforeEach } from 'vitest';
import { redactBotToken, ManagedBotApiError } from '../src/core/telegram/BotApiClient.js';
import { generateFileSecret } from '../src/uploader/SecretGenerator.js';
import { buildHomeReplyKeyboard, getVipButtonLabel } from '../src/activities/HomeActivity.js';

describe('Public-Launch QA & Security Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redactBotToken strips Telegram bot tokens from network/API errors', () => {
    const raw = 'Fetch failed for https://api.telegram.org/bot123456789:AAH_SecretToken-123/getUpdates: ETIMEDOUT';
    const safe = redactBotToken(raw);
    expect(safe).not.toContain('AAH_SecretToken-123');
    expect(safe).toContain('bot<REDACTED>');

    const err = new ManagedBotApiError('getUpdates', 0, raw);
    expect(err.message).not.toContain('AAH_SecretToken-123');
    expect(err.description).toContain('bot<REDACTED>');
  });

  it('generateFileSecret produces unbiased prefixed secrets of exact length', () => {
    for (let i = 0; i < 30; i++) {
      const s = generateFileSecret(12);
      expect(s).toMatch(/^f-[A-Za-z0-9]{12}$/);
    }
  });

  it('VIP button is rendered in Home ReplyKeyboard when enabled with price > 0', () => {
    const settings = { vipEnabled: true, vipStarPrice: 100, vipDurationDays: 30 };
    const label = getVipButtonLabel(settings, 'fa', false);
    expect(label).toBeTruthy();

    const markup = buildHomeReplyKeyboard({ lang: 'fa', isAdmin: false, canCreate: true, settings, isVip: false });
    const allButtons = markup.keyboard.flat().map((b) => b.text);
    expect(allButtons).toContain(label);
  });

  it('VIP button is hidden in Home ReplyKeyboard when disabled', () => {
    const settings = { vipEnabled: false, vipStarPrice: 100, vipDurationDays: 30 };
    expect(getVipButtonLabel(settings, 'fa', false)).toBeNull();
  });
});
