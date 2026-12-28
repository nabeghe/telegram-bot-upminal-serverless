import { i18n, interpolate } from '../core/i18n/I18n.js';
import { escapeHtml } from '../core/ui/RichMessage.js';

/**
 * Resolves a Managed Bot message template (custom per-bot override -> localized default)
 * and safely interpolates `{variables}` (HTML-escaping user-supplied values).
 */
export function formatUploaderMessage(key, vars = {}, botSettings = {}, lang = 'fa') {
  const custom = botSettings?.messages?.[key];
  const template = custom && String(custom).trim().length > 0
    ? String(custom)
    : i18n.t(`uploader:${key}`, {}, lang);

  const safeVars = {};
  for (const [k, v] of Object.entries(vars || {})) {
    safeVars[k] = escapeHtml(v);
  }
  return interpolate(template, safeVars);
}
