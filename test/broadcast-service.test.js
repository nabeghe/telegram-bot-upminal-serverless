import { describe, it, expect, vi } from 'vitest';
import {
  parseExcludeChatIds,
  normalizeBroadcastFilters,
  normalizeBroadcastOptions,
  buildBroadcastReplyMarkup,
  deliverBroadcastMessage,
} from '../src/services/BroadcastService.js';

describe('BroadcastService', () => {
  it('parses and deduplicates excluded chat IDs including negative channel IDs', () => {
    const ids = parseExcludeChatIds('12345, -100987654321\n12345  invalid  0  999');
    expect(ids).toEqual([12345, -100987654321, 999]);
    expect(parseExcludeChatIds([111, '-100222', 'bad', 111])).toEqual([111, -100222]);
  });

  it('normalizes chat type and language filters safely', () => {
    expect(normalizeBroadcastFilters({})).toEqual({
      chatTypes: ['private'],
      language: 'all',
      excludeChatIds: [],
    });

    expect(
      normalizeBroadcastFilters({
        chatTypes: ['private', 'channel', 'bogus', 'private'],
        language: 'fa',
        excludeChatIds: '42, -10055',
      }),
    ).toEqual({
      chatTypes: ['private', 'channel'],
      language: 'fa',
      excludeChatIds: [42, -10055],
    });
  });

  it('normalizes multi-row inline buttons and builds Telegram reply_markup', () => {
    const opts = normalizeBroadcastOptions({
      buttons: [
        [
          { text: 'Visit', type: 'url', value: 'https://example.com', style: 'primary' },
          { text: 'Bad URL', type: 'url', value: 'javascript:alert(1)' },
        ],
        [
          { text: 'Copy Code', type: 'copy_text', value: 'PROMO2026', style: 'success' },
        ],
      ],
      disablePreview: false,
      disableNotification: true,
      protectContent: true,
    });

    expect(opts.buttons).toHaveLength(2);
    expect(opts.buttons[0]).toHaveLength(1);
    expect(opts.disablePreview).toBe(false);
    expect(opts.disableNotification).toBe(true);
    expect(opts.protectContent).toBe(true);

    const markup = buildBroadcastReplyMarkup(opts.buttons);
    expect(markup).toEqual({
      inline_keyboard: [
        [{ text: 'Visit', url: 'https://example.com', style: 'primary' }],
        [{ text: 'Copy Code', copy_text: { text: 'PROMO2026' }, style: 'success' }],
      ],
    });
  });

  it('delivers text broadcast via sendMessage with inline buttons and flags', async () => {
    const sender = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
      copyMessage: vi.fn(),
    };

    await deliverBroadcastMessage(sender, 777, {
      mode: 'text',
      text: '<b>Hello</b>',
      options: {
        buttons: [[{ text: 'Open', type: 'url', value: 'https://t.me/test', style: 'primary' }]],
        disablePreview: true,
        disableNotification: true,
        protectContent: true,
      },
    });

    expect(sender.copyMessage).not.toHaveBeenCalled();
    expect(sender.sendMessage).toHaveBeenCalledWith({
      chat_id: 777,
      text: '<b>Hello</b>',
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      disable_notification: true,
      protect_content: true,
      reply_markup: {
        inline_keyboard: [[{ text: 'Open', url: 'https://t.me/test', style: 'primary' }]],
      },
    });
  });

  it('delivers copyMessage broadcast with caption override and inline buttons', async () => {
    const sender = {
      sendMessage: vi.fn(),
      copyMessage: vi.fn().mockResolvedValue({ message_id: 2 }),
    };

    await deliverBroadcastMessage(sender, 888, {
      mode: 'copy',
      sourceChatId: -100123456,
      sourceMessageId: 42,
      options: {
        captionOverride: 'New Caption',
        buttons: [[{ text: 'Copy', type: 'copy_text', value: 'ABC', style: 'success' }]],
        protectContent: true,
      },
    });

    expect(sender.sendMessage).not.toHaveBeenCalled();
    expect(sender.copyMessage).toHaveBeenCalledWith({
      chat_id: 888,
      from_chat_id: -100123456,
      message_id: 42,
      caption: 'New Caption',
      parse_mode: 'HTML',
      protect_content: true,
      reply_markup: {
        inline_keyboard: [[{ text: 'Copy', copy_text: { text: 'ABC' }, style: 'success' }]],
      },
    });
  });
});
