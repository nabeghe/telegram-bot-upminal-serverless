# AGENTS.md

Orientation for AI coding assistants (and humans) working in this project.
This file is auto-loaded by Claude Code, Cursor, and similar tools — keep it short
and true. For the full SDK reference (db, Bot API, fetch, tasks), see
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this project is

A **Telegram Mini App bot** running on Telegram's serverless platform. You write
JavaScript modules (database schema, shared library code, update handlers,
Mini App endpoints, background tasks); the
platform runs them in a V8 isolate. The `tgcloud` CLI syncs this local project
with the bot's cloud environment — think `wrangler`/`vercel` + `drizzle-kit`.

There is no server to run locally and no `node_modules` to import from at runtime:
the only things available inside a module are the platform SDK and other modules
in this project.

## Layout

Everything the platform runs lives in the **`tgcloud/`** folder. The rest of the
project root is yours (a mini-app front-end, config, docs).

| Path                  | What it is                                                        |
|-----------------------|-------------------------------------------------------------------|
| `tgcloud/schema.js`   | Database schema — tables as **named exports**. One file.          |
| `tgcloud/lib/`        | Shared modules. Subdirectories allowed (`lib/internal/util.js`).  |
| `tgcloud/handlers/`   | Update handlers, **one level only**. Names match Telegram Bot API update types (`message`, `callback_query`, …). |
| `tgcloud/endpoints/`  | Functions the Mini App calls (`POST /api/<name>`), **one level only**. |
| `tgcloud/tasks/`      | Background tasks, **one level only**. Run when code calls `tasks.enqueue('<name>', …)` or a schedule fires. |
| `tgcloud.jsonc`       | Project config. `"static"` names the build folder hosted as the Mini App; `"schedules"` runs tasks on cron. |
| `docs/`               | Reference docs (this project's, for you). Not deployed.           |
| `.tgcloud/`           | CLI state (credentials, snapshot, cached layout). **Never edit or read from here** — it's gitignored machine state. |

Only `.js` files under `tgcloud/` (`schema.js`, `lib/`, `handlers/`, `endpoints/`, `tasks/`) are deployed
as code, plus — when `tgcloud.jsonc` declares them — the schedules and the
front-end's build folder as the Mini App's static files. Everything else (Markdown, config, `.tgcloud/`, the
front-end's sources) is local-only. Module names are relative to `tgcloud/`: the
file `tgcloud/handlers/message.js` is the module `handlers/message`.

## Mini App front-end

If the project root holds a front-end (Vite, React, Vue, …), its **build output**
is deployed next to the bot and served as the Mini App at
`https://app<app_id>.tgcloud.ai/` — `push` prints the exact URL.

- `tgcloud.jsonc` → `{ "static": { "source": "dist" } }` — `source` names the
  build folder; the other keys of the `static` object are the serving config
  (e.g. `"spa": true` serves `index.html` for unknown extension-less paths —
  client-side routing; `immutable`, `headers`, `redirects`). `tgcloud init` writes
  the file when it recognizes the front-end; after that it's a normal project
  file. JSON with comments and trailing commas (a project may use a strict-JSON
  `tgcloud.json` instead — never both). `"static": "dist"` is accepted as a
  shorthand for `{ "source": "dist" }`.
  `"static": false` removes the deployed site on the next push.
- **Build before you push.** `push` uploads the folder as it is on disk; it never
  runs the build. `npm run deploy` (build + push) is the safe default.
- The front-end is ordinary browser code with npm packages — none of the
  `tgcloud/` module rules apply to it, and `tgcloud/` modules can't import it.
  It talks to the bot's code only through **endpoints** (below).
- The site is served from the host root, so the bundler's default `base` (`/`)
  is right. Don't add `X-Frame-Options` or a restrictive `frame-ancestors`:
  Telegram Web opens Mini Apps in an iframe.

## Endpoints — the Mini App's server side

`tgcloud/endpoints/<name>.js` is called by the Mini App as `POST /api/<name>` on
the same host as the static site. Use it for anything the front-end can't do
itself: the database, the Bot API, secrets.

- `export default async function (input, ctx)` — `input` is the JSON body (an
  object); the return value goes back as JSON.
- `ctx.initData` is the Mini App's init data **verified by the platform** (same
  shape as `Telegram.WebApp.initDataUnsafe`): `ctx.initData.user` is the caller.
  There is no `ctx.user`. Invalid init data → `401`, the endpoint never runs.
- Refuse with `throw new EndpointError('Out of stock', { code: 'OUT_OF_STOCK' })`
  (`import { EndpointError } from 'sdk'`) → `400`, the Mini App gets
  `description` + `parameters`. Any other exception → generic `500`; never
  rely on its message reaching the client.
- Front-end call: `Telegram.WebApp.Serverless.call('<name>', input, (err, result) => …)`
  from the official `telegram-web-app.js` — it sends the init data; `err` has
  `message` (description), `type` (`'ENDPOINT_ERROR'` for your `EndpointError`)
  and `parameters`. Don't hand-roll `fetch` + init data.
- Names: letters, digits, `_`, not starting with a digit (`getProfile`).
  Scaffold with `npx tgcloud add endpoints/<name>`; test with
  `npx tgcloud run endpoints/<name> '{}' --ctx '{ initData: { user: { id: 1 } } }'`.

## Tasks — background work, delays, cron

`tgcloud/tasks/<name>.js` runs in the background, outside any update or Mini App
call. **There are no timers in the runtime (`setTimeout` does not exist)** — "do
it later" is always a task. Full reference: [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

- `export default async function (input, ctx)` — `input` is the JSON object that
  was enqueued; `ctx.task` is `{ name, enqueued_at, run_at }` (unix seconds),
  plus `schedule: { name, time }` when a schedule started it. No user in `ctx`
  — pass ids in `input`. The return value is ignored.
- Enqueue from any module: `await tasks.enqueue('<name>', input, { delay })`
  (`import { tasks } from 'sdk'`). `delay` is in **seconds**; `at` is **unix
  seconds** or a `Date` — never `Date.now()` (milliseconds → `AT_MILLISECONDS`).
  At most 24 h ahead, 10 enqueues per run. A refusal throws `TaskError`
  (`.type`, `.description`, `.parameters`).
- The task must be **deployed** before it can be enqueued (`TASK_NOT_FOUND`
  otherwise) — `push` first.
- **A task runs at most once. No automatic retries** — a task that throws is
  not started again.
- No task id, no cancel, no list. To "cancel", store a marker in the database
  and make the task check it when it starts. To retry or continue a long job,
  the task enqueues itself (`tasks.enqueue(ctx.task.name, { cursor }, { delay })`).
- **Schedules** live in `tgcloud.jsonc`:
  `"schedules": { "<name>": { "task": "<task>", "cron": "0 6 * * *" } }`
  (optional `"input"`: a JSON object, `"enabled": false`). Cron has 5 fields,
  **UTC only**, minimum one minute. The block is the
  **full set**: `push` removes deployed schedules missing from it, `{}` removes
  all, and no block at all leaves the deployed ones alone. Only a full
  `npx tgcloud push` (no file arguments) deploys schedules.
- Scaffold with `npx tgcloud add tasks/<name>`; test with
  `npx tgcloud run tasks/<name> '{ chatId: 1 }'` — it runs the local code at
  once, bypassing the queue (`ctx.task` is empty unless passed via `--ctx`).
  `npx tgcloud tasks` shows the queue and the schedules.

## Module system — the rules that bite

- **Import project modules by relative path WITH the `.js` extension; import
  the SDK by name.** (from `tgcloud/handlers/message.js`:)
  - ✅ `import { users } from '../schema.js'`
  - ✅ `import { addItem } from '../lib/cart.js'`
  - ✅ `import { db, api, fetch } from 'sdk'` / `import { eq, sql } from 'sdk/db'`
  - ❌ `import { users } from '../schema'` → a relative import must end in `.js`
  - ❌ `import x from '../../src/x.js'` → nothing outside `tgcloud/` is reachable
  - A module's *name* is its path inside `tgcloud/` without `.js` (`lib/cart`);
    `tgcloud run` takes it, and `from 'lib/cart'` (no extension) also resolves —
    but write relative imports.
- **No filesystem, no npm packages** at runtime. Only `sdk` (and its submodules
  like `sdk/db`) and your own project modules exist.
- A handler module's `export default` is what the platform invokes, with the
  update's **payload** as the first argument — for `handlers/message` that's the
  `Message` (i.e. `update.message`), for `handlers/callback_query` the
  `CallbackQuery`, and so on. The full `Update` (with `update_id`) is on the
  second argument: `ctx.update`. An endpoint's and a task's `export default`
  get `(input, ctx)` — see *Endpoints* and *Tasks* above.

## Platform SDK (`import … from 'sdk'`)

- **`db`** — the database (query builder + schema DSL). Full API: [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).
- **`api`** — the Telegram Bot API. `api.<method>({...})` (e.g. `api.sendMessage`,
  `api.getMe`) returns the **unwrapped** result and **throws `BotApiError`** on
  failure (`import { BotApiError } from 'sdk'`; it has `.code`/`.description`/`.parameters`).
- **`fetch`** — outbound HTTP, web-`fetch`-like (`res.status/ok`, `res.json()`,
  `res.text()`, streaming via `for await`, redirects followed).
- **`cache`** / **`kv`** — key-value stores with the same methods (`get`, `set`, `add`,
  `incr`, `compareAndSwap`, …). `cache` is fast and **may lose a value at any
  moment**; `kv` keeps it until deleted. Values are JSON, `ttl` is in seconds.
  A miss is `null`/`false`; a refusal throws `CacheError`/`KvError`.
  Full API: [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).
- **`EndpointError`** — the one way an endpoint refuses a call (see *Endpoints*).
- **`tasks`** — `tasks.enqueue(name, input?, { delay | at }?)` queues a background
  task; throws **`TaskError`** when refused (see *Tasks*).

## Database — the rules that bite

Full API in [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md). The non-obvious parts:

- **Every DB call is async — always `await`.** `.all()`, `.get()`, `.values()`,
  `.run()`, `db.$count()` and the raw `db.run/all/get` all return Promises.
- **No foreign keys.** `.references()` and `foreignKey()` **throw at declaration**
  — the runtime runs with FKs off, so they'd be silently inert. Enforce integrity
  in application code (delete children before parents, etc.).
- **Drops happen only via `.deprecated('reason')`** on a column/table/index.
  Deleting the declaration does *not* drop anything.
- **Type changes aren't automatic** — do them by hand with `db.run(...)`.

## Deploy & migrate workflow

**Deploying never touches the database.** Schema sync is a separate, explicit step.

The CLI is a local dev-dependency, so run it with `npx tgcloud <command>` (or use
the `npm run` scripts in package.json — e.g. `npm run deploy`):

```
npx tgcloud status     # what changed locally vs the cloud
npx tgcloud push       # deploy modules (and schedules, and the static build) to the cloud
npx tgcloud migrate    # apply tgcloud/schema.js changes to the database (interactive)
npx tgcloud run <module> [args]   # execute a handler, endpoint or task server-side
npx tgcloud pull       # bring the local project in line with the cloud
npx tgcloud login      # link this project to a bot
npx tgcloud webhook    # show the bot's webhook and whether it matches your handlers
npx tgcloud tasks      # show the task queue and the schedules with their next run (UTC)
```

After you change `tgcloud/schema.js`, `push` reports what the DB *would* change but applies
nothing — run `npx tgcloud migrate` to actually apply it.

The platform manages the bot's webhook for you, derived from your deployed
`handlers/*`, and refreshes it on `push`. If it ever drifts — e.g. someone called
`setWebhook` with the raw bot token — `npx tgcloud webhook` shows the mismatch and
`npx tgcloud webhook sync` repairs it.

---

## Upminal Serverless Project Guidelines

1. **Source & Build Pipeline (`src/` → `tgcloud/` & `dist/`)**:
   - All bot handlers, endpoints, tasks, core libraries, and locales are authored in `src/` and bundled/minified into `tgcloud/` by `scripts/build.js` (`esbuild`). The Admin Mini App lives in `src/webapp/` and builds to `dist/` via Vite.
   - `tgcloud/schema.js` (21 tables, zero foreign keys) is the only hand-maintained file inside `tgcloud/`. Never manually edit generated files under `tgcloud/handlers/`, `tgcloud/endpoints/`, `tgcloud/tasks/`, or `dist/`.
   - Every generated module under `tgcloud/` must stay strictly under **1,048,576 bytes (1 MB)**; `scripts/build.js` enforces this automatically.
2. **Environment Configuration (`.env`)**:
   - `.env` (template in `.env.example`) holds `SUPERADMIN_ID`, `FACTORY_RESET_PASSWORD`, `NAME` / `NAME_FA` / `NAME_EN`, optional `MINIAPP_URL`, and platform defaults. `scripts/build.js` injects them via `esbuild` `define`.
3. **Android-like Activity Navigation, Rich UI & PV-Only Guard**:
   - Manager Bot screens (14 Activities) extend `Activity` (`src/core/activity/Activity.js`), are registered in `src/activities/registerActivities.js`, and persist their back-stack & state in `user_sessions`.
   - All Manager Bot responses must use `RichMessage` (`src/core/ui/RichMessage.js`) with HTML formatting, `<blockquote>` cards, and styled keyboards (`primary`, `success`, `danger`, `copy_text`, `web_app`, `request_managed_bot`, `request_users`).
   - All message/callback handlers strictly enforce **PV-Only (`chat.type === 'private'`)** and cache-based rate limiting (`src/core/limits/RateLimiter.js`).
   - All user-facing strings live in modular bilingual locale files (`src/locales/{core,manager,uploader,admin}/{fa,en}.json`) with 100% key parity.
4. **Managed Bots, Uploader Engine & Serverless Tasks**:
   - Child bots are created via `KeyboardButtonRequestManagedBot`, handled in `src/handlers/managed_bot.js` & `src/handlers/message.js` (`managed_bot_created`), and provisioned via `api.getManagedBotToken`.
   - Child bots run on pure Telegram Serverless via `src/tasks/pollManagedBots.js` (atomic `kv` lease + per-bot lock + parallel batches + adaptive intervals + `pollerWatchdog` cron).
   - Optional Anti-Ban Relay Bots (`role = 'relay'`, `targetBotId`) run via `src/uploader/RelayHandler.js` and `BotRelayActivity`; Vault Channels are **optional (backup & migration only)** — uploads work out of the box using the uploader's Private Chat (`chatId`, `message_id`) as the built-in default storage copy in `bot_file_vault_messages`, while active backup vaults (`bot_vault_channels` / `user_vaults`) replicate ahead of the PV fallback for redundancy and 1-tap cross-bot `transferFilesToBot()`.
   - Supports single files (`f-<secret>`), multi-file Batch/Pack uploads (`b-<secret>`, `bot_batches`, `/batch`), full in-bot panel (`InBotAdminPanel.js` with Quick/Guided/Batch upload, Search by Link, In-Bot Force-Join, Global Bot Settings with 10–60s auto-delete presets & global `protect_content`, and granular sub-admin permissions `upload|files|delete_files|force_join|settings|stats|admins`), optional auto-delete (`deleteMessages` + `cleanupDeletions`), `protect_content` (default `false`), per-file `password`, `max_downloads`, and `expires_at`.
   - Global Platform Sponsor Force-Join (`global_force_join_channels`) defaults to `real_check` via the Manager Bot (`sdk.api.getChatMember`) with DB TTL caching (`global_force_join_members`) and admin cache flush controls; `soft_once` and `soft_cooldown` remain available for external links. Per-bot and global force-join channels support `applyOn` (`uploader` / `relay` / `both`).
   - Free bot quota (`freeBotsPerUser`) + Telegram Stars (`XTR`) extra bot slots & VIP subscriptions (`vipEnabled`, `vipStarPrice`, `vipDurationDays`, `vipExtraBotSlots`, `vipSkipSponsor`, `vipRequireForPaidFiles` with free-mode toggle and `/start buy_vip` deep-link + Admin Mini App `setUserVip` free grant/revoke) are handled via `src/handlers/pre_checkout_query.js`, `src/handlers/message.js` (`successful_payment`), `src/services/ManagedBotCascade.js`, and `star_payments`.
   - Admin-Only background broadcasts run on an isolated `src/tasks/runBroadcast.js` worker (`broadcast_jobs` + `src/services/BroadcastService.js`) with per-job `kv` locks (`broadcast:lock:<jobId>`), 24h (`86400s`) clamped retry delays, automatic crash recovery via `pollerWatchdog` (`* * * * *`), targeting Manager Bot, a single Managed Bot, or all active Managed Bots, with Chat Type & Language filters, Excluded Chat IDs, `sendMessage` & `copyMessage` modes, multi-row inline keyboard buttons for all modes, Test Preview, and Pause/Resume/Stop/Delete controls.
   - Auto-deletion (`src/tasks/deleteMessages.js` + `src/tasks/cleanupDeletions.js`) supports both exact-delay single-chat delivery enqueues and high-scale multi-chat/multi-bot parallel batching (`{ items: [...] }`) with self-chaining backlog draining (`<= 8` enqueues/run). Periodic Bot Availability Audits (`src/tasks/checkBotsHealth.js`, hourly cron gated by admin-configurable `botHealthCheckIntervalHours` 1–720h) verify managed bots via `getMe` + `api.getManagedBotToken` and auto-purge deleted bots via high-scale chunked cascade deletion (`bot_cleanups` + `src/tasks/cleanupBotData.js`, watchdog-recovered). See `.agents/docs/serverless-background-tasks.md` and `.agents/skills/serverless-background-tasks/SKILL.md`.
5. **Admin Mini App & Factory Reset**:
   - `src/webapp/src/` is a modular Graphite/Zinc desktop-first console (`LayoutShell.jsx` + `useTelegramViewport.js` + 8 views under `views/`) featuring Telegram WebApp 8.0+ fullscreen mode & toggle, safe-area inset handling, a persistent collapsible right-side RTL desktop sidebar (left in LTR), desktop data tables, accessible `<dialog>` mobile drawer + Telegram `BackButton`, auto language sync with `chats.language_code`, Search & Pagination for Bots/Users, Live Jobs Monitor, Broadcast tab, and Root-SuperAdmin-only 3-step Factory Reset (`FACTORY_RESET_PASSWORD`).
6. **Documentation, In-Bot Guide & Knowledge Sync**:
   - Follow `.agents/rules/doc-sync-rules.md` and `.agents/rules/help-guide-sync.md`: after any significant or user-facing change, review and update the sectioned in-bot Help Guide (`src/activities/HelpActivity.js` + `src/locales/manager/{fa,en}.json`), `README.md`, this section of `AGENTS.md`, and `.agents/skills/*` / `.agents/rules/*`, then run `npm test && npm run build`.

