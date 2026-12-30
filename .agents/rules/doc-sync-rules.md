# Documentation & Agent Knowledge Sync Rule

After every meaningful feature addition, schema change, new Activity, new Admin Mini App tab, or build/deploy workflow change:
1. Review and update the in-bot **Complete Guide** (`src/activities/HelpActivity.js` and `help.*` keys in `src/locales/manager/fa.json` & `en.json`) whenever any user-facing feature, command, menu flow, limit, or capability is added, changed, or removed (keep it structured by sections and concise — never a cluttered wall of text).
2. **Mandatory README Feature Sync** (see `.agents/rules/readme-feature-sync.md`): Whenever ANY feature is added, changed, or removed (for either Platform Admins or Users/End-Users), update `README.md` in the same change so both feature lists and the project structure stay 100% accurate.
3. Review and update the Upminal Serverless section at the bottom of `AGENTS.md` if architecture, invariants, or module boundaries changed.
4. Review and update the relevant `.agents/skills/*/SKILL.md` and `.agents/rules/*.md` files so AI coding assistants stay synchronized with the codebase.
5. Run `npm test && npm run build` to confirm all tests and bundles pass before finishing.
