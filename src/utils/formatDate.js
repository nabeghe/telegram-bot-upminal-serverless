/**
 * Formats a Unix timestamp (seconds) as a localized date string.
 * Uses Jalali (Solar Hijri) calendar for Persian (`fa`) and ISO `YYYY-MM-DD` for English (`en`).
 */
export function formatShortDate(unixSec, lang = 'fa') {
  const sec = Number(unixSec || 0);
  if (!Number.isFinite(sec) || sec <= 0) return '-';
  const date = new Date(sec * 1000);
  if (lang === 'fa') {
    try {
      return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone: 'Asia/Tehran',
      }).format(date);
    } catch {
      // Fallback to ISO date if Intl Persian calendar is unavailable
    }
  }
  return date.toISOString().slice(0, 10);
}
