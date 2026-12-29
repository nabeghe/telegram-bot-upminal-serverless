import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv, tasks, api, fetch, BotApiError } from 'sdk';
import {
  managedBots,
  botFiles,
  botBatches,
  botFileVaultMessages,
  botChats,
  botCleanups,
  platformSettings,
  globalForceJoinChannels,
  chats,
  platformAdmins,
} from '../tgcloud/schema.js';
import {
  purgeBotDataStep,
  deleteManagedBotCascade,
  PURGE_INLINE_MAX_ROWS,
} from '../src/services/ManagedBotCascade.js';
import { deleteFileCascade, deleteBatchCascade } from '../src/services/ManagedBotService.js';
import adminEndpoint from '../src/endpoints/admin.js';
import cleanupBotData from '../src/tasks/cleanupBotData.js';
import checkBotsHealth from '../src/tasks/checkBotsHealth.js';
import pollerWatchdog from '../src/tasks/pollerWatchdog.js';

describe('Bot Health Audit & Chunked Background Purge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    kv.get.mockResolvedValue(null);
    kv.set.mockResolvedValue(true);
    kv.add.mockResolvedValue(true);
    kv.delete.mockResolvedValue(true);
    tasks.enqueue.mockResolvedValue(undefined);
    db.$count.mockResolvedValue(0);
    db.update.mockImplementation(() => ({
      set: () => ({
        where: () => ({
          run: async () => {},
        }),
      }),
    }));
    db.delete.mockImplementation(() => ({
      where: () => ({
        run: async () => {},
      }),
    }));
    db.insert.mockImplementation(() => ({
      values: () => ({
        onConflictDoUpdate: () => ({
          run: async () => {},
        }),
        run: async () => {},
      }),
    }));
  });

  it('purgeBotDataStep stops at maxRows budget and reports hasMore=true for large bots', async () => {
    const deletedBatches = [];
    let remainingFileIds = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1 }));

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          limit: (n) => ({
            all: async () => {
              if (tbl === botFiles) {
                const slice = remainingFileIds.slice(0, n);
                return slice;
              }
              return [];
            },
          }),
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === botFiles && Array.isArray(cond?.b)) {
            deletedBatches.push(cond.b.length);
            const idSet = new Set(cond.b);
            remainingFileIds = remainingFileIds.filter((r) => !idSet.has(r.id));
          }
        },
      }),
    }));

    const res = await purgeBotDataStep(999, { chunkSize: 300, maxRows: 600 });
    expect(res.deletedRows).toBe(600);
    expect(res.hasMore).toBe(true);
    expect(deletedBatches).toEqual([300, 300]);
    expect(remainingFileIds.length).toBe(600);
  });

  it('deleteManagedBotCascade persists bot_cleanups and enqueues cleanupBotData when rows exceed inline budget', async () => {
    let remainingFiles = Array.from({ length: PURGE_INLINE_MAX_ROWS + 500 }, (_, i) => ({ id: i + 1 }));
    const insertedCleanups = [];

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          get: async () => (tbl === managedBots ? { botId: 777, ownerUserId: 123 } : null),
          all: async () => (tbl === globalForceJoinChannels ? [] : []),
          limit: (n) => ({
            all: async () => (tbl === botFiles ? remainingFiles.slice(0, n) : []),
          }),
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === botFiles && Array.isArray(cond?.b)) {
            const set = new Set(cond.b);
            remainingFiles = remainingFiles.filter((r) => !set.has(r.id));
          }
        },
      }),
    }));

    db.insert.mockImplementation((tbl) => ({
      values: (vals) => ({
        onConflictDoUpdate: () => ({
          run: async () => {
            if (tbl === botCleanups) insertedCleanups.push(vals);
          },
        }),
      }),
    }));

    const result = await deleteManagedBotCascade(777, { reason: 'bot_deleted_on_telegram' });

    expect(result.completed).toBe(false);
    expect(result.queued).toBe(true);
    expect(result.deletedRows).toBe(PURGE_INLINE_MAX_ROWS);
    expect(insertedCleanups.length).toBe(1);
    expect(insertedCleanups[0].botId).toBe(777);
    expect(tasks.enqueue).toHaveBeenCalledWith('cleanupBotData', { botId: 777 }, { delay: 1 });
  });

  it('cleanupBotData releases KV lock BEFORE self-chaining when more rows remain', async () => {
    const events = [];
    let leaseHolder = null;
    let remainingChats = Array.from({ length: 3000 }, (_, i) => ({ id: i + 1 }));

    kv.add.mockImplementation(async (key, val) => {
      leaseHolder = val;
      events.push('lock_acquired');
      return true;
    });
    kv.get.mockImplementation(async () => leaseHolder);
    kv.delete.mockImplementation(async () => {
      leaseHolder = null;
      events.push('lock_released');
      return true;
    });
    tasks.enqueue.mockImplementation(async () => {
      events.push('self_enqueued');
    });

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          get: async () =>
            tbl === botCleanups
              ? { id: 5, botId: 888, ownerUserId: 10, preserveFiles: false, status: 'pending', deletedRows: 0 }
              : null,
          limit: (n) => ({
            all: async () => (tbl === botChats ? remainingChats.slice(0, n) : []),
          }),
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === botChats && Array.isArray(cond?.b)) {
            const set = new Set(cond.b);
            remainingChats = remainingChats.filter((r) => !set.has(r.id));
          }
        },
      }),
    }));

    await cleanupBotData({ botId: 888 }, { task: { name: 'cleanupBotData' } });

    expect(events).toEqual(['lock_acquired', 'lock_released', 'self_enqueued']);
    expect(tasks.enqueue).toHaveBeenCalledWith('cleanupBotData', { botId: 888 }, { delay: 1 });
  });

  it('checkBotsHealth respects admin-configured intervalHours and skips when last run is recent', async () => {
    const nowSec = Math.floor(Date.now() / 1000);

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        all: async () =>
          tbl === platformSettings
            ? [
                { key: 'botHealthCheckEnabled', value: true },
                { key: 'botHealthCheckIntervalHours', value: 168 }, // weekly
              ]
            : [],
      }),
    }));

    // Ran 24 hours ago (< 168 hours)
    kv.get.mockImplementation(async (key) => {
      if (key === 'healthcheck:last_run') return { at: nowSec - 24 * 3600 };
      return null;
    });

    await checkBotsHealth({}, { task: { name: 'checkBotsHealth' } });

    expect(kv.add).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('checkBotsHealth refreshes rotated tokens and auto-purges confirmed deleted bots', async () => {
    const bots = [
      { id: 1, botId: 101, ownerUserId: 1, username: 'alive_bot', firstName: 'Alive', token: 'tok_alive', status: 'active' },
      { id: 2, botId: 102, ownerUserId: 1, username: 'rot_bot', firstName: 'Rot', token: 'tok_old', status: 'revoked' },
      { id: 3, botId: 103, ownerUserId: 1, username: 'dead_bot', firstName: 'Dead', token: 'tok_dead', status: 'active' },
      { id: 4, botId: 104, ownerUserId: 1, username: 'net_bot', firstName: 'Net', token: 'tok_net', status: 'active' },
    ];

    const updatedTokens = [];
    const deletedBotIds = [];

    db.select.mockImplementation(() => ({
      from: (tbl) => {
        if (tbl === platformSettings) {
          return {
            all: async () => [
              { key: 'botHealthCheckEnabled', value: true },
              { key: 'botHealthCheckIntervalHours', value: 24 },
              { key: 'autoPurgeDeletedBots', value: true },
            ],
          };
        }
        if (tbl === managedBots) {
          return {
            orderBy: () => ({
              limit: () => ({
                all: async () => bots,
              }),
            }),
            where: (cond) => ({
              get: async () => bots.find((b) => b.botId === cond?.b) || null,
            }),
          };
        }
        return {
          where: () => ({
            all: async () => [],
            limit: () => ({ all: async () => [] }),
          }),
        };
      },
    }));

    db.update.mockImplementation((tbl) => ({
      set: (patch) => ({
        where: () => ({
          run: async () => {
            if (tbl === managedBots && patch?.token) {
              updatedTokens.push(patch.token);
            }
          },
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === managedBots) deletedBotIds.push(cond?.b);
        },
      }),
    }));

    fetch.mockImplementation(async (url) => {
      if (url.includes('tok_alive/getMe')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { username: 'alive_bot', first_name: 'Alive' } }) };
      }
      if (url.includes('tok_old/getMe')) {
        return { ok: false, status: 401, json: async () => ({ ok: false, error_code: 401, description: 'Unauthorized' }) };
      }
      if (url.includes('tok_fresh/getMe')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { username: 'rot_bot', first_name: 'Rot' } }) };
      }
      if (url.includes('tok_dead/getMe')) {
        return { ok: false, status: 401, json: async () => ({ ok: false, error_code: 401, description: 'Unauthorized' }) };
      }
      if (url.includes('tok_net/getMe')) {
        return { ok: false, status: 502, json: async () => ({ ok: false, error_code: 502, description: 'Bad Gateway' }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }) };
    });

    api.getManagedBotToken.mockImplementation(async ({ user_id }) => {
      if (user_id === 102) return 'tok_fresh';
      if (user_id === 103) throw new BotApiError('BOT_NOT_FOUND', 400);
      return '';
    });

    await checkBotsHealth({ force: true }, { task: { name: 'checkBotsHealth' } });

    expect(updatedTokens).toEqual(['tok_fresh']);
    expect(deletedBotIds).toEqual([103]);

    const lastRunCall = kv.set.mock.calls.find(([k]) => k === 'healthcheck:last_run');
    expect(lastRunCall).toBeTruthy();
    expect(lastRunCall[1]).toMatchObject({
      checked: 4,
      alive: 1,
      refreshed: 1,
      purged: 1,
      skipped: 1,
    });
  });

  it('pollerWatchdog recovers stalled bot_cleanups jobs (capped at 2 per tick)', async () => {
    const staleDate = new Date(Date.now() - 120_000);
    const cleanups = [
      { id: 1, botId: 201, status: 'pending', updatedAt: staleDate },
      { id: 2, botId: 202, status: 'running', updatedAt: staleDate },
      { id: 3, botId: 203, status: 'pending', updatedAt: staleDate },
    ];

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({
              all: async () => (tbl === botCleanups ? cleanups : []),
            }),
          }),
        }),
      }),
    }));

    await pollerWatchdog();

    const recoveredBotIds = tasks.enqueue.mock.calls
      .filter(([name]) => name === 'cleanupBotData')
      .map(([, payload]) => payload.botId);

    expect(recoveredBotIds).toEqual([201, 202]);
  });

  it('deleteBatchCascade deletes unreferenced files & vault messages while preserving files shared with another batch', async () => {
    const deletedFileIds = [];
    let batchDeleted = false;

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          get: async () => (tbl === botBatches ? { id: 10, botId: 500, fileIds: [1, 2, 3] } : null),
          all: async () => (tbl === botBatches ? [{ fileIds: [2, 99] }] : []),
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === botBatches) batchDeleted = true;
          if (tbl === botFiles) {
            const inCond = cond?.args?.find((a) => a?.op === 'inArray');
            if (inCond?.b) deletedFileIds.push(...inCond.b);
          }
        },
      }),
    }));

    await deleteBatchCascade(500, 10);

    expect(batchDeleted).toBe(true);
    expect(deletedFileIds).toEqual([1, 3]);
  });

  it('deleteFileCascade removes deleted fileId from bot_batches and deletes empty batches', async () => {
    const updatedBatches = [];
    const deletedBatchIds = [];

    db.select.mockImplementation(() => ({
      from: (tbl) => ({
        where: () => ({
          all: async () =>
            tbl === botBatches
              ? [
                  { id: 1, fileIds: [7, 8] },
                  { id: 2, fileIds: [7] },
                ]
              : [],
        }),
      }),
    }));

    db.update.mockImplementation((tbl) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            if (tbl === botBatches) updatedBatches.push({ id: cond?.b, fileIds: patch.fileIds });
          },
        }),
      }),
    }));

    db.delete.mockImplementation((tbl) => ({
      where: (cond) => ({
        run: async () => {
          if (tbl === botBatches) deletedBatchIds.push(cond?.b);
        },
      }),
    }));

    await deleteFileCascade(500, 7);

    expect(updatedBatches).toEqual([{ id: 1, fileIds: [8] }]);
    expect(deletedBatchIds).toEqual([2]);
  });

  it('toggleUserBan prevents self-ban and suspends owned managed bots when banning a user', async () => {
    const prevSuper = process.env.SUPERADMIN_ID;
    process.env.SUPERADMIN_ID = '9001';

    try {
      await expect(
        adminEndpoint(
          { action: 'toggleUserBan', payload: { chatId: 9001 } },
          { initData: { user: { id: 9001 } } },
        ),
      ).rejects.toThrow('Cannot ban yourself');

      const botUpdates = [];
      db.select.mockImplementation(() => ({
        from: (tbl) => ({
          where: () => ({
            get: async () => {
              if (tbl === chats) return { chatId: 4242, isBanned: false };
              if (tbl === platformAdmins) return null;
              return null;
            },
          }),
        }),
      }));

      db.update.mockImplementation((tbl) => ({
        set: (patch) => ({
          where: () => ({
            run: async () => {
              if (tbl === managedBots) botUpdates.push(patch);
            },
          }),
        }),
      }));

      const res = await adminEndpoint(
        { action: 'toggleUserBan', payload: { chatId: 4242 } },
        { initData: { user: { id: 9001 } } },
      );

      expect(res).toEqual({ chatId: 4242, isBanned: true });
      expect(botUpdates).toHaveLength(1);
      expect(botUpdates[0].status).toBe('suspended');
      expect(botUpdates[0].suspendReason).toBe('Owner banned by admin');
    } finally {
      if (prevSuper === undefined) delete process.env.SUPERADMIN_ID;
      else process.env.SUPERADMIN_ID = prevSuper;
    }
  });
});
