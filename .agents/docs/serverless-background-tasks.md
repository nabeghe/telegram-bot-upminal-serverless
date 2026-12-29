# Telegram Serverless Background Tasks & Scaling Reference

This document is the authoritative engineering reference for all background tasks (`src/tasks/*` → `tgcloud/tasks/*`) and Cron schedules (`tgcloud.jsonc`) in **Upminal Serverless**.

---

## 1. Telegram Serverless Platform Hard Limits

Every task and schedule in this project MUST obey the platform runtime constraints (see also `docs/tgcloud-sdk.md`):

| Constraint | Value / Behavior | Engineering Implication |
|---|---|---|
| **Max `tasks.enqueue` per module run** | **10** (`TaskError: LIMIT_EXCEEDED`) | Never enqueue 1 task per user/message. Always batch work and reserve slots for critical self-chaining first. |
| **Max delay / schedule horizon** | **24 hours (`86400` seconds)** | Always clamp `{ delay }` to `Math.max(1, Math.min(86400, Math.floor(sec)))`. For >24h timing, persist in DB and let a Cron pick it up. |
| **Time units** | **Integer seconds** (never ms) | Passing `Date.now()` to `at` rejects with `AT_MILLISECONDS`. Always use `Math.floor(Date.now() / 1000)` or a `Date` object. |
| **Delivery guarantee** | **At most once, zero automatic retries** | An uncaught error or V8 timeout terminates a chain permanently. Always persist progress in DB and add a Cron watchdog for critical chains. |
| **No timers** | `setTimeout` / `setInterval` do not exist | Every delay, backoff (`429 retry_after`), or continuation MUST use `tasks.enqueue(..., { delay })`. |
| **Cron (`schedules`) concurrency** | **1 scheduled run at a time per bot** (UTC only) | Slow Crons delay all other Crons; overlapping ticks of the same Cron are **skipped**. Keep Crons fast and dispatch heavy work via `tasks.enqueue`. |
| **No cancel / no list API** | `tasks.enqueue` returns `undefined` | Implement cancellation via DB status checks (`paused` / `cancelled` / `deleted`) before and during batch execution. |
| **Deployment dependency** | Task module must already be deployed | `tasks.enqueue` throws `TASK_NOT_FOUND` if the task is not yet pushed via `tgcloud push`. |

---

## 2. Inventory of Tasks & Schedules

### Cron Schedules (`tgcloud.jsonc`)

| Schedule Name | Cron (UTC) | Target Task | Purpose |
|---|---|---|---|
| `poller-watchdog` | `* * * * *` (every 1 min) | `pollerWatchdog` | Recovers stalled `pollManagedBots` (>45s heartbeat) AND stalled `broadcast_jobs` (>120s stale `updatedAt` with no active lock). |
| `cleanup-deletions` | `*/5 * * * *` (every 5 min) | `cleanupDeletions` | Fallback & high-scale backlog drainer for `scheduled_deletions` (>24h delays, missed tasks, or traffic overflow). |

### Background Task Modules (`src/tasks/`)

#### 2.1 `pollManagedBots.js` (Adaptive Multi-Bot Poller)
- **KV Locks & Keys:**
  - `poller:lease` (TTL `25s`): Atomic master lease (`kv.add`) ensuring only one master polling chain runs at a time.
  - `poller:bot:<botId>` (TTL `20s`): Per-bot atomic lock preventing concurrent `getUpdates` (`409 Conflict`) across ticks/shards.
  - `poller:next_tick` (TTL `nextDelay`s): Prevents duplicate next-tick enqueues.
  - `poller:heartbeat` (TTL `300s`): `{ at, activeBots }` read by `pollerWatchdog` and Admin Mini App.
- **Enqueue Budget (max 10/run):**
  - **Slot #1 (reserved first!)**: Enqueues the next `pollManagedBots` tick *before* polling any bots, so downstream `FileDeliveryService` auto-delete enqueues can never starve the polling chain.
  - **Up to 2 slots**: Overflow shards (`shardBotIds`, 8 bots/shard) when `dueBots.length > 8`.
  - **Remaining slots (up to 7)**: Available for immediate exact-delay `deleteMessages` enqueues triggered during `direct` bot updates. Any overflow safely falls back to `scheduled_deletions` + `cleanupDeletions`.

#### 2.2 `pollerWatchdog.js` (Unified Poller + Broadcast Watchdog)
- **Trigger:** Cron `* * * * *`.
- **Responsibilities:**
  1. **Poller Recovery:** If `activeBots > 0` and `poller:heartbeat` is missing or older than `45s`, deletes `poller:lease` and enqueues `pollManagedBots` (max **1** enqueue).
  2. **Broadcast Recovery:** Queries up to 10 `broadcast_jobs` with `status IN ('running', 'queued')`. If a job's `updatedAt` (fallback `createdAt` / `startedAt`) is stale by `>= 120s` AND `kv.get('broadcast:lock:' + job.id)` is empty, touches `updatedAt = new Date()` and re-enqueues `runBroadcast` (max **5** recoveries per tick).
- **Enqueue Budget:** At most `1 + 5 = 6` enqueues per run (strictly `<= 10`).
- **Heartbeat:** Writes `watchdog:heartbeat` (`{ at, activeBots, restarted, broadcastsRecovered }`, TTL `600s`).

#### 2.3 `deleteMessages.js` (Single-Chat & Multi-Chat/Multi-Bot Parallel Batch Deleter)
- **Supported Input Shapes (100% backward compatible):**
  1. **Single-chat exact-delay** (from `FileDeliveryService.js`):
     `{ botId, chatId, messageIds: number[], recordIds: number[] }`
  2. **Multi-chat / multi-bot parallel batch** (from `cleanupDeletions.js`):
     `{ items: [{ botId, chatId, messageIds, recordIds }, ...] }`
- **Execution Model:**
  - Deduplicates `botId`s and loads each `managed_bots` token **once** into a `Map<botId, BotApiClient>`.
  - Runs all `(botId, chatId)` items **in parallel** (`Promise.all`), while deleting `messageIds` sequentially within each individual chat to respect per-chat Telegram rate limits.
  - Because each Managed Bot has its own Bot API token, deletions across different bots do not share Telegram rate limits.
  - Releases `del:inflight:<botId>:<chatId>` in `finally` immediately after each chat finishes.
- **Error Handling & 24h Cap:**
  - `400` (already deleted / not found): Marks `scheduled_deletions.status = 'done'`.
  - `429` (`retry_after`): Increments `attempts` against `maxAttempts` (default 3); aggregates retryable items across the batch and re-enqueues **1 single task** with delay clamped to `[1, 86400]` seconds (`MAX_DELAY_SECONDS = 86400`).
  - Other errors / missing bot: Marks `status = 'failed'` with truncated `lastError`.
- **Enqueue Budget:** At most **1** enqueue per run (for aggregated `429` retries).

#### 2.4 `cleanupDeletions.js` (High-Scale Multi-Chat Batcher & Self-Chaining Drainer)
- **Trigger:** Cron `*/5 * * * *` (and self-enqueued `{ chain: true, depth }` continuations when backlog exists).
- **KV Locks:**
  - `deletions:cleanup:lock` (TTL `30s`): Atomic lease preventing overlap between Cron ticks and chained runs; always released **before** self-enqueuing the next chain step.
  - `del:inflight:<botId>:<chatId>` (TTL `240s`): Prevents duplicate dispatch of the same chat while `deleteMessages` is running (and cleaned up immediately by `deleteMessages` on completion).
- **Packing & Throughput:**
  - Queries up to `QUERY_LIMIT = 200` due rows (`status = 'pending'` AND `deleteAt <= nowSec`).
  - Groups by `(botId, chatId)`, claims inflight locks, and packs groups into multi-chat batches of up to `MAX_CHATS_PER_TASK = 10` chats or `MAX_MESSAGES_PER_TASK = 30` messages per `deleteMessages` task.
  - Dispatches up to `MAX_DISPATCH_TASKS = 7` batch tasks per run (up to ~210 messages across ~70 chats per 2-second cycle!).
  - Undispatched overflow batches have their `del:inflight:...` keys immediately released so the next chained run picks them up.
- **Self-Chaining:**
  - If `batches.length > MAX_DISPATCH_TASKS` or `(due.length === QUERY_LIMIT && dispatched > 0)`, and `depth < MAX_CHAIN_DEPTH (20)`:
    releases `deletions:cleanup:lock` and enqueues `cleanupDeletions` with `{ chain: true, depth: depth + 1 }` and `{ delay: 2 }`.
  - Drains thousands of backlogged deletions across hundreds of bots in seconds rather than waiting 5 minutes per 8 chats.
- **Enqueue Budget:** At most `7 + 1 = 8` enqueues per run (strictly `<= 10`).

#### 2.5 `runBroadcast.js` (Isolated Multi-Bot Broadcast Worker)
- **KV Lock:** `broadcast:lock:<jobId>` (TTL `60s`), allowing multiple broadcast jobs to run concurrently without overlapping on the same job. Always released **before** enqueuing the next batch.
- **Execution:** Processes `BATCH_SIZE = 25` recipients per run, re-checking live DB status every `STATUS_CHECK_EVERY = 5` sends (instant Pause/Cancel/Delete), marks `403` as `blocked`, and rewinds `cursorRowId = row.id - 1` on `429`.
- **24h Cap:** Both `429` `retry_after` and the final `tasks.enqueue` delay are clamped to `[1, 86400]` seconds (`Math.min(86400, Math.floor(...))`).
- **Crash Recovery:** Automatically recovered by `pollerWatchdog` if a V8 timeout/crash leaves a job `running`/`queued` for `>= 120s` with no active KV lock.
- **Enqueue Budget:** At most **1** enqueue per run.

---

## 3. Rules & Anti-Patterns for New Tasks

1. **Always budget `tasks.enqueue` explicitly:** Sum all possible `enqueue` calls across a run (including helper calls!) and verify the worst-case total is `<= 10` (target `<= 8`).
2. **Always clamp `{ delay }` to `[1, 86400]` integers:** Never pass raw external values (like `retry_after` or user input) directly to `{ delay }`.
3. **Always use lease-owned KV locks (`kv.add` + check value before `kv.delete`):** Never blindly `kv.delete(lockKey)` without verifying `current === leaseId`, and always release the lock *before* enqueuing a short-delay self-continuation.
4. **Always persist progress in DB before self-enqueuing:** Because tasks have zero automatic retries, the DB row is the source of truth for watchdogs and manual resumes.
5. **Never put heavy loops inside a Cron:** Crons run sequentially (1 at a time). Read a bounded batch from DB, dispatch via `tasks.enqueue`, and exit fast.
