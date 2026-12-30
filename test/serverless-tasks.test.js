import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv, tasks, api, fetch, BotApiError } from 'sdk';
import { broadcastJobs, managedBots, scheduledDeletions, chats } from '../tgcloud/schema.js';
import pollerWatchdog from '../src/tasks/pollerWatchdog.js';
import runBroadcast from '../src/tasks/runBroadcast.js';
import cleanupDeletions from '../src/tasks/cleanupDeletions.js';
import deleteMessages from '../src/tasks/deleteMessages.js';
import { provisionManagedBot } from '../src/services/ManagedBotService.js';

describe('Serverless Background Tasks (Watchdog, 24h Cap, Batch Deletion & Self-Chaining)', () => {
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
  });

  it('pollerWatchdog recovers stalled broadcast jobs without active KV locks and caps at 5 per tick', async () => {
    const staleDate = new Date(Date.now() - 300_000); // 5 min ago
    const freshDate = new Date(Date.now() - 10_000); // 10s ago

    const jobs = [
      { id: 1, status: 'running', updatedAt: freshDate }, // fresh -> skip
      { id: 2, status: 'running', updatedAt: staleDate }, // locked -> skip
      { id: 3, status: 'running', updatedAt: staleDate }, // recover #1
      { id: 4, status: 'queued', updatedAt: staleDate }, // recover #2
      { id: 5, status: 'running', updatedAt: staleDate }, // recover #3
      { id: 6, status: 'running', updatedAt: staleDate }, // recover #4
      { id: 7, status: 'running', updatedAt: staleDate }, // recover #5
      { id: 8, status: 'running', updatedAt: staleDate }, // over 5-per-tick cap -> skip
    ];

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({
              all: async () => (table === broadcastJobs ? jobs : []),
            }),
          }),
        }),
      }),
    }));

    kv.get.mockImplementation(async (key) => {
      if (key === 'broadcast:lock:2') return 'active-lease';
      return null;
    });

    await pollerWatchdog();

    const recoveredIds = tasks.enqueue.mock.calls
      .filter(([name]) => name === 'runBroadcast')
      .map(([, payload]) => payload.jobId);

    expect(recoveredIds).toEqual([3, 4, 5, 6]);
    expect(tasks.enqueue.mock.calls.length).toBeLessThanOrEqual(5);

    const hbCall = kv.set.mock.calls.find(([key]) => key === 'watchdog:heartbeat');
    expect(hbCall).toBeTruthy();
    expect(hbCall[1].broadcastsRecovered).toBe(4);
  });

  it('runBroadcast clamps 429 retry_after delay to 86400s (24h Telegram Serverless limit)', async () => {
    const job = {
      id: 10,
      targetType: 'manager',
      mode: 'text',
      text: 'Hello',
      filters: { chatTypes: ['private'], language: 'all', excludeChatIds: [] },
      options: {},
      status: 'running',
      sentCount: 0,
      skippedCount: 0,
      failedCount: 0,
      blockedCount: 0,
      cursorRowId: 0,
      startedAt: Math.floor(Date.now() / 1000),
    };

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () => (table === broadcastJobs ? job : null),
          orderBy: () => ({
            limit: () => ({
              all: async () => (table === chats ? [{ id: 1, chatId: 555, type: 'private', status: 'active' }] : []),
            }),
          }),
        }),
      }),
    }));

    api.sendMessage.mockRejectedValueOnce(new BotApiError('Too Many Requests', 429, { retry_after: 999999 }));

    await runBroadcast({ jobId: 10 }, { task: { name: 'runBroadcast' } });

    const enqueueCall = tasks.enqueue.mock.calls.find(([name]) => name === 'runBroadcast');
    expect(enqueueCall).toBeTruthy();
    expect(enqueueCall[2]).toEqual({ delay: 86400 });
  });

  it('cleanupDeletions packs multiple chats into parallel batches, caps at 7+1 enqueues, and self-chains on backlog', async () => {
    // Generate 80 distinct (botId, chatId) chats with 3 messages each = 240 rows (exceeds 7 * 10 chats = 70 chats)
    const nowSec = Math.floor(Date.now() / 1000);
    const dueRows = [];
    let id = 1;
    for (let c = 1; c <= 80; c++) {
      for (let m = 1; m <= 3; m++) {
        dueRows.push({
          id: id++,
          botId: 100 + (c % 5),
          chatId: 10000 + c,
          messageId: m,
          deleteAt: nowSec - 10,
          status: 'pending',
        });
      }
    }

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({
              all: async () => (table === scheduledDeletions ? dueRows : []),
            }),
          }),
        }),
      }),
    }));

    await cleanupDeletions({ depth: 0 }, { task: { name: 'cleanupDeletions' } });

    const deleteCalls = tasks.enqueue.mock.calls.filter(([name]) => name === 'deleteMessages');
    const chainCalls = tasks.enqueue.mock.calls.filter(([name]) => name === 'cleanupDeletions');

    expect(deleteCalls.length).toBe(7);
    expect(chainCalls.length).toBe(1);
    expect(tasks.enqueue.mock.calls.length).toBe(8); // strictly <= 10

    // Each batch should contain packed multi-chat items
    expect(Array.isArray(deleteCalls[0][1].items)).toBe(true);
    expect(deleteCalls[0][1].items.length).toBeGreaterThan(1);

    // Self-chain increments depth with 2s delay
    expect(chainCalls[0][1]).toEqual({ chain: true, depth: 1 });
    expect(chainCalls[0][2]).toEqual({ delay: 2 });

    // Overflow chats beyond the 7-batch cap are NOT locked in KV (avoiding redundant kv.add/kv.delete roundtrips)
    const claimedInflight = kv.add.mock.calls.filter(([k]) => String(k).startsWith('del:inflight:'));
    expect(claimedInflight.length).toBeLessThanOrEqual(70);
  });

  it('deleteMessages processes multi-bot/multi-chat items in parallel, caches bot tokens, releases inflight locks, and caps 429 retry to 86400s', async () => {
    let botSelectCount = 0;
    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () => {
            if (table === managedBots) {
              botSelectCount++;
              return { botId: 101, token: 'tok-101' };
            }
            if (table === scheduledDeletions) {
              return { id: 99, attempts: 0, maxAttempts: 3 };
            }
            return null;
          },
        }),
      }),
    }));

    // 1st delete succeeds, 2nd returns 429 with huge retry_after
    fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: true }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 120000 } }),
      });

    await deleteMessages(
      {
        items: [
          { botId: 101, chatId: 5001, messageIds: [11], recordIds: [98] },
          { botId: 101, chatId: 5002, messageIds: [22], recordIds: [99] },
        ],
      },
      { task: { name: 'deleteMessages' } },
    );

    // Same botId=101 should only be queried once from DB
    expect(botSelectCount).toBe(1);

    // Both inflight locks released in finally
    const deletedKeys = kv.delete.mock.calls.map(([k]) => k);
    expect(deletedKeys).toContain('del:inflight:101:5001');
    expect(deletedKeys).toContain('del:inflight:101:5002');

    // Retry re-enqueued once with delay clamped to 86400s
    expect(tasks.enqueue).toHaveBeenCalledTimes(1);
    expect(tasks.enqueue.mock.calls[0][0]).toBe('deleteMessages');
    expect(tasks.enqueue.mock.calls[0][2]).toEqual({ delay: 86400 });
  });

  it('pollerWatchdog restarts pollManagedBots immediately when activeCount > 0 but heartbeat recorded activeBots === 0', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    db.$count.mockResolvedValueOnce(1);
    db.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: () => ({
              all: async () => [],
            }),
          }),
        }),
      }),
    }));
    kv.get.mockImplementation(async (key) => {
      if (key === 'poller:heartbeat') return { at: nowSec - 2, activeBots: 0 };
      return null;
    });

    await pollerWatchdog();

    const pollerCall = tasks.enqueue.mock.calls.find(([name]) => name === 'pollManagedBots');
    expect(pollerCall).toBeTruthy();
    expect(pollerCall[1]).toEqual({ trigger: 'watchdog' });
  });

  it('provisionManagedBot restarts master poller when heartbeat has activeBots=0 and dispatches immediate shard when poller is active', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    let savedBot = null;

    db.select.mockImplementation(() => ({
      from: (table) => ({
        where: () => ({
          get: async () => (table === managedBots ? savedBot : null),
          all: async () => [],
        }),
        all: async () => [],
      }),
    }));
    db.insert.mockImplementation(() => ({
      values: (vals) => {
        savedBot = { ...vals };
        return {
          onConflictDoUpdate: () => ({
            run: async () => ({ rowsAffected: 1 }),
          }),
        };
      },
    }));
    api.getManagedBotToken.mockResolvedValue('123456:TEST_TOKEN');
    api.getMe.mockResolvedValue({ username: 'ManagerTestBot' });
    fetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: true }),
    });

    // Case 1: heartbeat is fresh (<10s) but activeBots === 0 -> must restart master polling chain
    kv.get.mockImplementation(async (key) => {
      if (key === 'poller:heartbeat') return { at: nowSec - 2, activeBots: 0 };
      return null;
    });

    const res1 = await provisionManagedBot({
      ownerUserId: 7001,
      botUser: { id: 9001, username: 'new_bot_1', first_name: 'New Bot 1' },
      lang: 'fa',
    });
    expect(res1.ok).toBe(true);
    expect(tasks.enqueue).toHaveBeenCalledWith('pollManagedBots', { trigger: 'provision' });

    // Case 2: heartbeat is fresh (<10s) with activeBots > 0 -> must enqueue immediate targeted shard
    tasks.enqueue.mockClear();
    savedBot = null;
    kv.get.mockImplementation(async (key) => {
      if (key === 'poller:heartbeat') return { at: nowSec - 2, activeBots: 3 };
      return null;
    });

    const res2 = await provisionManagedBot({
      ownerUserId: 7001,
      botUser: { id: 9002, username: 'new_bot_2', first_name: 'New Bot 2' },
      lang: 'fa',
    });
    expect(res2.ok).toBe(true);
    expect(tasks.enqueue).toHaveBeenCalledWith('pollManagedBots', {
      shardBotIds: [9002],
      trigger: 'provision_shard',
    });
  });
});
