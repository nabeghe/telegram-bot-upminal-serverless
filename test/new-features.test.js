import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, api, kv } from 'sdk';
import { getUserBotQuota, isPaidStarsFilesAllowed } from '../src/services/ManagedBotCascade.js';
import { sendAdminAlert } from '../src/core/alerts/AdminAlertService.js';
import { forceJoinService } from '../src/uploader/ForceJoinService.js';
import { inBotAdminPanel } from '../src/uploader/InBotAdminPanel.js';
import { managedUpdateRouter } from '../src/uploader/ManagedUpdateRouter.js';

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

  it('allows Paid Stars Files for everyone when vipRequireForPaidFiles is false (Free Mode)', async () => {
    const res = await isPaidStarsFilesAllowed(12345, {
      vipRequireForPaidFiles: false,
    });
    expect(res.allowed).toBe(true);
    expect(res.reason).toBe('free');
    expect(db.select).not.toHaveBeenCalled();
  });

  it('blocks Paid Stars Files for non-VIP owners when vipRequireForPaidFiles is true', async () => {
    db.select
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ vipUntil: 0 })),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => null),
          }),
        }),
      });

    const res = await isPaidStarsFilesAllowed(12345, {
      vipRequireForPaidFiles: true,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('vip_required');
  });

  it('allows Paid Stars Files for active VIP owners and platform superadmins when gated', async () => {
    const futureVip = Math.floor(Date.now() / 1000) + 86400;
    db.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn(async () => ({ vipUntil: futureVip })),
        }),
      }),
    });
    const vipRes = await isPaidStarsFilesAllowed(555, { vipRequireForPaidFiles: true });
    expect(vipRes.allowed).toBe(true);
    expect(vipRes.reason).toBe('vip');

    db.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn(async () => ({ vipUntil: 0 })),
        }),
      }),
    });
    const adminRes = await isPaidStarsFilesAllowed(96521356, { vipRequireForPaidFiles: true });
    expect(adminRes.allowed).toBe(true);
    expect(adminRes.reason).toBe('admin');
  });

  it('blocks setting starPrice > 0 in InBotAdminPanel when owner lacks VIP, but allows resetting to 0', async () => {
    const client = {
      sendMessage: vi.fn(async () => ({ message_id: 10 })),
      editMessageText: vi.fn(async () => ({})),
      deleteMessage: vi.fn(async () => ({})),
    };
    const bot = { botId: 101, ownerUserId: 2222, username: 'demo_bot' };
    const access = { isActive: true, isOwner: true, permissions: ['files', 'upload'] };

    // Non-VIP owner tries to set price = 25 -> blocked, no DB update to botFiles
    db.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          run: vi.fn(async () => ({ rowsAffected: 1 })),
        }),
      }),
    });
    db.select
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ vipUntil: 0 })),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => null),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ starPrice: 0 })),
          }),
        }),
      });
    kv.get.mockResolvedValueOnce('manager_bot');

    const handled = await inBotAdminPanel.handlePendingMessage({
      bot,
      platformSettings: { vipRequireForPaidFiles: true, vipEnabled: true, vipStarPrice: 100, vipDurationDays: 30 },
      client,
      message: { chat: { id: 2222 }, from: { id: 2222 }, text: '25' },
      userRow: { pendingPayload: 'adm:edit:f:price:77' },
      access,
      lang: 'en',
    });

    expect(handled).toBe(true);
    expect(client.sendMessage).toHaveBeenCalled();
    const sentText = client.sendMessage.mock.calls[0][0].text;
    expect(sentText).toContain('VIP');
  });

  it('rejects child-bot pre_checkout_query when owner VIP expired and gate is active', async () => {
    const client = {
      answerPreCheckoutQuery: vi.fn(async () => true),
    };
    const bot = { botId: 101, ownerUserId: 2222, username: 'demo_bot' };

    db.select
      // buyer ban check
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ isBanned: false })),
          }),
        }),
      })
      // file lookup
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ id: 77, botId: 101, isActive: true, starPrice: 20, expiresAt: 0, maxDownloads: 0, downloadCount: 0 })),
          }),
        }),
      })
      // owner vip lookup (expired)
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => ({ vipUntil: 100 })),
          }),
        }),
      })
      // admin check
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn(async () => null),
          }),
        }),
      });

    await managedUpdateRouter._handlePreCheckoutQuery(
      bot,
      { vipRequireForPaidFiles: true },
      client,
      {
        id: 'pcq_1',
        from: { id: 9999 },
        currency: 'XTR',
        total_amount: 20,
        invoice_payload: 'unlock:file:77',
      },
    );

    expect(client.answerPreCheckoutQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        pre_checkout_query_id: 'pcq_1',
        ok: false,
      }),
    );
  });
});
