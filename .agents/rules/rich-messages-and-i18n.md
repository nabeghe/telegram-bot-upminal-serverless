# Rich Messages, Keyboards & Modular i18n Rules

1. **Rich Messages Everywhere**:
   - Never send raw unformatted plain-text responses in the Manager Bot.
   - Use `RichMessage` (`src/core/ui/RichMessage.js`) with `parse_mode: 'HTML'`, `<blockquote>` / `<blockquote expandable>`, key-value cards, and `link_preview_options: { is_disabled: true }`.
   - Always escape user-provided strings with `escapeHtml()`.
   - **List Bullet Character (Mandatory):** Always use `● ` (U+25CF Black Circle) instead of `• ` for bulleted list items in bot messages, cards, and help guides (keep `•` only for inline metadata separators like `@bot • active`).
2. **Styled Keyboards & Navigation Row Ordering**:
   - Use `InlineKeyboard` / `ReplyKeyboard` builders from `src/core/ui/RichMessage.js`.
   - Apply semantic Bot API button styles (`primary` for main actions, `success` for confirmations/launch, `danger` for destructive actions), `copy_text` for download links, `web_app` for Admin Mini App, and `request_managed_bot` for creating Managed Bots.
   - **Navigation Row Order (Mandatory):** In any inline keyboard row containing both **Home / Main Menu** (`nav:home` / `adm:home`) and **Back** (`nav:back` / back-to-list), **Home MUST be the first button (left)** and **Back MUST be the second button (right)**: `[🏠 منوی اصلی / Home] [⬅️ بازگشت / Back]`.
   - **Pagination Arrow Alignment:** Keep `◀️` visually on the left of Prev (`قبلی ◀️` in FA, `◀️ Prev` in EN) and `▶️` visually on the right of Next (`▶️ بعدی` in FA, `Next ▶️` in EN).
3. **Modular Bilingual i18n (`fa` / `en`)**:
   - Never hardcode user-facing strings in Activities or Handlers.
   - Place keys in the matching section file under `src/locales/{core,manager,uploader,admin}/{fa,en}.json`.
   - Maintain 100% key parity between `fa.json` and `en.json` (verified by `test/i18n.test.js`).
