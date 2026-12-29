---
name: managed-bots-uploader
description: Explains how Managed Bots are provisioned, polled in Telegram Serverless, and run the multi-vault Uploader Engine with Relay Bots, Independent Vaults, Batch Uploads, Link Limits, Sub-Admins, Real Sponsor Force-Join, and background tasks.
---

# Managed Bots & Uploader Engine

## Provisioning & Stars Quota
1. User taps `request_managed_bot` in `CreateBotActivity` (subject to `getUserBotQuota`: `freeBotsPerUser + extraBotSlots`, with native Telegram Stars `XTR` invoices via `pre_checkout_query.js` + `successful_payment`).
2. Telegram delivers `managed_bot` (`src/handlers/managed_bot.js`) and `message.managed_bot_created` (`src/handlers/message.js`).
3. `provisionManagedBot()` deduplicates via `kv.add('provision:<botId>')`, calls `api.getManagedBotToken({ user_id })`, applies pending `relay` role if set, clears webhook (`deleteWebhook`), sets commands, and wakes `pollManagedBots`.

## Adaptive Serverless Polling & Background Tasks
- `src/tasks/pollManagedBots.js`: Atomic `kv` master lease (`poller:lease`) + per-bot lock (`poller:bot:<botId>`) + parallel batches/shards + adaptive active/idle intervals + `poller:heartbeat`.
- `src/tasks/pollerWatchdog.js`: Unified Cron (`* * * * *`) watchdog recovering stalled `pollManagedBots` (>45s), stalled `broadcast_jobs` (>120s without active `broadcast:lock:<jobId>`), and stalled `bot_cleanups` (>60s without active `cleanup:bot:lock:<botId>`), writing `watchdog:heartbeat`.
- `src/tasks/checkBotsHealth.js` + `src/tasks/cleanupBotData.js`: Hourly Cron (`15 * * * *`) gated by admin-configurable `botHealthCheckEnabled` & `botHealthCheckIntervalHours` (`1..720h`, default `24h`). Performs 2-step verification (`getMe` → `api.getManagedBotToken` on `401`) to auto-refresh rotated tokens or auto-purge permanently deleted bots (`autoPurgeDeletedBots`) via chunked background cascade deletion (`bot_cleanups`, `400` rows/chunk, `2400` rows/run).
- `src/tasks/deleteMessages.js` + `src/tasks/cleanupDeletions.js` (`*/5 * * * *`): Exact-delay single-chat auto-delete plus high-scale multi-chat/multi-bot parallel batching (`{ items: [...] }`) and self-chaining backlog drainer (up to 7 batches + 1 self-chain per run), writing `deletions:heartbeat`.
- `src/tasks/runBroadcast.js` + `src/services/BroadcastService.js`: Isolated Admin-Only background broadcast worker (`broadcast_jobs`) with per-job `kv` locks (`broadcast:lock:<jobId>`), supporting `manager`, `single_bot`, and `all_bots`, Chat Type & Language filters, Excluded Chat IDs, `text` (`sendMessage`) & `copy` (`copyMessage`) modes, multi-row inline keyboard buttons for all modes, mid-batch Pause/Resume/Stop/Delete checks, 429 retry (clamped to `86400s`), and 403 auto-block.
- Full task limits & scaling reference: `.agents/docs/serverless-background-tasks.md` and skill `.agents/skills/serverless-background-tasks/SKILL.md`.

## Uploader Engine (`src/uploader/`)
- `UploadHandler.js`: Vault Channels are **optional (backup-only)** — works with 0 vaults by storing the uploader's Private Chat (`chatId`, `message_id`) directly in `bot_file_vault_messages` (`sortOrder: 0`, `vaultStatus: 'healthy'`), and when backup `bot_vault_channels` are configured, replicates to all active vaults (`sortOrder: 0..N-1`) plus appends the PV copy (`sortOrder: N`) as resilient fallback. Supports single (`f-<secret>`), multi-file Batch (`b-<secret>`, `bot_batches`, `/batch`), gallery auto-packs, Guided Upload Wizard drafts, and uses linked Relay Bot username via `resolvePublicBotUsername()`.
- `RelayHandler.js`: Lightweight PV-only anti-ban redirector (`role === 'relay'`) supporting Force-Join (`applyOn: 'relay' | 'both'`) and `verify:<secret>` callbacks.
- `ForceJoinService.js`:
  - **Global Sponsor Force-Join**: Defaults to `real_check` via Manager Bot (`sdk.api.getChatMember`) with DB TTL caching (`global_force_join_members`); supports optional `soft_once` / `soft_cooldown` and `applyOn`.
  - **Per-Bot Force-Join**: Cached `getChatMember` checks (`permanent` / `quota`) with `applyOn` (`uploader` / `relay` / `both`).
- `FileDeliveryService.js`: Failover + fallback promotion (`sort_order = 0`), `protect_content` (bot default + file override, default `false`), `max_downloads`, `expires_at`, batch delivery (`deliverBatch`), and auto-delete enqueue.
- `InBotAdminPanel.js`: Complete button-driven admin panel inside every Managed Bot (`/start`) with Quick/Guided/Batch uploads, Files & Packs browser (with `deleteBatchCascade` / `deleteFileCascade` sync and 2-step delete confirmations), Search by Link, **In-Bot Force-Join (`adm:fj:*`, 2-step delete confirmation)**, **In-Bot Global Settings (`adm:settings*` — 10–60s auto-delete presets, global `protectContent`, language mode, custom messages)**, Stats, and Sub-Admins (`upload|files|delete_files|force_join|settings|stats|admins`, 2-step remove confirmation).
- `ManagedUpdateRouter.js`: PV-only router with `RateLimiter`, per-file password verification (`pwd:<secret>`), `/batch`, `/myfiles`, and independent in-bot language toggle (`lang:toggle`).
- Independent Vaults (`user_vaults`) & Sub-Admins (`bot_admins` via `request_users` picker): Survive bot deletion; safe archive-delete preserves files for 1-tap `transferFilesToBot()`. All destructive actions in Manager Bot activities (bot delete, token rotation, file delete, sub-admin remove) enforce 2-step confirmation.
