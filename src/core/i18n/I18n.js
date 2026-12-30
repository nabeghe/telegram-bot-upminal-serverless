import coreFa from '../../locales/core/fa.json';
import coreEn from '../../locales/core/en.json';
import managerFa from '../../locales/manager/fa.json';
import managerEn from '../../locales/manager/en.json';
import uploaderFa from '../../locales/uploader/fa.json';
import uploaderEn from '../../locales/uploader/en.json';
import adminFa from '../../locales/admin/fa.json';
import adminEn from '../../locales/admin/en.json';

const BUNDLES = {
  fa: {
    core: coreFa,
    manager: managerFa,
    uploader: uploaderFa,
    admin: adminFa,
  },
  en: {
    core: coreEn,
    manager: managerEn,
    uploader: uploaderEn,
    admin: adminEn,
  },
};

export const SUPPORTED_LANGS = ['fa', 'en'];

export function normalizeLang(code, fallback = 'fa') {
  if (!code || typeof code !== 'string') return fallback;
  const short = code.trim().toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(short) ? short : fallback;
}

function getNested(obj, path) {
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur && typeof cur === 'object' && Object.hasOwn(cur, part)) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function interpolate(template, params = {}) {
  if (typeof template !== 'string') return '';
  const safeParams = params && typeof params === 'object' ? params : {};
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (safeParams[key] === undefined || safeParams[key] === null) return match;
    return String(safeParams[key]);
  });
}

export class I18n {
  t(fullKey, params = {}, lang = 'fa') {
    const normLang = normalizeLang(lang, 'fa');
    const [section, ...rest] = String(fullKey).split(':');
    const path = rest.length > 0 ? rest.join(':') : section;
    const ns = rest.length > 0 ? section : 'core';

    const primary = getNested(BUNDLES[normLang]?.[ns], path);
    if (primary !== undefined) return interpolate(primary, params);

    const fallback = getNested(BUNDLES.en?.[ns], path) ?? getNested(BUNDLES.fa?.[ns], path);
    if (fallback !== undefined) return interpolate(fallback, params);

    return fullKey;
  }

  getBundles() {
    return BUNDLES;
  }
}

export const i18n = new I18n();
