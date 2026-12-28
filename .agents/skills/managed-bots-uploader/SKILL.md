---
name: managed-bots-uploader
description: Explains how Managed Bots are provisioned, polled in Telegram Serverless, and run the multi-vault Uploader Engine with Global Sponsor Force-Join and background auto-delete.
---

# Managed Bots & Uploader Engine

## Provisioning Flow
1. User taps the `request_managed_bot` ReplyKeyboard button in `CreateBotActivity`.
2. Telegram delivers `managed_bot` (`src/handlers/managed_bot.js`) and `message.managed_bot_created` (`src/handlers/message.js`).
3. `provisionManagedBot()` calls `api.getManagedBotToken({ user_id })`, stores the bot in `managed_bots`, clears its webhook (`deleteWebhook`), sets default commands, and enqueues `pollManagedBots`.

## Adaptive Serverless Polling
- `src/tasks/pollManagedBots.js` acquires an atomic `kv` lease (`poller:lease`), polls due active bots via `fetch('https://api.telegram.org/bot<TOKEN>/getUpdates')` in parallel (sharding batches >8 bots), adapts poll intervals for active vs. idle bots, and self-enqueues.
- `src/tasks/pollerWatchdog.js` runs every minute (`* * * * *`) to restart the chain if `poller:heartbeat` becomes stale.

## Uploader Engine (`src/uploader/`)
- `UploadHandler.js`: Replicates media (`document`, `video`, `photo`, `audio`, `voice`, `animation`, `video_note`, `sticker`) to all active `bot_vault_channels`, generates `f-<secret>` (using linked Relay Bot username when active), and replies with a `copy_text` button. When no vault is configured, attaches a direct `https://t.me/<manager>?start=vaults_<botId>` button.
- `RelayHandler.js`: Lightweight anti-ban redirector for `role === 'relay'` bots; redirects `/start <payload>` to the active `targetBotId` Uploader Bot without sending media.
- Independent Vaults (`user_vaults`) & File Transfer: Vaults are owned by `ownerUserId` and survive bot deletion; `deleteManagedBotCascade(botId, { preserveFiles: true })` archives files (`botId = 0`) so a replacement bot sharing the same vault can adopt them in one tap via `transferFilesToBot()`.
- `ForceJoinService.js`:
  - **Global Sponsor Force-Join**: Supports `soft_once` (optimized one-time prompt without `getChatMember` for channels where child bots are not admins), `soft_cooldown`, and `real_check`.
  - **Per-Bot Force-Join**: Cached `getChatMember` checks (`forceJoinCacheTtl`) with `permanent` and `quota` modes.
- `FileDeliveryService.js`: Delivers via `copyMessage` with failover, promotes working fallback copies to `sort_order = 0`, alerts owners on total failure, and enqueues `src/tasks/deleteMessages.js` with `{ delay: deleteAfterSeconds }`.
