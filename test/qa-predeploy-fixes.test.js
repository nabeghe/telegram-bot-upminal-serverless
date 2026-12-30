import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv, tasks } from 'sdk';
import checkBotsHealth from '../src/tasks/checkBotsHealth.js';
import adminEndpoint from '../src/endpoints/admin.js';
import { inBotAdminPanel } from '../src/uploader/InBotAdminPanel.js';
import { detectMedia } from '../src/uploader/UploadHandler.js';
import { platformSettingsService } from '../src/core/settings/PlatformSettings.js';
import { i18n } from '../src/core/i18n/I18n.js';

function makeSelectChain(getResult = null, allResult = []) {
  const chain = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    offset: vi.fn(() => chain),
    get: vi.fn(async () => getResult),
    all: vi.fn(async () => allResult),
  };
  return chain;
}

function makeMutationChain(runResult = { rowsAffected: 1 }) {
  const chain = {
    set: vi.fn(() => chain),
    values: vi.fn(() => chain),
    where: vi.fn(() => chain),
    onConflictDoUpdate: vi.fn(() => chain),
    onConflictDoNothing: vi.fn(() => chain),
    returning: vi.fn(async () => []),
    run: vi.fn(async () => runResult),
  };
  return chain;
}

describe('Pre-Deploy QA Regression Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('C1: checkBotsHealth stores healthcheck:last_run without exceeding 30-day KV TTL', async () => {
    kv.get.mockResolvedValue(null);
    kv.add.mockResolvedValue(true);
    db.select
      .mockImplementationOnce(() => makeSelectChain(null, [])) // platform_settings
      .mockImplementationOnce(() => makeSelectChain(null, [])); // managed_bots batch (empty)

    await checkBotsHealth({ force: true });

    const setCall = kv.set.mock.calls.find(([k]) => k === 'healthcheck:last_run');
    expect(setCall).toBeTruthy();
    const opts = setCall[2];
    if (opts && opts.ttl !== undefined) {
      expect(opts.ttl).toBeLessThanOrEqual(2592000);
    }
  });

  it('C2: InBotAdminPanel adm:admins:del and adm:fj:del render confirmation without crashing', async () => {
    const client = {
      editMessageText: vi.fn(async () => ({ message_id: 10 })),
      sendMessage: vi.fn(async () => ({ message_id: 10 })),
      deleteMessage: vi.fn(async () => true),
      answerCallbackQuery: vi.fn(async () => true),
    };
    const bot = { botId: 100, ownerUserId: 1, username: 'my_bot' };
    const ownerAccess = { isOwner: true, isAdmin: true, isActive: true, permissions: new Set(['admins', 'force_join']) };

    // Test adm:admins:del
    db.select.mockImplementationOnce(() => makeSelectChain({ id: 5, botId: 100, userId: 222, label: 'Sub', permissions: ['upload'] }));
    await expect(
      inBotAdminPanel.handleCallback({
        bot,
        client,
        callbackQuery: { id: 'cb1', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 10 }, data: 'adm:admins:del:5' },
        access: ownerAccess,
        lang: 'en',
      }),
    ).resolves.toBe(true);
    expect(client.editMessageText).toHaveBeenCalled();

    // Test adm:fj:del
    db.select.mockImplementationOnce(() => makeSelectChain({ id: 9, botId: 100, chatId: -1001, title: 'MyCh' }));
    await expect(
      inBotAdminPanel.handleCallback({
        bot,
        client,
        callbackQuery: { id: 'cb2', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 10 }, data: 'adm:fj:del:9' },
        access: ownerAccess,
        lang: 'en',
      }),
    ).resolves.toBe(true);
  });

  it('C3: toggleUserBan works for non-root sub-admin without throwing getAdmin TypeError', async () => {
    process.env.SUPERADMIN_ID = '999999';
    db.select
      .mockImplementationOnce(() => makeSelectChain({ userId: 500, role: 'admin', permissions: ['users.ban'] })) // caller getAdminProfile
      .mockImplementationOnce(() => makeSelectChain({ userId: 500, role: 'admin', permissions: ['users.ban'] })) // requirePerm
      .mockImplementationOnce(() => makeSelectChain(null)) // target getAdminProfile (not an admin)
      .mockImplementationOnce(() => makeSelectChain({ chatId: 777, isBanned: false })); // target user row
    db.update.mockImplementation(() => makeMutationChain());

    const res = await adminEndpoint(
      { action: 'toggleUserBan', payload: { chatId: 777 } },
      { initData: { user: { id: 500 } } },
    );
    expect(res).toEqual({ chatId: 777, isBanned: true });
  });

  it('C6: bootstrap succeeds for sub-admin without dashboard.view', async () => {
    process.env.SUPERADMIN_ID = '999999';
    db.select
      .mockImplementationOnce(() => makeSelectChain({ userId: 501, role: 'admin', permissions: ['sponsor.manage'] })) // getAdminProfile
      .mockImplementationOnce(() => makeSelectChain({ userId: 501, role: 'admin', permissions: ['sponsor.manage'] })) // hasPermission(dashboard.view)
      .mockImplementationOnce(() => makeSelectChain({ userId: 501, role: 'admin', permissions: ['sponsor.manage'] })) // hasPermission(settings.manage)
      .mockImplementationOnce(() => makeSelectChain({ languageCode: 'fa' })) // callerChat
      .mockImplementationOnce(() => makeSelectChain({ value: 'fa' })); // defaultLang

    const res = await adminEndpoint(
      { action: 'bootstrap' },
      { initData: { user: { id: 501 } } },
    );
    expect(res.admin.userId).toBe(501);
    expect(res.stats).toBeNull();
    expect(res.settings).toEqual({});
  });

  it('C8: PlatformSettings allows maxBatchFiles = 0 (unlimited)', async () => {
    db.insert.mockImplementation(() => makeMutationChain());
    db.select.mockImplementation(() => makeSelectChain(null, [{ key: 'maxBatchFiles', value: 0 }]));
    const updated = await platformSettingsService.setMany({ maxBatchFiles: 0 });
    expect(updated.maxBatchFiles).toBe(0);
  });

  it('H12: previously missing i18n keys resolve cleanly in both fa and en', () => {
    for (const lang of ['fa', 'en']) {
      expect(i18n.t('manager:create.disabled', {}, lang)).not.toBe('manager:create.disabled');
      expect(i18n.t('manager:bots.status_suspended', {}, lang)).not.toBe('manager:bots.status_suspended');
      expect(i18n.t('manager:force_join.limit_reached', { max: 5 }, lang)).toContain('5');
      expect(i18n.t('manager:bot_admins.btn_back_list', {}, lang)).not.toBe('manager:bot_admins.btn_back_list');
    }
  });

  it('L1: detectMedia classifies GIFs (animation + document) as animation', () => {
    const res = detectMedia({
      animation: { file_name: 'funny.gif' },
      document: { file_name: 'funny.gif' },
    });
    expect(res.type).toBe('animation');
  });
});
