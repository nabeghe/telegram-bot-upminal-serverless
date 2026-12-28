# Rich Messages, Keyboards & Modular i18n Rules

1. **Rich Messages Everywhere**:
   - Never send raw unformatted plain-text responses in the Manager Bot.
   - Use `RichMessage` (`src/core/ui/RichMessage.js`) with `parse_mode: 'HTML'`, `<blockquote>` / `<blockquote expandable>`, key-value cards, and `link_preview_options: { is_disabled: true }`.
   - Always escape user-provided strings with `escapeHtml()`.
2. **Styled Keyboards**:
   - Use `InlineKeyboard` / `ReplyKeyboard` builders from `src/core/ui/RichMessage.js`.
   - Apply semantic Bot API button styles (`primary` for main actions, `success` for confirmations/launch, `danger` for destructive actions), `copy_text` for download links, `web_app` for Admin Mini App, and `request_managed_bot` for creating Managed Bots.
3. **Modular Bilingual i18n (`fa` / `en`)**:
   - Never hardcode user-facing strings in Activities or Handlers.
   - Place keys in the matching section file under `src/locales/{core,manager,uploader,admin}/{fa,en}.json`.
   - Maintain 100% key parity between `fa.json` and `en.json` (verified by `test/i18n.test.js`).
