---
name: admin-miniapp
description: Covers the React 19 + Tailwind CSS v4 Admin Mini App (src/webapp/) and its RBAC-protected endpoint (src/endpoints/admin.js).
---

# Admin Mini App

## Entry & Auth
- Manager Bot `/admin` command opens `AdminLaunchActivity` with a `web_app` button pointing to `MINIAPP_URL`.
- Frontend calls `Telegram.WebApp.Serverless.call('admin', { action, payload })` via `src/webapp/src/api/client.js`.
- `src/endpoints/admin.js` verifies `ctx.initData.user` against `AdminManager` (root `SUPERADMIN_ID` + `platform_admins` RBAC).

## Tabs
1. **Dashboard**: Users, bots, files, downloads, active sponsors, pending deletions, poller heartbeat.
2. **Live Jobs & Cache Monitor**: Live 5s auto-refresh of Poller, Watchdog, Auto-Delete worker heartbeats, scheduled deletions queue, Stars revenue, manual Run Cleanup / Wake Poller / Purge Done triggers, and 1-tap Force-Join cache clearing (`global` / `bot` / `all`).
3. **Global Sponsor Force-Join**: CRUD for sponsor channels (`real_check` via Manager Bot `api.getChatMember` by default + `soft_once` / `soft_cooldown`, `applyOn: both|uploader|relay`, impression cap).
4. **Managed Bots**: Inspect, suspend/unsuspend, or cascade-delete any user bot.
5. **Users**: View Manager Bot users (`active`/`blocked`/`banned`), toggle ban, and grant extra bot slots (`+1`).
6. **Admins (RBAC)**: Root admins grant/revoke granular permissions.
7. **Settings**: Maintenance mode, `freeBotsPerUser`, `extraBotStarPrice`, `maxTotalBotsPerUser`, `globalForceJoinCacheTtl`, poller intervals, sponsor toggle & custom templates.
