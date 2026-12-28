import { describe, it, expect } from 'vitest';
import { ForceJoinService } from '../src/uploader/ForceJoinService.js';

describe('ForceJoinService Prompt Builder', () => {
  it('builds a rich sponsor force-join prompt with URL buttons and styled verify button', () => {
    const svc = new ForceJoinService();
    const payload = svc.buildPromptPayload({
      type: 'sponsor',
      channels: [
        { id: 1, title: 'Sponsor One', inviteLink: 'https://t.me/sponsor_one' },
        { id: 2, title: 'Sponsor Two', inviteLink: 'https://t.me/sponsor_two' },
      ],
      secret: 'f-abc123456789',
      userName: 'Reza',
      bot: { username: 'my_up_bot' },
      botSettings: {},
      platformSettings: { sponsorMessageFa: '', sponsorMessageEn: '' },
      lang: 'fa',
    });

    expect(payload.parse_mode).toBe('HTML');
    expect(payload.reply_markup.inline_keyboard).toHaveLength(3);
    expect(payload.reply_markup.inline_keyboard[0][0]).toEqual({
      text: '📢 Sponsor One',
      url: 'https://t.me/sponsor_one',
      style: 'primary',
    });
    expect(payload.reply_markup.inline_keyboard[2][0]).toEqual({
      text: '✅ عضو شدم / دریافت فایل',
      callback_data: 'verify:f-abc123456789',
      style: 'success',
    });
  });
});
