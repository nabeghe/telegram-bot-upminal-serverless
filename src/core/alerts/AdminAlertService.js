import { api, kv } from 'sdk';
import { adminManager } from '../auth/AdminManager.js';
import { platformSettingsService } from '../settings/PlatformSettings.js';
import { escapeHtml } from '../ui/RichMessage.js';

/**
 * Sends a deduplicated, KV-throttled operational alert to all Root SuperAdmins
 * via the Manager Bot when `alertsEnabled` is true.
 */
export async function sendAdminAlert({
  key,
  title,
  lines = [],
  cooldownSec = 1800,
  settings = null,
}) {
  try {
    const cfg = settings || (await platformSettingsService.getAll());
    if (cfg.alertsEnabled === false) return false;

    const superAdmins = adminManager.getSuperAdminIds();
    if (superAdmins.length === 0) return false;

    const cdKey = `alert:cd:${String(key || 'generic').slice(0, 80)}`;
    const ttl = Math.max(60, Math.min(2592000, Math.floor(cooldownSec)));
    const acquired = await kv.add(cdKey, 1, { ttl });
    if (!acquired) return false;

    const bodyLines = [
      `🚨 <b>${escapeHtml(title)}</b>`,
      '',
      ...lines.filter(Boolean).map((l) => `• ${escapeHtml(l)}`),
    ];
    const text = bodyLines.join('\n');

    await Promise.all(
      superAdmins.map((chatId) =>
        api
          .sendMessage({
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          })
          .catch(() => {}),
      ),
    );
    return true;
  } catch (err) {
    console.warn('sendAdminAlert failed:', err?.message || err);
    return false;
  }
}
