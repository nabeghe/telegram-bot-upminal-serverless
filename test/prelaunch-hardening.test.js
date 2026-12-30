import { describe, it, expect } from 'vitest';
import { formatShortDate } from '../src/utils/formatDate.js';

describe('formatShortDate', () => {
  it('formats English dates as ISO YYYY-MM-DD', () => {
    // 2026-12-30T00:00:00Z
    const sec = Math.floor(Date.UTC(2026, 11, 30) / 1000);
    expect(formatShortDate(sec, 'en')).toBe('2026-12-30');
  });

  it('formats Persian dates using Jalali calendar', () => {
    // 2026-03-21T12:00:00Z -> 1405/01/01 (Farvardin 1, 1405)
    const sec = Math.floor(Date.UTC(2026, 2, 21, 12, 0, 0) / 1000);
    const out = formatShortDate(sec, 'fa');
    expect(out).toMatch(/۱۴۰۵|1405/);
  });

  it('returns dash for invalid timestamps', () => {
    expect(formatShortDate(0, 'fa')).toBe('-');
    expect(formatShortDate(null, 'en')).toBe('-');
  });
});
