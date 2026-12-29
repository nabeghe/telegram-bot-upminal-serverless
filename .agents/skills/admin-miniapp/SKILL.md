---
name: admin-miniapp
description: Covers the redesigned React 19 + Tailwind CSS v4 Admin Mini App (Home Hub + accessible <dialog> drawer) and its RBAC-protected endpoint (src/endpoints/admin.js).
---

# Admin Mini App

## Entry, Navigation & Auth
- Manager Bot `/admin` command (and the Home ReplyKeyboard admin button) opens `AdminLaunchActivity` with an **InlineKeyboard** `web_app` button pointing to `MINIAPP_URL` (preserving signed `initData` required by `Telegram.WebApp.Serverless.call`).
- Frontend (`src/webapp/src/`) uses a modular Graphite/Zinc desktop console architecture:
  - **Fullscreen Support (`useTelegramViewport.js`)**: Telegram WebApp 8.0+ `requestFullscreen` / `exitFullscreen` with `fullscreenChanged` / `fullscreenFailed` syncing, safe-area inset padding (`--tg-safe-area-inset-*` + `--tg-content-safe-area-inset-*`), desktop auto-fullscreen with persisted preference, and Browser Fullscreen API fallback.
  - **Responsive Shell (`LayoutShell.jsx`)**: Persistent collapsible right-side sidebar (RTL; left in LTR) on `lg:` viewports (`256px` / `68px` icon rail), fluid workspace up to `1440px`, sticky top bar with Fullscreen toggle, and native accessible `<dialog>` Modal Drawer + Telegram `BackButton` on mobile.
  - **Modular Views (`src/webapp/src/views/`)**: Desktop data tables (`<table>`) for Bots, Users, and Scheduled Deletions, plus 2-column desktop layouts for Broadcast, Sponsor, Admins, and Settings.
- Language automatically syncs with the user's saved `chats.language_code` via `bootstrap` and persists changes via `setLanguage`.
- `src/endpoints/admin.js` verifies `ctx.initData.user` against `AdminManager` (root `SUPERADMIN_ID` + `platform_admins` RBAC).

## Sections
1. **Main Menu (Home Hub)**: Live KPI overview + section cards.
2. **Live Jobs & Cache Monitor**: 5s live auto-refresh of Poller, Watchdog, Auto-Delete worker heartbeats, scheduled deletions queue, Stars revenue, manual Run Cleanup / Wake Poller / Purge Done triggers, and 1-tap Force-Join cache clearing (`global` / `bot` / `all`).
3. **Broadcast Studio (Admin-Only)**: Runs on an isolated `runBroadcast` background task with per-job `kv` locks (completely independent of auto-deletions & Poller). Supports target selection (Manager Bot / specific Managed Bot / all active Managed Bots), Chat Type multi-select (`private`/`group`/`supergroup`/`channel`), Language filter, Excluded Chat IDs, Text (`sendMessage`) & Copy Message (`copyMessage` with optional `t.me/c/` link parser & caption override), multi-row Inline Keyboard button builder (`url` / `copy_text` + styles) for all modes, 1-click Test Preview to self, live 3s auto-refreshing progress, and full **Pause / Resume / Stop / Delete** lifecycle controls.
4. **Global Sponsor Force-Join**: CRUD for sponsor channels (`real_check` via Manager Bot `api.getChatMember` by default + `soft_once` / `soft_cooldown`, `applyOn: both|uploader|relay`, impression cap).
5. **Managed Bots**: Search & paginate all user bots (`role`, reachable users, files, downloads), suspend/unsuspend, or delete.
6. **Users**: Search & paginate Manager Bot users (`active`/`blocked`/`banned`), toggle ban, and grant extra bot slots (`+1`).
7. **Admins (RBAC)**: Root admins grant/revoke granular permissions.
8. **Settings, Stars & Danger Zone**: Maintenance mode, `freeBotsPerUser`, `extraBotStarPrice`, `maxTotalBotsPerUser`, `globalForceJoinCacheTtl`, `rateLimitPerMinute`, poller intervals, custom sponsor prompts, and **Root-SuperAdmin-only 3-step Factory Reset** (`FACTORY_RESET_PASSWORD` + `RESET` phrase, wipes all 20 tables + KV).
