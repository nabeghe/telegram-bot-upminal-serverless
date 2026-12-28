import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from 'sdk';
import { RelayHandler } from '../src/uploader/RelayHandler.js';

describe('RelayHandler (Anti-Ban Redirector Bot)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects /start f-<secret> to the active target uploader bot with styled URL button', async () => {
    db.select.mockReturnValue({
      from: () => ({
        where: () => ({
          get: async () => ({
            botId: 200,
            username: 'main_uploader_bot',
            status: 'active',
          }),
          orderBy: () => ({
            all: async () => [],
          }),
        }),
      }),
    });

    const sendMessage = vi.fn(async () => ({ message_id: 1 }));
    const handler = new RelayHandler();
    await handler.handle({
      bot: { botId: 100, username: 'my_relay_bot', role: 'relay', targetBotId: 200 },
      botSettings: { language: 'en', messages: {} },
      platformSettings: { sponsorForceJoinEnabled: false },
      client: { sendMessage },
      update: {
        message: {
          chat: { id: 555, type: 'private' },
          from: { id: 555, first_name: 'Ali', language_code: 'en' },
          text: '/start f-secret123',
        },
      },
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    const arg = sendMessage.mock.calls[0][0];
    expect(arg.chat_id).toBe(555);
    expect(arg.parse_mode).toBe('HTML');
    expect(arg.reply_markup.inline_keyboard[0][0]).toEqual({
      text: '📥 Get File in Main Bot',
      url: 'https://t.me/main_uploader_bot?start=f-secret123',
      style: 'primary',
    });
  });

  it('sends a clean notice if no active target uploader bot is linked', async () => {
    const sendMessage = vi.fn(async () => ({ message_id: 2 }));
    const handler = new RelayHandler();
    await handler.handle({
      bot: { botId: 100, username: 'my_relay_bot', role: 'relay', targetBotId: null },
      botSettings: { language: 'fa', messages: {} },
      client: { sendMessage },
      update: {
        message: {
          chat: { id: 555, type: 'private' },
          from: { id: 555, first_name: 'Ali', language_code: 'fa' },
          text: '/start f-secret123',
        },
      },
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][0].text).toContain('متصل نیست');
  });
});
