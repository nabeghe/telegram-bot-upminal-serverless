import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, api, kv } from 'sdk';
import { getUserBotQuota } from '../src/services/ManagedBotCascade.js';
import { sendAdminAlert } from '../src/core/alerts/AdminAlertService.js';
import { forceJoinService } from '../src/uploader/ForceJoinService.js';

describe('New Platform Features (VIP, Alerts, Sponsor Schedule)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPERADMIN_ID = '96521356';
  });

  it('adds VIP bonus bot slots to quota when user has active VIP', async () => {
    const futureVip = Math.floor(Date.now() / 1000) + 86400 * 10;
    db.$count.mockResolvedValueOnce(2);
    db.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn(async () => ({ extraBotSlots: 0, vipUntil: futureVip })),
        }),
      }),
    });

    const quota = await getUserBotQuota(555, {
      freeBotsPerUser: 2,
      maxTotalBotsPerUser: 10,
      extraBotStarPrice: 50,
      vipEnabled: true,
      vipExtraBotSlots: 3,
      vipStarPrice: 100,
      vipDurationDays: 30,
    });

    expect(quota.isVip).toBe(true);
    expect(quota.vipBonusSlots).toBe(3);
    expect(quota.effectiveLimit).toBe(5);
    expect(quota.canCreate).toBe(true);
  });

  it('deduplicates smart admin alerts via KV cooldown', async () => {
    kv.add.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    api.sendMessage.mockResolvedValue({ message_id: 1 });

    const first = await sendAdminAlert({
      key: 'test_alert',
      title: 'Test Alert',
      lines: ['Something happened'],
      cooldownSec: 600,
      settings: { alertsEnabled: true },
    });
    const second = await sendAdminAlert({
      key: 'test_alert',
      title: 'Test Alert',
      lines: ['Something happened'],
      cooldownSec: 600,
      settings: { alertsEnabled: true },
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('exempts active VIP users from Global Sponsor Force-Join', async () => {
    const futureVip = Math.floor(Date.now() / 1000) + 3600;
    db.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn(async () => ({ vipUntil: futureVip })),
        }),
      }),
    });

    const res = await forceJoinService.checkManagerSponsors({
      platformSettings: {
        sponsorForceJoinEnabled: true,
        vipEnabled: true,
        vipSkipSponsor: true,
      },
      userId: 777,
      isAdmin: false,
    });

    expect(res.passed).toBe(true);
    expect(res.channels).toEqual([]);
  });
});
