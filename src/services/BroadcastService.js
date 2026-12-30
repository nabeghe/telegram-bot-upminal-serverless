import { eq, gt, inArray, notInArray, sql } from 'sdk/db';

export const VALID_CHAT_TYPES = ['private', 'group', 'supergroup', 'channel'];
export const VALID_LANGUAGES = ['all', 'fa', 'en'];
export const VALID_BUTTON_STYLES = ['primary', 'success', 'danger'];

/**
 * Parses an array or comma/whitespace/newline-separated string of Telegram Chat IDs
 * (supports negative IDs like -1001234567890) into a deduplicated array of integers.
 */
export function parseExcludeChatIds(raw) {
  if (!raw) return [];
  const tokens = Array.isArray(raw)
    ? raw.map((x) => String(x ?? '').trim())
    : String(raw)
        .split(/[\s,;]+/)
        .map((s) => s.trim());

  const seen = new Set();
  const out = [];
  for (const tok of tokens) {
    if (!tok) continue;
    if (!/^-?\d+$/.test(tok)) continue;
    const num = Number(tok);
    if (!Number.isSafeInteger(num) || num === 0) continue;
    if (!seen.has(num)) {
      seen.add(num);
      out.push(num);
    }
    if (out.length >= 500) break;
  }
  return out;
}

/**
 * Normalizes audience filters for broadcast targeting.
 */
export function normalizeBroadcastFilters(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawTypes = Array.isArray(src.chatTypes) ? src.chatTypes : ['private'];
  const chatTypes = [...new Set(rawTypes.filter((t) => VALID_CHAT_TYPES.includes(t)))];
  if (chatTypes.length === 0) chatTypes.push('private');

  const language = VALID_LANGUAGES.includes(src.language) ? src.language : 'all';
  const excludeChatIds = parseExcludeChatIds(src.excludeChatIds);

  return {
    chatTypes,
    language,
    excludeChatIds,
  };
}

/**
 * Normalizes inline keyboard rows and delivery options.
 * Supports multi-row inline keyboards with `url` and `copy_text` buttons + Telegram styles.
 */
export function normalizeBroadcastOptions(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawRows = Array.isArray(src.buttons) ? src.buttons : [];
  const buttons = [];

  for (const row of rawRows.slice(0, 8)) {
    if (!Array.isArray(row)) continue;
    const cleanRow = [];
    for (const btn of row.slice(0, 4)) {
      if (!btn || typeof btn !== 'object') continue;
      const text = String(btn.text || '').trim().slice(0, 64);
      const type = btn.type === 'copy_text' ? 'copy_text' : 'url';
      const value = String(btn.value || '').trim().slice(0, 512);
      if (!text || !value) continue;
      if (type === 'url' && !/^(https?:\/\/|tg:\/\/)/i.test(value)) continue;
      const style = VALID_BUTTON_STYLES.includes(btn.style) ? btn.style : '';
      cleanRow.push({ text, type, value, ...(style ? { style } : {}) });
    }
    if (cleanRow.length > 0) buttons.push(cleanRow);
  }

  return {
    buttons,
    disablePreview: src.disablePreview !== false,
    disableNotification: Boolean(src.disableNotification),
    protectContent: Boolean(src.protectContent),
    captionOverride: String(src.captionOverride || '').trim().slice(0, 1024),
  };
}

/**
 * Builds Telegram Bot API `reply_markup` (`InlineKeyboardMarkup`) from normalized button rows.
 */
export function buildBroadcastReplyMarkup(buttons = []) {
  if (!Array.isArray(buttons) || buttons.length === 0) return undefined;
  const inline_keyboard = [];
  for (const row of buttons) {
    if (!Array.isArray(row) || row.length === 0) continue;
    const tgRow = [];
    for (const btn of row) {
      if (!btn?.text || !btn?.value) continue;
      const tgBtn =
        btn.type === 'copy_text'
          ? { text: btn.text, copy_text: { text: btn.value } }
          : { text: btn.text, url: btn.value };
      if (btn.style && VALID_BUTTON_STYLES.includes(btn.style)) {
        tgBtn.style = btn.style;
      }
      tgRow.push(tgBtn);
    }
    if (tgRow.length > 0) inline_keyboard.push(tgRow);
  }
  return inline_keyboard.length > 0 ? { inline_keyboard } : undefined;
}

/**
 * Builds Drizzle WHERE conditions for `chats` or `botChats` matching broadcast target & filters.
 */
export function buildRecipientWhereConditions(
  table,
  { targetType = 'manager', targetBotId = null, activeBotIds = null, filters = {}, cursorRowId = null } = {},
) {
  const norm = normalizeBroadcastFilters(filters);
  const conditions = [
    eq(table.status, 'active'),
    eq(table.isBanned, false),
  ];

  if (norm.chatTypes.length === 1) {
    conditions.push(eq(table.type, norm.chatTypes[0]));
  } else {
    conditions.push(inArray(table.type, norm.chatTypes));
  }

  if (norm.language !== 'all') {
    conditions.push(eq(table.languageCode, norm.language));
  }

  if (targetType === 'single_bot' && targetBotId) {
    conditions.push(eq(table.botId, Number(targetBotId)));
  } else if (targetType === 'all_bots' && Array.isArray(activeBotIds) && activeBotIds.length > 0) {
    if (activeBotIds.length > 200) {
      conditions.push(sql`${table.botId} IN (SELECT bot_id FROM managed_bots WHERE status = 'active')`);
    } else {
      conditions.push(inArray(table.botId, activeBotIds.map(Number)));
    }
  }

  // Apply SQL NOT IN for all parsed exclude IDs (capped at 500, safely under SQLite's bind limit)
  if (norm.excludeChatIds.length > 0 && norm.excludeChatIds.length <= 500) {
    conditions.push(notInArray(table.chatId, norm.excludeChatIds));
  }

  if (cursorRowId !== null && cursorRowId !== undefined) {
    conditions.push(gt(table.id, Number(cursorRowId)));
  }

  return conditions;
}

/**
 * Delivers a single broadcast message via `sendMessage` or `copyMessage` (with optional inline keyboard).
 * Works uniformly with both Manager Bot `sdk.api` and child `BotApiClient`.
 */
export async function deliverBroadcastMessage(sender, targetChatId, job) {
  const options = normalizeBroadcastOptions(job.options || {});
  const replyMarkup = buildBroadcastReplyMarkup(options.buttons);
  const mode = job.mode === 'copy' ? 'copy' : 'text';

  if (mode === 'copy') {
    const params = {
      chat_id: targetChatId,
      from_chat_id: Number(job.sourceChatId),
      message_id: Number(job.sourceMessageId),
    };
    if (options.captionOverride) {
      params.caption = options.captionOverride;
      params.parse_mode = 'HTML';
    }
    if (options.disableNotification) params.disable_notification = true;
    if (options.protectContent) params.protect_content = true;
    if (replyMarkup) params.reply_markup = replyMarkup;
    return sender.copyMessage(params);
  }

  const params = {
    chat_id: targetChatId,
    text: String(job.text || ''),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: Boolean(options.disablePreview) },
  };
  if (options.disableNotification) params.disable_notification = true;
  if (options.protectContent) params.protect_content = true;
  if (replyMarkup) params.reply_markup = replyMarkup;
  return sender.sendMessage(params);
}
