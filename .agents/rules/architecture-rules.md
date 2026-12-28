# Upminal Serverless Architecture Rules

1. **Source vs. Build Output**:
   - Write all bot, uploader, task, and Mini App source code under `src/`.
   - Never manually edit compiled files in `tgcloud/handlers/`, `tgcloud/endpoints/`, `tgcloud/tasks/`, or `dist/`. Always run `npm run build`.
   - `tgcloud/schema.js` is the single hand-maintained database schema file.
2. **1 MB Module Isolate Limit**:
   - Every generated JS module under `tgcloud/` MUST remain under `1,048,576` bytes (`scripts/build.js` enforces this).
3. **Database Rules (`tgcloud`)**:
   - Always `await` every `db` call.
   - Never declare `.references()` or `foreignKey()` in `tgcloud/schema.js`; enforce cascade deletes in `src/services/ManagedBotService.js`.
   - Drop columns/tables only with `.deprecated('reason')`.
4. **Android-like Activity Navigation**:
   - Stateful Manager Bot screens extend `Activity` (`src/core/activity/Activity.js`) and are registered in `src/activities/registerActivities.js`.
   - Out-of-activity global triggers (`/start`, `/admin`, `managed_bot_created`, `nav:home`, `nav:back`, `lang:toggle`) are handled in `src/handlers/`.
5. **Pure Serverless Managed Bots**:
   - Child Managed Bots are polled via `src/tasks/pollManagedBots.js` (guarded by `kv` atomic lease + `pollerWatchdog` cron).
   - Auto-deletions use `src/tasks/deleteMessages.js` via `tasks.enqueue(..., { delay })` with `cleanupDeletions` cron fallback.
