import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv } from 'sdk';
import {
  botVaultChannels,
  botFiles,
  botBatches,
  botFileVaultMessages,
  managedBots,
} from '../tgcloud/schema.js';
import { UploadHandler } from '../src/uploader/UploadHandler.js';
import { FileDeliveryService } from '../src/uploader/FileDeliveryService.js';

function createMockDb({ vaults = [], batches = [], files = [], vaultMessages = [] } = {}) {
  let nextFileId = 100;
  let nextBatchId = 500;
  const fileStore = new Map(files.map((f) => [f.id, { ...f }]));
  const batchStore = new Map(batches.map((b) => [b.id, { ...b }]));
  const vaultMsgStore = [...vaultMessages];

  db.select.mockImplementation(() => ({
    from: (table) => ({
      where: () => ({
        orderBy: () => ({
          all: async () => {
            if (table === botVaultChannels) return vaults;
            if (table === botFileVaultMessages) return vaultMsgStore;
            return [];
          },
        }),
        get: async () => {
          if (table === botBatches) return Array.from(batchStore.values())[0] || null;
          if (table === botFiles) return Array.from(fileStore.values())[0] || null;
          if (table === managedBots) return null;
          return null;
        },
        all: async () => {
          if (table === botVaultChannels) return vaults;
          if (table === botFileVaultMessages) return vaultMsgStore;
          return [];
        },
      }),
    }),
  }));

  db.insert.mockImplementation((table) => ({
    values: (vals) => ({
      returning: async () => {
        if (table === botFiles) {
          const id = ++nextFileId;
          const row = { id, ...vals };
          fileStore.set(id, row);
          return [{ id }];
        }
        if (table === botBatches) {
          const id = ++nextBatchId;
          const row = { id, ...vals };
          batchStore.set(id, row);
          return [{ id, secret: row.secret }];
        }
        return [];
      },
      run: async () => {
        if (table === botFileVaultMessages) {
          const rows = Array.isArray(vals) ? vals : [vals];
          for (const r of rows) vaultMsgStore.push({ id: vaultMsgStore.length + 1, ...r });
        }
        return { rowsAffected: 1 };
      },
    }),
  }));

  db.update.mockImplementation((table) => ({
    set: (patch) => ({
      where: () => ({
        run: async () => {
          if (table === botBatches) {
            const first = Array.from(batchStore.values())[0];
            if (first) Object.assign(first, patch);
          }
          if (table === botFiles) {
            const first = Array.from(fileStore.values())[0];
            if (first) Object.assign(first, patch);
          }
          return { rowsAffected: 1 };
        },
      }),
    }),
  }));

  return { fileStore, batchStore, vaultMsgStore };
}

describe('Vault-Free Default Storage (PV-as-Default Vault)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads a single file with 0 vaults using uploader PV message without calling forwardMessage', async () => {
    const { fileStore, vaultMsgStore } = createMockDb({ vaults: [] });
    const client = {
      forwardMessage: vi.fn(),
      sendMessage: vi.fn(async () => ({ message_id: 700 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    const ok = await handler.handle({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      botSettings: { messages: {} },
      platformSettings: {},
      client,
      lang: 'en',
      message: {
        message_id: 42,
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        document: { file_name: 'report.pdf' },
      },
    });

    expect(ok).toBe(true);
    expect(client.forwardMessage).not.toHaveBeenCalled();
    expect(fileStore.size).toBe(1);

    const savedFile = Array.from(fileStore.values())[0];
    expect(savedFile.vaultStatus).toBe('healthy');
    expect(vaultMsgStore).toHaveLength(1);
    expect(vaultMsgStore[0]).toMatchObject({
      fileId: savedFile.id,
      vaultChatId: 10,
      messageId: 42,
      sortOrder: 0,
      isHealthy: true,
    });

    expect(client.editMessageText).toHaveBeenCalledTimes(1);
    const successText = client.editMessageText.mock.calls[0][0].text;
    expect(successText).toContain('Bot PV (Default)');
    expect(successText).toContain(savedFile.secret);
  });

  it('replicates to backup vaults AND appends PV message as resilient fallback copy', async () => {
    const { fileStore, vaultMsgStore } = createMockDb({
      vaults: [
        { chatId: -1001, isActive: true },
        { chatId: -1002, isActive: true },
      ],
    });
    let fwdSeq = 900;
    const client = {
      forwardMessage: vi.fn(async () => ({ message_id: ++fwdSeq })),
      sendMessage: vi.fn(async () => ({ message_id: 701 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    await handler.handle({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      botSettings: { messages: {} },
      platformSettings: {},
      client,
      lang: 'en',
      message: {
        message_id: 55,
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: 'ph1' }],
      },
    });

    expect(client.forwardMessage).toHaveBeenCalledTimes(2);
    const savedFile = Array.from(fileStore.values())[0];
    expect(savedFile.vaultStatus).toBe('healthy');
    expect(vaultMsgStore).toHaveLength(3);
    expect(vaultMsgStore.map((m) => [m.vaultChatId, m.messageId, m.sortOrder])).toEqual([
      [-1001, 901, 0],
      [-1002, 902, 1],
      [10, 55, 2],
    ]);
    expect(client.editMessageText.mock.calls[0][0].text).toContain('PV + 2 backup vault(s)');
  });

  it('still succeeds via PV fallback (marked degraded) even when all backup vault forwards fail', async () => {
    const { fileStore, vaultMsgStore } = createMockDb({
      vaults: [{ chatId: -1009, isActive: true }],
    });
    const client = {
      forwardMessage: vi.fn(async () => {
        throw new Error('Forbidden: bot is not a member');
      }),
      sendMessage: vi.fn(async () => ({ message_id: 702 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    await handler.handle({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      botSettings: { messages: {} },
      platformSettings: {},
      client,
      lang: 'fa',
      message: {
        message_id: 77,
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        video: { file_name: 'clip.mp4' },
      },
    });

    expect(fileStore.size).toBe(1);
    const savedFile = Array.from(fileStore.values())[0];
    expect(savedFile.vaultStatus).toBe('degraded');
    expect(vaultMsgStore).toHaveLength(1);
    expect(vaultMsgStore[0]).toMatchObject({ vaultChatId: 10, messageId: 77, sortOrder: 0 });
    expect(client.editMessageText.mock.calls[0][0].text).toContain(savedFile.secret);
  });

  it('supports gallery auto-pack and Guided Upload Wizard with 0 vaults', async () => {
    const { batchStore, vaultMsgStore } = createMockDb({ vaults: [] });
    kv.get.mockResolvedValue(null);
    kv.set.mockResolvedValue(true);

    const client = {
      forwardMessage: vi.fn(),
      sendMessage: vi.fn(async () => ({ message_id: 800 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    await handler.handleMediaGroup({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      botSettings: { messages: {} },
      platformSettings: { maxBatchFiles: 20 },
      client,
      lang: 'en',
      batchId: null,
      messages: [11, 12].map((id) => ({
        message_id: id,
        media_group_id: 'mg-pv',
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: `p-${id}` }],
      })),
    });

    expect(client.forwardMessage).not.toHaveBeenCalled();
    expect(batchStore.size).toBe(1);
    expect(vaultMsgStore.map((m) => [m.vaultChatId, m.messageId])).toEqual([
      [10, 11],
      [10, 12],
    ]);

    const draft = await handler.uploadDraftForWizard({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      platformSettings: {},
      client,
      lang: 'en',
      messages: [
        {
          message_id: 99,
          chat: { id: 10, type: 'private' },
          from: { id: 10 },
          document: { file_name: 'wizard.zip' },
        },
      ],
    });

    expect(draft).toMatchObject({
      targetType: 'file',
      fileName: 'wizard.zip',
      fileCount: 1,
    });
    expect(client.forwardMessage).not.toHaveBeenCalled();
  });

  it('delivers files stored in uploader PV via copyMessage', async () => {
    createMockDb({
      files: [
        {
          id: 501,
          botId: 1,
          secret: 'f-pvtest123',
          fileName: 'guide.pdf',
          caption: null,
          isActive: true,
          downloadCount: 0,
        },
      ],
      vaultMessages: [
        {
          id: 1,
          fileId: 501,
          botId: 1,
          vaultChatId: 10,
          messageId: 42,
          sortOrder: 0,
          isHealthy: true,
        },
      ],
    });

    const client = {
      copyMessage: vi.fn(async () => ({ message_id: 9001 })),
      sendMessage: vi.fn(async () => ({ message_id: 9002 })),
    };

    const delivery = new FileDeliveryService();
    const res = await delivery.deliver({
      bot: { botId: 1, ownerUserId: 10, username: 'pv_uploader_bot' },
      botSettings: { autoDeleteSeconds: 0, protectContent: false, messages: {} },
      client,
      chatId: 999,
      secret: 'f-pvtest123',
      lang: 'en',
    });

    expect(res).toMatchObject({ delivered: true, fileId: 501, messageId: 9001 });
    expect(client.copyMessage).toHaveBeenCalledWith({
      chat_id: 999,
      from_chat_id: 10,
      message_id: 42,
    });
  });
});
