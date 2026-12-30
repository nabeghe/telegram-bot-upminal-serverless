---
name: serverless-background-tasks
description: Design, debug, and scale Telegram Serverless background tasks (src/tasks/*) and Cron schedules (tgcloud.jsonc) in Upminal Serverless — covering the 10-enqueue-per-run cap, 24h (86400s) delay cap, lease-owned KV locks, unified poller+broadcast watchdog recovery, and high-scale multi-chat batch deletion with self-chaining.
---

# Telegram Serverless Background Tasks Skill

Use this skill whenever you add, modify, debug, or optimize any file under `src/tasks/`, `tgcloud.jsonc` (`schedules`), or any `tasks.enqueue(...)` call site.

> Full architecture, lock keys, budgets, and payload contracts live in [serverless-background-tasks.md](../../docs/serverless-background-tasks.md). Read it before making non-trivial task changes.

## Mandatory Platform Invariants

1. **Max 10 `tasks.enqueue` calls per module run:**
   - Count *every* enqueue in a run, including transitive calls (e.g., `pollManagedBots` → `FileDeliveryService` → `deleteMessages`).
   - Reserve critical self-continuation slots **first** (as `pollManagedBots.js` does for its next tick) or reserve an explicit cap (as `cleanupDeletions.js` caps dispatches at `7` + `1` self-chain = `8 <= 10`).
2. **Max 24h (`86400`s) delay & integer seconds only:**
   - Clamp every `{ delay }` with `Math.max(1, Math.min(86400, Math.floor(sec)))`.
   - Never pass `Date.now()` (ms) to `{ at }` (`AT_MILLISECONDS`).
   - For delays > 24h, store `deleteAt` / `runAt` in SQLite and let a Cron dispatch when due.
3. **At-most-once execution (no auto-retries):**
   - Persist cursor/state in SQLite on every batch.
   - Protect critical self-chaining workers with a Cron watchdog (`pollerWatchdog.js` recovers both `pollManagedBots` >45s stale and `broadcast_jobs` >120s stale with no active `broadcast:lock:<jobId>`).
4. **Sequential Crons (1 at a time per bot, UTC only):**
   - Keep `pollerWatchdog` (`* * * * *`) and `cleanupDeletions` (`*/5 * * * *`) fast. Never run slow Bot API loops directly inside a Cron; dispatch to worker tasks (`deleteMessages`, `runBroadcast`, `pollManagedBots`).
5. **Lease-Owned KV Locks & 30-Day KV TTL Limit:**
   - Acquire with `kv.add(key, leaseId, { ttl })`.
   - Release ONLY if `(await kv.get(key)) === leaseId`.
   - Release the lock **before** enqueuing a short-delay self-continuation (`delay: 1..2`) so the next worker isn't locked out.
   - `kv` / `cache` TTL MUST be in `[1, 2592000]` (max 30 days) or omitted (for persistent `kv` keys like `healthcheck:last_run`). Exceeding `2592000` throws `KvError: LIMIT_EXCEEDED`.
   - Enqueue overflow polling shards **before** running direct bots in `pollManagedBots.js` so file-delivery auto-delete enqueues never starve shards.

## High-Scale Patterns Used in This Project

- **Multi-chat/Multi-bot Batch Deletion (`cleanupDeletions.js` + `deleteMessages.js`):**
  - `FileDeliveryService.js` uses the fast path: single-chat exact-delay `tasks.enqueue('deleteMessages', { botId, chatId, messageIds, recordIds }, { delay })` when `deleteSec <= 86400`, with DB fallback in `scheduled_deletions`.
  - `cleanupDeletions.js` queries up to 200 due rows, packs up to 10 chats / 30 messages per batch (`{ items: [...] }`), dispatches up to 7 parallel batches, and **self-chains** (`{ chain: true, depth: depth + 1 }`, `delay: 2`, max depth `20`) whenever a backlog remains.
  - `deleteMessages.js` accepts both single-chat and `{ items: [...] }` payloads, caches one `BotApiClient` per unique `botId`, executes chats concurrently via `Promise.all`, clears `del:inflight:<botId>:<chatId>` in `finally`, and aggregates `429` retries into a single re-enqueued task.
- **Watchdog Recovery (`pollerWatchdog.js`):**
  - Enqueues at most `1` `pollManagedBots` + `5` stalled `runBroadcast` jobs + `2` stalled `cleanupBotData` jobs = `8 <= 10` per minute tick, updating `updatedAt` before re-enqueuing to prevent duplicate recovery on the next tick.
- **Periodic Bot Health Audit (`checkBotsHealth.js`) & Chunked Cascade Purge (`cleanupBotData.js`):**
  - `checkBotsHealth` runs on an hourly Cron (`15 * * * *`), gated by admin-configurable `botHealthCheckEnabled` & `botHealthCheckIntervalHours` (`1..720h`, default `24h` daily). Processes `<= 6` bots/tick with cursor self-chaining (`<= 7` worst-case enqueues/run). Confirms `401` tokens via `api.getManagedBotToken` before auto-purging (`autoPurgeDeletedBots`).
  - `deleteManagedBotCascade` detaches relays, cancels target broadcasts, deletes `managed_bots` immediately, runs 1 bounded inline chunk (`<= 2000` rows), and offloads remaining rows of large bots to `bot_cleanups` + self-chaining `cleanupBotData` (`400` rows/chunk, `2400` rows/run, lease-owned `cleanup:bot:lock:<botId>`).

## Verification Checklist After Editing Any Task
1. Verify worst-case `tasks.enqueue` count per run is `<= 10`.
2. Verify all `{ delay }` values are clamped integers in `[1, 86400]`.
3. Verify KV locks are lease-checked on release and released prior to self-enqueue.
4. Add/update Vitest unit tests under `test/` mocking `sdk` (`db`, `kv`, `tasks`) and run `npm test && npm run build`.
5. Keep `.agents/docs/serverless-background-tasks.md`, `.agents/skills/managed-bots-uploader/SKILL.md`, and `AGENTS.md` in sync.
