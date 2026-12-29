---
name: system-architecture
description: Guides architecture, Android-like Activity/Intent navigation, RichMessage UI, modular i18n, PV-only guards, RateLimiter, and database conventions for Upminal Serverless.
---

# Upminal Serverless — System Architecture

## Directory Map
- `src/core/activity/`: `Activity`, `Intent`, `ActivityRegistry`, `NavigationManager` (persisted in `user_sessions`).
- `src/core/ui/RichMessage.js`: HTML RichMessage builder, `InlineKeyboard` (`style`, `copy_text`, `web_app`), `ReplyKeyboard` (`request_managed_bot`, `request_users`).
- `src/core/i18n/I18n.js` + `src/locales/{core,manager,uploader,admin}/{fa,en}.json`: Modular bilingual localization (100% key parity enforced by `test/i18n.test.js`).
- `src/core/limits/RateLimiter.js`: Anti-spam rate limiter using `sdk/cache` (`cache.incr`, zero DB writes).
- `src/core/chat/ChatTracker.js`: Manager Bot user/chat tracking (`active`/`blocked`/`left`, `isBanned`, `extraBotSlots`, language persistence).
- `src/core/auth/AdminManager.js`: Root admins (`.env` `SUPERADMIN_ID`) + DB RBAC (`platform_admins`).
- `src/core/settings/PlatformSettings.js`: Runtime JSON settings (`platform_settings`).
- `src/activities/`: 14 button-driven Manager Bot screens registered in `registerActivities.js` (including `BotRelayActivity` and `MyVaultsActivity`).
- `src/handlers/`: Manager Bot entrypoints (`message`, `callback_query`, `managed_bot`, `my_chat_member`, `pre_checkout_query`) — strictly PV-only (`chat.type === 'private'`) for messages & callbacks.
- `tgcloud/schema.js`: 20-table SQLite schema (no foreign keys; cascade integrity & safe `select -> update / insert` upserts in app code).

## Adding a New Manager Bot Screen
1. Create `src/activities/<Name>Activity.js` extending `Activity`.
2. Register it in `src/activities/registerActivities.js`.
3. Add localized keys in both `src/locales/manager/fa.json` and `en.json`.
4. Render using `richMessage()` and `inlineKeyboard()`.
5. Update docs per `.agents/rules/doc-sync-rules.md`.
