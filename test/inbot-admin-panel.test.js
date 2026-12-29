import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv } from 'sdk';
import { botAdmins, botFiles, botBatches, managedBots } from '../tgcloud/schema.js';
import {
  resolveBotAdminAccess,
  hasBotPerm,
  extractSecretOrId,
  BOT_ADMIN_PERMISSIONS,
} from '../src/core/auth/BotAdminPermissions.js';
import { InBotAdminPanel } from '../src/uploader/InBotAdminPanel.js';
import { i18n } from '../src/core/i18n/I18n.js';

describe('BotAdminPermissions & InBotAdminPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('extractSecretOrId parses uploader links, relay links, raw secrets, and #IDs', () => {
    expect(extractSecretOrId('https://t.me/my_bot?start=f-abc123XYZ')).toEqual({
      type: 'file_secret',
      value: 'f-abc123XYZ',
    });
    expect(extractSecretOrId('https://t.me/my_relay_bot?start=b-pack_9988')).toEqual({
      type: 'batch_secret',
      value: 'b-pack_9988',
    });
    expect(extractSecretOrId('f-rawCode42')).toEqual({
      type: 'file_secret',
      value: 'f-rawCode42',
    });
    expect(extractSecretOrId('#77')).toEqual({ type: 'id', value: 77 });
    expect(extractSecretOrId('not-a-valid-code')).toBeNull();
  });

  it('grants owners all permissions and restricts sub-admins to their granted permissions', async () => {
    const bot = { botId: 10, ownerUserId: 100 };

    const ownerAccess = await resolveBotAdminAccess(bot, 100);
    expect(ownerAccess.isOwner).toBe(true);
    for (const p of BOT_ADMIN_PERMISSIONS) {
      expect(hasBotPerm(ownerAccess, p)).toBe(true);
    }

    db.select.mockReturnValue({
      from: () => ({
        where: () => ({
          get: async () => ({
            id: 1,
            botId: 10,
            userId: 200,
            canUpload: true,
            permissions: ['upload'],
          }),
        }),
      }),
    });

    const subAccess = await resolveBotAdminAccess(bot, 200);
    expect(subAccess.isOwner).toBe(false);
    expect(subAccess.isActive).toBe(true);
    expect(hasBotPerm(subAccess, 'upload')).toBe(true);
    expect(hasBotPerm(subAccess, 'files')).toBe(false);
    expect(hasBotPerm(subAccess, 'admins')).toBe(false);
  });

  it('renders permission-filtered home menu (upload-only sub-admin does not see Files or Admins)', async () => {
    const panel = new InBotAdminPanel();
    const sendMessage = vi.fn(async () => ({ message_id: 1 }));

    await panel.renderHome({
      bot: { botId: 10, username: 'test_bot', ownerUserId: 100 },
      client: { sendMessage },
      chatId: 200,
      lang: 'en',
      access: { isOwner: false, isAdmin: true, isActive: true, permissions: new Set(['upload']) },
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    const allCb = sendMessage.mock.calls[0][0].reply_markup.inline_keyboard
      .flat()
      .map((b) => b.callback_data);
    expect(allCb).toContain('adm:wiz:start');
    expect(allCb).toContain('batch:start');
    expect(allCb).not.toContain('adm:files:f:0');
    expect(allCb).not.toContain('adm:admins:0');
  });

  it('finds a file via pasted Relay Bot link in Search by Link flow and opens management card', async () => {
    const panel = new InBotAdminPanel();
    const fileRow = {
      id: 42,
      botId: 10,
      secret: 'f-relayMatch99',
      mediaType: 'document',
      fileName: 'guide.pdf',
      downloadCount: 7,
      isActive: true,
      password: null,
      maxDownloads: null,
      expiresAt: null,
      deleteAfterSeconds: null,
      protectContent: null,
    };

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () => {
            if (table === botFiles) return fileRow;
            if (table === managedBots) return null;
            return null;
          },
        }),
      }),
    }));
    db.update.mockReturnValue({ set: () => ({ where: () => ({ run: async () => ({}) }) }) });

    const sendMessage = vi.fn(async () => ({ message_id: 55 }));
    const handled = await panel.handlePendingMessage({
      bot: { botId: 10, username: 'uploader_bot', ownerUserId: 100 },
      platformSettings: {},
      client: { sendMessage },
      message: {
        chat: { id: 100, type: 'private' },
        from: { id: 100 },
        text: 'https://t.me/my_relay_bot?start=f-relayMatch99',
      },
      userRow: { pendingPayload: 'adm:search' },
      access: { isOwner: true, isAdmin: true, isActive: true, permissions: new Set(BOT_ADMIN_PERMISSIONS) },
      lang: 'en',
    });

    expect(handled).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][0].text).toContain('guide.pdf');
    const cbs = sendMessage.mock.calls[0][0].reply_markup.inline_keyboard
      .flat()
      .map((b) => b.callback_data || b.copy_text?.text);
    expect(cbs.some((c) => c && c.includes('f-relayMatch99'))).toBe(true);
    expect(cbs).toContain('adm:file:del:42');
  });

  it('publishes Guided Upload Wizard settings onto bot_files and clears kv state', async () => {
    const panel = new InBotAdminPanel();
    const updatedPatches = [];

    db.update.mockReturnValue({
      set: (patch) => {
        updatedPatches.push(patch);
        return { where: () => ({ run: async () => ({}) }) };
      },
    });
    db.select.mockReturnValue({
      from: () => ({ where: () => ({ get: async () => null }) }),
    });

    const wizState = {
      step: 'confirm',
      targetType: 'file',
      targetId: 88,
      fileName: 'secret.zip',
      fileCount: 1,
      secret: 'f-wiz88',
      caption: 'VIP Pack',
      password: '123',
      maxDownloads: 5,
      expiresAt: 1999999999,
      expiresHours: 24,
      deleteAfterSeconds: 60,
      protectContent: true,
    };
    kv.get.mockResolvedValueOnce(wizState);
    kv.delete.mockResolvedValueOnce(true);

    const editMessageText = vi.fn(async () => ({}));
    const answerCallbackQuery = vi.fn(async () => ({}));

    await panel.handleCallback({
      bot: { botId: 10, username: 'uploader_bot', ownerUserId: 100 },
      client: { editMessageText, answerCallbackQuery },
      callbackQuery: {
        id: 'cb1',
        data: 'adm:wiz:publish',
        message: { chat: { id: 100 }, message_id: 99 },
      },
      access: { isOwner: true, isAdmin: true, isActive: true, permissions: new Set(BOT_ADMIN_PERMISSIONS) },
      lang: 'en',
    });

    const filePatch = updatedPatches.find((p) => p.password === '123');
    expect(filePatch).toBeTruthy();
    expect(filePatch.caption).toBe('VIP Pack');
    expect(filePatch.maxDownloads).toBe(5);
    expect(filePatch.deleteAfterSeconds).toBe(60);
    expect(filePatch.protectContent).toBe(true);
    expect(filePatch.isActive).toBe(true);
    expect(kv.delete).toHaveBeenCalledWith('wiz:10:100');
    expect(editMessageText.mock.calls[0][0].text).toContain('f-wiz88');
  });

  it('toggles a sub-admin permission visually via adm:admins:perm callback', async () => {
    const panel = new InBotAdminPanel();
    let storedPerms = ['upload', 'files'];

    db.select.mockReturnValue({
      from: () => ({
        where: () => ({
          get: async () => ({
            id: 7,
            botId: 10,
            userId: 300,
            label: 'Sara',
            canUpload: true,
            permissions: storedPerms,
          }),
        }),
      }),
    });
    db.update.mockReturnValue({
      set: (patch) => {
        if (patch.permissions) storedPerms = patch.permissions;
        return { where: () => ({ run: async () => ({}) }) };
      },
    });

    const editMessageText = vi.fn(async () => ({}));
    const answerCallbackQuery = vi.fn(async () => ({}));

    await panel.handleCallback({
      bot: { botId: 10, username: 'uploader_bot', ownerUserId: 100 },
      client: { editMessageText, answerCallbackQuery },
      callbackQuery: {
        id: 'cb2',
        data: 'adm:admins:perm:7:delete_files',
        message: { chat: { id: 100 }, message_id: 101 },
      },
      access: { isOwner: true, isAdmin: true, isActive: true, permissions: new Set(BOT_ADMIN_PERMISSIONS) },
      lang: 'en',
    });

    expect(storedPerms).toContain('delete_files');
    expect(editMessageText).toHaveBeenCalledTimes(1);
  });

  it('shows Force-Join and Global Settings on owner Home menu and handles 10-60s auto-delete + protectContent toggles', async () => {
    const panel = new InBotAdminPanel();
    const sendMessage = vi.fn(async () => ({ message_id: 1 }));
    const ownerAccess = {
      isOwner: true,
      isAdmin: true,
      isActive: true,
      permissions: new Set(BOT_ADMIN_PERMISSIONS),
    };

    await panel.renderHome({
      bot: { botId: 10, username: 'test_bot', ownerUserId: 100 },
      client: { sendMessage },
      chatId: 100,
      lang: 'fa',
      access: ownerAccess,
    });

    const homeCbs = sendMessage.mock.calls[0][0].reply_markup.inline_keyboard
      .flat()
      .map((b) => b.callback_data);
    expect(homeCbs).toContain('adm:fj:list');
    expect(homeCbs).toContain('adm:settings');

    // Test setting 45s auto-delete and toggling global protectContent
    let storedSettings = { autoDeleteSeconds: 0, protectContent: false };
    db.select.mockReturnValue({
      from: () => ({
        where: () => ({
          get: async () => ({ botId: 10, username: 'test_bot', settings: storedSettings }),
        }),
        all: async () => [],
      }),
    });
    db.update.mockReturnValue({
      set: (patch) => {
        if (patch.settings) storedSettings = patch.settings;
        return { where: () => ({ run: async () => ({}) }) };
      },
    });

    const editMessageText = vi.fn(async () => ({}));
    const answerCallbackQuery = vi.fn(async () => ({}));
    const botObj = { botId: 10, username: 'test_bot', ownerUserId: 100, settings: storedSettings };

    await panel.handleCallback({
      bot: botObj,
      client: { editMessageText, answerCallbackQuery },
      callbackQuery: { id: 'cb3', data: 'adm:settings:set_del:45', message: { chat: { id: 100 }, message_id: 20 } },
      access: ownerAccess,
      lang: 'fa',
    });
    expect(storedSettings.autoDeleteSeconds).toBe(45);

    await panel.handleCallback({
      bot: botObj,
      client: { editMessageText, answerCallbackQuery },
      callbackQuery: { id: 'cb4', data: 'adm:settings:toggle_protect', message: { chat: { id: 100 }, message_id: 20 } },
      access: ownerAccess,
      lang: 'fa',
    });
    expect(storedSettings.protectContent).toBe(true);
  });

  it('mentions @ShowChatIdBot in admin-add prompts for both fa and en locales', () => {
    expect(i18n.t('manager:bot_admins.ask_user_id', {}, 'fa')).toContain('@ShowChatIdBot');
    expect(i18n.t('manager:bot_admins.ask_user_id', {}, 'en')).toContain('@ShowChatIdBot');
    expect(i18n.t('manager:force_join.ask_chat', { username: 'b' }, 'fa')).toContain('@ShowChatIdBot');
    expect(i18n.t('manager:force_join.ask_chat', { username: 'b' }, 'en')).toContain('@ShowChatIdBot');
  });
});
