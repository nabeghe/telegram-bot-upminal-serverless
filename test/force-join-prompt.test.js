import { describe, it, expect, vi } from 'vitest';
import { ForceJoinService, matchesRole } from '../src/uploader/ForceJoinService.js';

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

  it('builds a manager bot sponsor force-join prompt with mgr:fj:verify button', () => {
    const svc = new ForceJoinService();
    const payload = svc.buildManagerPromptPayload({
      channels: [{ id: 1, title: 'Main Sponsor', inviteLink: 'https://t.me/main_sponsor' }],
      platformSettings: { sponsorMessageFa: '', sponsorMessageEn: '' },
      lang: 'fa',
    });

    expect(payload.parse_mode).toBe('HTML');
    expect(payload.reply_markup.inline_keyboard).toHaveLength(2);
    expect(payload.reply_markup.inline_keyboard[1][0]).toEqual({
      text: '✅ عضو شدم / بررسی مجدد',
      callback_data: 'mgr:fj:verify',
      style: 'success',
    });
  });

  it('matches applyOn scopes across manager, uploader, relay, both, and all', () => {
    expect(matchesRole('all', 'manager')).toBe(true);
    expect(matchesRole('all', 'uploader')).toBe(true);
    expect(matchesRole('all', 'relay')).toBe(true);

    expect(matchesRole('manager', 'manager')).toBe(true);
    expect(matchesRole('manager', 'uploader')).toBe(false);
    expect(matchesRole('manager', 'relay')).toBe(false);

    expect(matchesRole('both', 'manager')).toBe(false);
    expect(matchesRole('both', 'uploader')).toBe(true);
    expect(matchesRole('both', 'relay')).toBe(true);
  });

  it('exempts bot owner/admins from per-bot force-join and platform admins from all force-join', async () => {
    const svc = new ForceJoinService();
    const checkGlobalSpy = vi
      .spyOn(svc, '_checkGlobalSponsors')
      .mockResolvedValue({ passed: false, channels: [{ id: 1 }] });
    const checkBotSpy = vi
      .spyOn(svc, '_checkBotChannels')
      .mockResolvedValue({ passed: false, channels: [{ id: 2 }] });

    // Platform admin bypasses both global & per-bot checks
    const platformAdminRes = await svc.checkAll({
      bot: { botId: 10, ownerUserId: 999 },
      botSettings: {},
      platformSettings: { sponsorForceJoinEnabled: true },
      client: {},
      userId: 1,
      isBotAdmin: false,
      isPlatformAdmin: true,
    });
    expect(platformAdminRes.passed).toBe(true);
    expect(checkGlobalSpy).not.toHaveBeenCalled();
    expect(checkBotSpy).not.toHaveBeenCalled();

    // Bot admin bypasses per-bot force-join
    checkGlobalSpy.mockResolvedValueOnce({ passed: true, channels: [] });
    const botAdminRes = await svc.checkAll({
      bot: { botId: 10, ownerUserId: 500 },
      botSettings: {},
      platformSettings: { sponsorForceJoinEnabled: true },
      client: {},
      userId: 500,
      isBotAdmin: true,
      isPlatformAdmin: false,
    });
    expect(botAdminRes.passed).toBe(true);
    expect(checkBotSpy).not.toHaveBeenCalled();

    // Manager bot exempts platform admins
    const mgrAdminRes = await svc.checkManagerSponsors({
      platformSettings: { sponsorForceJoinEnabled: true },
      userId: 1,
      isAdmin: true,
    });
    expect(mgrAdminRes.passed).toBe(true);
  });
});
