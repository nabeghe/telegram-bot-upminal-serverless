import { describe, it, expect } from 'vitest';
import { i18n, normalizeLang, interpolate } from '../src/core/i18n/I18n.js';

function flattenKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('Modular Bilingual i18n (fa / en)', () => {
  it('normalizes language codes cleanly', () => {
    expect(normalizeLang('fa-IR')).toBe('fa');
    expect(normalizeLang('en-US')).toBe('en');
    expect(normalizeLang('de', 'fa')).toBe('fa');
    expect(normalizeLang(null, 'en')).toBe('en');
  });

  it('interpolates variables and resolves section keys', () => {
    expect(interpolate('Hello {name}!', { name: 'Ali' })).toBe('Hello Ali!');
    expect(i18n.t('manager:home.btn_my_bots', { count: 4 }, 'en')).toContain('4');
    expect(i18n.t('manager:home.btn_my_bots', { count: 4 }, 'fa')).toContain('4');
  });

  it('maintains 100% key parity between fa and en across all sections', () => {
    const bundles = i18n.getBundles();
    const sections = Object.keys(bundles.fa).sort();
    expect(sections).toEqual(Object.keys(bundles.en).sort());

    for (const sec of sections) {
      const faKeys = flattenKeys(bundles.fa[sec]);
      const enKeys = flattenKeys(bundles.en[sec]);
      expect(faKeys, `Key mismatch in section "${sec}"`).toEqual(enKeys);
    }
  });
});
