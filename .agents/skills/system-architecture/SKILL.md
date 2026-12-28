---
name: system-architecture
description: Guides architecture, Android-like Activity/Intent navigation, RichMessage UI, modular i18n, and database conventions for Upminal Serverless.
---

# Upminal Serverless — System Architecture

## Directory Map
- `src/core/activity/`: `Activity`, `Intent`, `ActivityRegistry`, `NavigationManager` (persisted in `user_sessions`).
- `src/core/ui/RichMessage.js`: HTML RichMessage builder, `InlineKeyboard` (`style`, `copy_text`, `web_app`), `ReplyKeyboard` (`request_managed_bot`).
- `src/core/i18n/I18n.js` + `src/locales/{core,manager,uploader,admin}/{fa,en}.json`: Modular bilingual localization.
- `src/core/chat/ChatTracker.js`: Manager Bot user/chat tracking (`active`/`blocked`/`left`, `isBanned`, language persistence).
- `src/core/auth/AdminManager.js`: Root admins (`.env` `SUPERADMIN_ID`) + DB RBAC (`platform_admins`).
- `src/core/settings/PlatformSettings.js`: Runtime JSON settings (`platform_settings`).
- `src/activities/`: 12 button-driven Manager Bot screens registered in `registerActivities.js`.
- `src/handlers/`: Manager Bot entrypoints (`message`, `callback_query`, `managed_bot`, `my_chat_member`).
- `tgcloud/schema.js`: 15-table SQLite schema (no foreign keys; cascade integrity in `src/services/ManagedBotService.js`).

## Adding a New Manager Bot Screen
1. Create `src/activities/<Name>Activity.js` extending `Activity`.
2. Register it in `src/activities/registerActivities.js`.
3. Add localized keys in both `src/locales/manager/fa.json` and `en.json`.
4. Render using `richMessage()` and `inlineKeyboard()`.
5. Update docs per `.agents/rules/doc-sync-rules.md`.
