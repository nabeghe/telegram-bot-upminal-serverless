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
  - **Mandatory Destructive Confirmations (`src/webapp/src/components/ConfirmDialog.jsx`)**: Every destructive action in the Mini App (deleting bots, sponsor channels, sub-admins, broadcasts, cancelling active broadcasts, and banning users) MUST use the shared accessible `<dialog>` `ConfirmDialog` component with clear context details and busy-state locking. Never fire destructive API calls on a single click.
- Language automatically syncs with the user's saved `chats.language_code` via `bootstrap` and persists changes via `setLanguage`. `bootstrap` is accessible to all authenticated platform admins (even without `dashboard.view`), returning `stats` only with `dashboard.view` and `settings` only with `settings.manage`, while the frontend auto-routes to the first permitted section.
- `src/endpoints/admin.js` verifies `ctx.initData.user` against `AdminManager` (root `SUPERADMIN_ID` + `platform_admins` RBAC). Root-only UI controls (`AdminsView`, `SettingsView` Danger Zone, Root badge) check `admin.isRootSuperAdmin`.
- `src/webapp/src/api/client.js` wraps `Telegram.WebApp.Serverless.call` with a 30s timeout guard so hung WebView calls never lock confirmation modals.

## Sections
1. **Main Menu (Home Hub)**: Live KPI overview + section cards.
2. **Analytics & Reports (`AnalyticsView.jsx`)**: 7d/30d daily trend bar charts (New Users, New Files, Stars Revenue), Top Bots & Top Files leaderboards, and 1-click CSV/JSON export for Users, Bots, and Stars payments.
3. **Live Jobs & Cache Monitor**: 5s live auto-refresh of Poller, Watchdog, Auto-Delete worker heartbeats, **Bot Health Audit** status & active `bot_cleanups` purge queue, scheduled deletions queue, Stars revenue, manual Run Cleanup / Wake Poller / Run Bot Health Check / Purge Done triggers, and 1-tap Force-Join cache clearing (`global` / `bot` / `all`).
4. **Broadcast Studio (Admin-Only)**: Runs on an isolated `runBroadcast` background task with per-job `kv` locks (completely independent of auto-deletions & Poller). Supports target selection, Chat Type & Language filters, Excluded Chat IDs, Text (`sendMessage`) & Copy Message (`copyMessage`), multi-row Inline Keyboard button builder, 1-click Test Preview, **Scheduled Broadcasts** (`scheduledAt` triggered by `pollerWatchdog`), **Saved Message Templates** (`broadcast_templates`), live 3s auto-refreshing progress, and Pause/Resume/Stop/Delete controls.
5. **Global Sponsor Force-Join**: CRUD for sponsor channels (`real_check` via Manager Bot `api.getChatMember` by default + `soft_once` / `soft_cooldown`, `applyOn`, impression cap, **campaign Start/End schedule `startsAt`/`endsAt`**; delete guarded by `ConfirmDialog`).
6. **Managed Bots**: Search, paginate, CSV export, **Bot Detail Modal** (owner, vaults, sub-admins, Stars earned, recent files), suspend/unsuspend, or delete.
7. **Users**: Search, paginate, CSV export, **User Detail Modal** (VIP status, owned bots, Stars payments, **Direct Message** sender), toggle ban, and grant extra bot slots (`+1`).
8. **Audit Log (`AuditView.jsx`)**: Paginated & action-filterable log of all sensitive admin actions (`admin_audit_logs`).
9. **Admins (RBAC)**: Root admins grant/revoke granular permissions (including `audit.view` & `users.message`).
10. **Settings, VIP, Smart Alerts, Backup & Danger Zone**: Maintenance mode, **VIP Subscriptions (Telegram Stars)**, **Smart SuperAdmin Alerts**, Periodic Bot Health Audit & Auto-Purge, quotas/Stars/polling/support settings, **Root-only Config Export/Import JSON**, and **Root-SuperAdmin-only 3-step Factory Reset** (wipes all 24 tables + KV).
