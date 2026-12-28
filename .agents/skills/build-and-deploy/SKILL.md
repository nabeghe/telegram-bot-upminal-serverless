---
name: build-and-deploy
description: Build, test, migrate, and deploy workflow for Upminal Serverless using esbuild, Vite, Vitest, and tgcloud CLI.
---

# Build & Deploy Workflow

1. Copy `.env.example` to `.env` and set `SUPERADMIN_ID` (and optional `NAME_FA`, `NAME_EN`, `MINIAPP_URL`).
2. Run unit/integration tests:
   ```bash
   npm test
   ```
3. Build bot modules (`src/` -> `tgcloud/`) and Admin Mini App (`src/webapp/` -> `dist/`):
   ```bash
   npm run build
   ```
   `scripts/build.js` injects `.env` constants, minifies all modules via `esbuild`, builds `dist/` via Vite, and enforces Telegram Serverless's 1 MB isolate limit per module.
4. Deploy code, schedules, and static Mini App:
   ```bash
   npm run deploy
   ```
5. Apply database migrations whenever `tgcloud/schema.js` changes:
   ```bash
   npm run migrate
   ```
6. Inspect live task queues and schedules:
   ```bash
   npm run tasks
   ```
