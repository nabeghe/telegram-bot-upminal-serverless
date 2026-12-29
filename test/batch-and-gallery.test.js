import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv } from 'sdk';
import { botVaultChannels, botFiles, botBatches, botFileVaultMessages, managedBots } from '../tgcloud/schema.js';
import { UploadHandler, getMaxBatchFiles } from '../src/uploader/UploadHandler.js';

function createStatefulMockDb({ vaults = [{ chatId: -1001, isActive: true }], batches = [] } = {}) {
  let nextFileId = 100;
  let nextBatchId = 500;
  const batchStore = new Map(batches.map((b) => [b.id, { ...b }]));
  const insertedFiles = [];

  db.select.mockImplementation(() => ({
    from: (table) => ({
      where: () => ({
        orderBy: () => ({
          all: async () => (table === botVaultChannels ? vaults : []),
        }),
        get: async () => {
          if (table === botBatches) {
            return Array.from(batchStore.values())[0] || null;
          }
          if (table === managedBots) return null;
          return null;
        },
        all: async () => (table === botVaultChannels ? vaults : []),
      }),
    }),
  }));

  db.insert.mockImplementation((table) => ({
    values: (vals) => ({
      returning: async () => {
        if (table === botFiles) {
          const id = ++nextFileId;
          insertedFiles.push({ id, ...vals });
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
        if (table === botFileVaultMessages) return { rowsAffected: 1 };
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
          return { rowsAffected: 1 };
        },
      }),
    }),
  }));

  return { batchStore, insertedFiles };
}

describe('Batch Capacity & Smart Gallery (media_group_id) Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('parses maxBatchFiles correctly with default 20 and 0 = unlimited', () => {
    expect(getMaxBatchFiles(undefined)).toBe(20);
    expect(getMaxBatchFiles({})).toBe(20);
    expect(getMaxBatchFiles({ maxBatchFiles: 12 })).toBe(12);
    expect(getMaxBatchFiles({ maxBatchFiles: 0 })).toBe(0);
    expect(getMaxBatchFiles({ maxBatchFiles: -5 })).toBe(0);
  });

  it('enforces maxBatchFiles cap before forwarding to vaults in /batch mode', async () => {
    createStatefulMockDb({
      batches: [{ id: 10, botId: 1, secret: 'b-existing', fileIds: [1, 2, 3], isActive: false }],
    });

    const client = {
      forwardMessage: vi.fn(async () => ({ message_id: 999 })),
      sendMessage: vi.fn(async () => ({ message_id: 77 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    await handler.handle({
      bot: { botId: 1, ownerUserId: 10, username: 'my_bot' },
      botSettings: { messages: {} },
      platformSettings: { maxBatchFiles: 3 },
      client,
      lang: 'en',
      batchId: 10,
      message: {
        message_id: 50,
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: 'p1' }],
      },
    });

    expect(client.forwardMessage).not.toHaveBeenCalled();
    expect(client.sendMessage).toHaveBeenCalledTimes(1);
    expect(client.sendMessage.mock.calls[0][0].text).toContain('3 / 3');
    expect(client.sendMessage.mock.calls[0][0].reply_markup.inline_keyboard[0][0].callback_data).toBe('batch:finish:10');
  });

  it('auto-packs a gallery (media_group_id) outside /batch into ONE pack link and supports split-poll merging via kv', async () => {
    const { batchStore } = createStatefulMockDb();
    const kvMem = new Map();
    kv.get.mockImplementation(async (k) => kvMem.get(k) ?? null);
    kv.set.mockImplementation(async (k, v) => {
      kvMem.set(k, v);
      return true;
    });

    let msgSeq = 10;
    const client = {
      forwardMessage: vi.fn(async () => ({ message_id: ++msgSeq })),
      sendMessage: vi.fn(async () => ({ message_id: 888 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    const bot = { botId: 1, ownerUserId: 10, username: 'my_uploader_bot' };

    // Poll 1: 3 photos with media_group_id = 'mg-123'
    await handler.handleMediaGroup({
      bot,
      botSettings: { messages: {} },
      platformSettings: { maxBatchFiles: 20 },
      client,
      lang: 'en',
      batchId: null,
      messages: [1, 2, 3].map((id) => ({
        message_id: id,
        media_group_id: 'mg-123',
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: `ph-${id}` }],
      })),
    });

    expect(client.sendMessage).toHaveBeenCalledTimes(1);
    expect(client.editMessageText).toHaveBeenCalledTimes(1);
    expect(batchStore.size).toBe(1);
    const createdBatch = Array.from(batchStore.values())[0];
    expect(createdBatch.fileIds).toHaveLength(3);
    expect(client.editMessageText.mock.calls[0][0].text).toContain(createdBatch.secret);

    // Poll 2 (split album): 2 more photos with the SAME media_group_id arrive 1s later
    await handler.handleMediaGroup({
      bot,
      botSettings: { messages: {} },
      platformSettings: { maxBatchFiles: 20 },
      client,
      lang: 'en',
      batchId: null,
      messages: [4, 5].map((id) => ({
        message_id: id,
        media_group_id: 'mg-123',
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: `ph-${id}` }],
      })),
    });

    // Still only 1 sendMessage (statusMsgId 888 reused), 1 batch, now with 5 files!
    expect(client.sendMessage).toHaveBeenCalledTimes(1);
    expect(client.editMessageText).toHaveBeenCalledTimes(2);
    expect(client.editMessageText.mock.calls[1][0].message_id).toBe(888);
    expect(batchStore.size).toBe(1);
    expect(createdBatch.fileIds).toHaveLength(5);
  });

  it('caps gallery items inside /batch mode and reports skipped count in one summary message', async () => {
    const { batchStore } = createStatefulMockDb({
      batches: [{ id: 25, botId: 1, secret: 'b-active', fileIds: [1, 2], isActive: false }],
    });
    kv.get.mockResolvedValue(null);
    kv.set.mockResolvedValue(true);

    let msgSeq = 100;
    const client = {
      forwardMessage: vi.fn(async () => ({ message_id: ++msgSeq })),
      sendMessage: vi.fn(async () => ({ message_id: 901 })),
      editMessageText: vi.fn(async () => ({})),
    };

    const handler = new UploadHandler();
    await handler.handleMediaGroup({
      bot: { botId: 1, ownerUserId: 10, username: 'my_uploader_bot' },
      botSettings: { messages: {} },
      platformSettings: { maxBatchFiles: 4 },
      client,
      lang: 'en',
      batchId: 25,
      messages: [1, 2, 3, 4].map((id) => ({
        message_id: id,
        media_group_id: 'mg-cap',
        chat: { id: 10, type: 'private' },
        from: { id: 10 },
        photo: [{ file_id: `ph-${id}` }],
      })),
    });

    // Existing 2 + 2 allowed = 4 total; 2 skipped
    expect(client.forwardMessage).toHaveBeenCalledTimes(2);
    expect(batchStore.get(25).fileIds).toHaveLength(4);
    expect(client.sendMessage).toHaveBeenCalledTimes(1);
    expect(client.editMessageText).toHaveBeenCalledTimes(1);
    expect(client.editMessageText.mock.calls[0][0].text).toContain('4 / 4');
    expect(client.editMessageText.mock.calls[0][0].text).toContain('2 extra file(s) were skipped');
  });
});
