import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv } from 'sdk';
import { platformAdmins, platformSettings, botFiles, botFileVaultMessages } from '../tgcloud/schema.js';
import adminEndpoint from '../src/endpoints/admin.js';
import { platformSettingsService } from '../src/core/settings/PlatformSettings.js';
import { fileDeliveryService } from '../src/uploader/FileDeliveryService.js';

describe('Security & Reliability Regression Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPERADMIN_ID = '96521356';
    process.env.FACTORY_RESET_PASSWORD = 'SuperSecretTestPass!2026';
  });

  it('blocks DB-level superadmin from Root-SuperAdmin-only actions (upsertAdmin, removeAdmin, factoryReset)', async () => {
    db.update.mockImplementation(() => ({
      set: () => ({
        where: () => ({
          run: async () => {},
        }),
      }),
    }));

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () =>
            table === platformAdmins
              ? { userId: 777777, role: 'superadmin', label: 'DB Super', permissions: ['*'] }
              : null,
        }),
      }),
    }));

    const ctx = { initData: { user: { id: 777777 } } };

    await expect(
      adminEndpoint({ action: 'upsertAdmin', payload: { userId: 888888, role: 'admin' } }, ctx),
    ).rejects.toThrow(/root superadmins/i);

    await expect(
      adminEndpoint({ action: 'removeAdmin', payload: { userId: 888888 } }, ctx),
    ).rejects.toThrow(/root superadmins/i);

    await expect(
      adminEndpoint(
        { action: 'factoryReset', payload: { confirmPhrase: 'RESET', password: 'SuperSecretTestPass!2026' } },
        ctx,
      ),
    ).rejects.toThrow(/root superadmins/i);
  });

  it('rejects default placeholder FACTORY_RESET_PASSWORD and rate-limits failed attempts', async () => {
    const rootCtx = { initData: { user: { id: 96521356 } } };

    process.env.FACTORY_RESET_PASSWORD = 'change_me_to_a_strong_password';
    await expect(
      adminEndpoint(
        { action: 'factoryReset', payload: { confirmPhrase: 'RESET', password: 'change_me_to_a_strong_password' } },
        rootCtx,
      ),
    ).rejects.toThrow(/non-default password/i);

    process.env.FACTORY_RESET_PASSWORD = 'RealStrongPassword#99';
    kv.get.mockResolvedValue(5);
    await expect(
      adminEndpoint(
        { action: 'factoryReset', payload: { confirmPhrase: 'RESET', password: 'wrong' } },
        rootCtx,
      ),
    ).rejects.toThrow(/too many failed/i);
  });

  it('clamps invalid numeric PlatformSettings values and skips NaN', async () => {
    const persisted = {};
    db.insert.mockImplementation(() => ({
      values: (v) => ({
        onConflictDoUpdate: () => ({
          run: async () => {
            persisted[v.key] = v.value;
          },
        }),
      }),
    }));
    db.update.mockImplementation(() => ({
      set: () => ({
        where: () => ({
          run: async () => {},
        }),
      }),
    }));

    db.select.mockImplementation(() => ({
      from: (table) => ({
        all: async () =>
          table === platformSettings
            ? Object.entries(persisted).map(([key, value]) => ({ key, value }))
            : [],
      }),
    }));

    const res = await platformSettingsService.setMany({
      pollIntervalSeconds: 0,
      rateLimitPerMinute: -5,
      maxVaultsPerBot: 'not-a-number',
      defaultAutoDeleteSeconds: 0,
    });

    expect(persisted.pollIntervalSeconds).toBe(1);
    expect(persisted.rateLimitPerMinute).toBe(1);
    expect(persisted.maxVaultsPerBot).toBeUndefined();
    expect(persisted.defaultAutoDeleteSeconds).toBe(0);
    expect(res.pollIntervalSeconds).toBe(1);
  });

  it('escapes HTML special characters in plain-text file captions during delivery', async () => {
    const fileRow = {
      id: 42,
      botId: 1001,
      secret: 'f-htmltest',
      fileName: 'code.cpp',
      caption: 'C++ <iostream> & <3',
      isActive: true,
      downloadCount: 0,
      deleteAfterSeconds: 0,
    };
    const copyRow = {
      id: 7,
      fileId: 42,
      botId: 1001,
      vaultChatId: -100999,
      messageId: 55,
      sortOrder: 0,
      isHealthy: true,
    };

    db.update.mockImplementation(() => ({
      set: () => ({
        where: () => ({
          run: async () => {},
        }),
      }),
    }));

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () => (table === botFiles ? fileRow : null),
          orderBy: () => ({
            all: async () => (table === botFileVaultMessages ? [copyRow] : []),
          }),
        }),
      }),
    }));

    const client = {
      copyMessage: vi.fn().mockResolvedValue({ message_id: 999 }),
      sendMessage: vi.fn().mockResolvedValue({ message_id: 1000 }),
    };

    const result = await fileDeliveryService.deliver({
      bot: { botId: 1001, ownerUserId: 1 },
      botSettings: { autoDeleteSeconds: 0, protectContent: false },
      client,
      chatId: 555,
      secret: 'f-htmltest',
      lang: 'en',
    });

    expect(result.delivered).toBe(true);
    expect(client.copyMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        caption: 'C++ &lt;iostream&gt; &amp; &lt;3',
        parse_mode: 'HTML',
      }),
    );
  });
});
