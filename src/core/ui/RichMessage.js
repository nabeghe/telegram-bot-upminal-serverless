/**
 * Rich Message & Styled Keyboard Builder for Telegram Bot API (HTML + Button Styles).
 *
 * Uses HTML parse_mode with semantic formatting:
 * - <b>, <i>, <code>, <pre>, <a href="...">, <blockquote>, <blockquote expandable>
 * - link_preview_options: { is_disabled: true } by default
 * - InlineKeyboardButton / KeyboardButton `style`: 'primary' | 'success' | 'danger'
 * - InlineKeyboardButton `copy_text`, `web_app`, `url`, `callback_data`
 * - KeyboardButton `request_managed_bot`
 */

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class RichMessage {
  constructor() {
    this._blocks = [];
    this._disablePreview = true;
  }

  /** Bold title header with icon */
  header(icon, title) {
    const prefix = icon ? `${icon} ` : '';
    this._blocks.push(`${prefix}<b>${escapeHtml(title)}</b>`);
    return this;
  }

  /** Plain escaped paragraph */
  text(content) {
    if (content) this._blocks.push(escapeHtml(content));
    return this;
  }

  /** Raw pre-formatted HTML line */
  raw(html) {
    if (html) this._blocks.push(String(html));
    return this;
  }

  /** Quote block (standard or expandable) */
  quote(content, { expandable = false, raw = false } = {}) {
    if (!content) return this;
    const body = raw ? String(content) : escapeHtml(content);
    const tag = expandable ? '<blockquote expandable>' : '<blockquote>';
    this._blocks.push(`${tag}${body}</blockquote>`);
    return this;
  }

  /** Key-value summary card inside a blockquote */
  card(entries = [], { expandable = false } = {}) {
    const lines = entries
      .filter((e) => e && e.label !== undefined)
      .map((e) => {
        const icon = e.icon ? `${e.icon} ` : '● ';
        const val = e.code
          ? `<code>${escapeHtml(e.value ?? '-')}</code>`
          : e.raw
            ? String(e.value ?? '-')
            : `<b>${escapeHtml(e.value ?? '-')}</b>`;
        return `${icon}${escapeHtml(e.label)}: ${val}`;
      });
    if (lines.length > 0) {
      const tag = expandable ? '<blockquote expandable>' : '<blockquote>';
      this._blocks.push(`${tag}${lines.join('\n')}</blockquote>`);
    }
    return this;
  }

  /** Subtle visual divider */
  divider() {
    this._blocks.push('━━━━━━━━━━━━━━');
    return this;
  }

  /** Italic hint / footer */
  hint(content) {
    if (content) this._blocks.push(`<i>${escapeHtml(content)}</i>`);
    return this;
  }

  /** Enable or disable link previews */
  linkPreview(enabled) {
    this._disablePreview = !enabled;
    return this;
  }

  /** Render final Bot API message payload fragment */
  build() {
    return {
      text: this._blocks.join('\n\n'),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: this._disablePreview },
    };
  }
}

export function richMessage() {
  return new RichMessage();
}

/**
 * Fluent Inline Keyboard Builder supporting Bot API `style` ('primary'|'success'|'danger'),
 * `copy_text`, `web_app`, `url`, and `icon_custom_emoji_id`.
 */
export class InlineKeyboard {
  constructor() {
    this._rows = [];
    this._current = [];
  }

  _push(btn) {
    this._current.push(btn);
    return this;
  }

  button(text, callbackData, opts = {}) {
    const btn = { text: String(text), callback_data: String(callbackData) };
    if (opts.style) btn.style = opts.style;
    if (opts.iconCustomEmojiId) btn.icon_custom_emoji_id = String(opts.iconCustomEmojiId);
    return this._push(btn);
  }

  url(text, url, opts = {}) {
    const btn = { text: String(text), url: String(url) };
    if (opts.style) btn.style = opts.style;
    if (opts.iconCustomEmojiId) btn.icon_custom_emoji_id = String(opts.iconCustomEmojiId);
    return this._push(btn);
  }

  copy(text, copyText, opts = {}) {
    const btn = { text: String(text), copy_text: { text: String(copyText) } };
    if (opts.style) btn.style = opts.style;
    if (opts.iconCustomEmojiId) btn.icon_custom_emoji_id = String(opts.iconCustomEmojiId);
    return this._push(btn);
  }

  webApp(text, url, opts = {}) {
    const btn = { text: String(text), web_app: { url: String(url) } };
    if (opts.style) btn.style = opts.style;
    if (opts.iconCustomEmojiId) btn.icon_custom_emoji_id = String(opts.iconCustomEmojiId);
    return this._push(btn);
  }

  row() {
    if (this._current.length > 0) {
      this._rows.push(this._current);
      this._current = [];
    }
    return this;
  }

  appendRows(rows = []) {
    this.row();
    for (const r of rows) {
      if (Array.isArray(r) && r.length > 0) {
        this._rows.push(r);
      }
    }
    return this;
  }

  buildRows() {
    this.row();
    return this._rows;
  }

  buildMarkup() {
    return { inline_keyboard: this.buildRows() };
  }
}

export function inlineKeyboard() {
  return new InlineKeyboard();
}

/**
 * Reply Keyboard Builder with first-class support for `request_managed_bot`
 * (`KeyboardButtonRequestManagedBot`) and button `style`.
 */
export class ReplyKeyboard {
  constructor(opts = {}) {
    this._rows = [];
    this._current = [];
    this._resize = opts.resize ?? true;
    this._oneTime = opts.oneTime ?? true;
    this._isPersistent = opts.isPersistent ?? false;
    this._placeholder = opts.placeholder || undefined;
  }

  requestManagedBot(text, { requestId, suggestedName, suggestedUsername, style = 'primary' } = {}) {
    const req = { request_id: Number(requestId || 1) };
    if (suggestedName) req.suggested_name = String(suggestedName).slice(0, 64);
    if (suggestedUsername) req.suggested_username = String(suggestedUsername).replace(/^@/, '').slice(0, 32);
    const btn = { text: String(text), request_managed_bot: req };
    if (style) btn.style = style;
    this._current.push(btn);
    return this;
  }

  requestUsers(
    text,
    {
      requestId = 2,
      maxQuantity = 1,
      userIsBot = false,
      requestName = true,
      requestUsername = true,
      style = 'primary',
    } = {},
  ) {
    const req = {
      request_id: Number(requestId),
      user_is_bot: Boolean(userIsBot),
      max_quantity: Number(maxQuantity),
      request_name: Boolean(requestName),
      request_username: Boolean(requestUsername),
    };
    const btn = { text: String(text), request_users: req };
    if (style) btn.style = style;
    this._current.push(btn);
    return this;
  }

  text(label, opts = {}) {
    const btn = { text: String(label) };
    if (opts.style) btn.style = opts.style;
    this._current.push(btn);
    return this;
  }

  webApp(label, url, opts = {}) {
    const btn = { text: String(label), web_app: { url: String(url) } };
    if (opts.style) btn.style = opts.style;
    this._current.push(btn);
    return this;
  }

  row() {
    if (this._current.length > 0) {
      this._rows.push(this._current);
      this._current = [];
    }
    return this;
  }

  buildMarkup() {
    this.row();
    const markup = {
      keyboard: this._rows,
      resize_keyboard: this._resize,
      one_time_keyboard: this._oneTime,
    };
    if (this._isPersistent) markup.is_persistent = true;
    if (this._placeholder) markup.input_field_placeholder = this._placeholder;
    return markup;
  }
}

export function replyKeyboard(opts) {
  return new ReplyKeyboard(opts);
}

export function removeKeyboard() {
  return { remove_keyboard: true };
}
