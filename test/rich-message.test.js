import { describe, it, expect } from 'vitest';
import {
  escapeHtml,
  richMessage,
  inlineKeyboard,
  replyKeyboard,
  removeKeyboard,
} from '../src/core/ui/RichMessage.js';
import { buildHomeReplyKeyboard } from '../src/activities/HomeActivity.js';

describe('RichMessage & Keyboards', () => {
  it('escapes HTML special characters safely', () => {
    expect(escapeHtml('<script>"a&b"</script>')).toBe('&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;');
  });

  it('builds rich HTML message with header, card, quote, and disabled link preview', () => {
    const built = richMessage()
      .header('⚡️', 'Upminal <Bot>')
      .card([
        { icon: '🤖', label: 'Bots', value: 3 },
        { icon: '🔗', label: 'Link', value: 'https://t.me/test', code: true },
      ])
      .quote('Important note', { expandable: true })
      .build();

    expect(built.parse_mode).toBe('HTML');
    expect(built.link_preview_options).toEqual({ is_disabled: true });
    expect(built.text).toContain('<b>Upminal &lt;Bot&gt;</b>');
    expect(built.text).toContain('<code>https://t.me/test</code>');
    expect(built.text).toContain('<blockquote expandable>Important note</blockquote>');
  });

  it('builds styled inline keyboards with copy_text and web_app', () => {
    const markup = inlineKeyboard()
      .button('Create', 'home:create', { style: 'primary' })
      .copy('Copy', 'https://t.me/mybot?start=f-abc', { style: 'success' })
      .row()
      .webApp('Admin', 'https://app1.tgcloud.ai/', { style: 'danger' })
      .buildMarkup();

    expect(markup.inline_keyboard).toHaveLength(2);
    expect(markup.inline_keyboard[0][0]).toEqual({
      text: 'Create',
      callback_data: 'home:create',
      style: 'primary',
    });
    expect(markup.inline_keyboard[0][1]).toEqual({
      text: 'Copy',
      copy_text: { text: 'https://t.me/mybot?start=f-abc' },
      style: 'success',
    });
    expect(markup.inline_keyboard[1][0]).toEqual({
      text: 'Admin',
      web_app: { url: 'https://app1.tgcloud.ai/' },
      style: 'danger',
    });
  });

  it('builds ReplyKeyboard with request_managed_bot', () => {
    const rk = replyKeyboard()
      .requestManagedBot('Create Bot', {
        requestId: 42,
        suggestedName: 'My Uploader',
        suggestedUsername: '@my_up_bot',
        style: 'primary',
      })
      .buildMarkup();

    expect(rk.resize_keyboard).toBe(true);
    expect(rk.keyboard[0][0]).toEqual({
      text: 'Create Bot',
      style: 'primary',
      request_managed_bot: {
        request_id: 42,
        suggested_name: 'My Uploader',
        suggested_username: 'my_up_bot',
      },
    });
    expect(removeKeyboard()).toEqual({ remove_keyboard: true });
  });

  it('builds ReplyKeyboard with request_users picker, is_persistent, and web_app', () => {
    const rk = replyKeyboard({ resize: true, oneTime: false, isPersistent: true })
      .requestUsers('Pick Admin', { requestId: 99, style: 'primary' })
      .row()
      .webApp('Admin Panel', 'https://app1.tgcloud.ai/', { style: 'success' })
      .buildMarkup();

    expect(rk.is_persistent).toBe(true);
    expect(rk.one_time_keyboard).toBe(false);
    expect(rk.keyboard[0][0]).toEqual({
      text: 'Pick Admin',
      style: 'primary',
      request_users: {
        request_id: 99,
        user_is_bot: false,
        max_quantity: 1,
        request_name: true,
        request_username: true,
      },
    });
    expect(rk.keyboard[1][0]).toEqual({
      text: 'Admin Panel',
      web_app: { url: 'https://app1.tgcloud.ai/' },
      style: 'success',
    });
  });

  it('uses a text button (never ReplyKeyboard web_app) for Home admin button so initData is preserved', () => {
    const prevUrl = process.env.MINIAPP_URL;
    process.env.MINIAPP_URL = 'https://app1.tgcloud.ai/';
    try {
      const markup = buildHomeReplyKeyboard({ lang: 'en', isAdmin: true, canCreate: true });
      const adminRow = markup.keyboard[markup.keyboard.length - 1];
      expect(adminRow).toHaveLength(1);
      expect(adminRow[0].web_app).toBeUndefined();
      expect(adminRow[0].style).toBe('success');
      expect(adminRow[0].text).toBeTruthy();
    } finally {
      if (prevUrl === undefined) delete process.env.MINIAPP_URL;
      else process.env.MINIAPP_URL = prevUrl;
    }
  });
});
