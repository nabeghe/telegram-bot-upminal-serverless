# In-Bot Help Guide Sync Rule

Whenever a significant or user-facing change is made to Upminal Serverless — including new or modified Manager Bot screens, uploader commands (e.g. `/batch`, `/myfiles`), link security/limit options, vault/relay workflows, force-join modes, sub-admin capabilities, quota/Stars billing, or main-menu flows:

1. **Review `src/activities/HelpActivity.js` and `src/locales/manager/{fa,en}.json` (`help.*`):**
   - Update the relevant help section so user-facing documentation always matches actual bot behavior.
   - If a major new feature area does not fit cleanly into an existing section, add a new dedicated section to `HELP_SECTIONS` in `HelpActivity.js` with matching bilingual keys in both `fa.json` and `en.json`.
   - If a feature or command is removed or renamed, remove or update its mention in the guide immediately.
2. **Keep the guide structured, clear, and uncluttered:**
   - Organize content into short, focused topic sections navigated via inline buttons — never dump a single long wall of text into one message.
   - Use concise bullet points with `● ` (never `• `) and clean HTML formatting (`<b>`, `<code>`) inside `RichMessage` (remember `{ raw: true }` on `.quote()` when using HTML).
   - Wrap UI button, menu, and section names in guillemets (`«...»`) so users can scan and recognize exact navigation labels effortlessly.
   - Never mention `@BotFather` in user-facing bot strings, and always clearly distinguish between "the current bot" (management panel) and the user's own independent uploader bot.
   - Keep all user-facing terminology Telegram-policy-safe: frame Relay Bots and Independent Vaults around **permanent links, rebranding, seamless migration, and backup/redundancy** — never use terms like "Anti-Ban", "ضدحذف", "فیلتر", or "اگر ربات مسدود شد".
3. **Verify parity & tests:**
   - Ensure 100% key parity between `src/locales/manager/fa.json` and `src/locales/manager/en.json` and run `npm test` (`test/i18n.test.js` enforces parity).
