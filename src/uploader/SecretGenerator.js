const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a URL-safe, non-numeric secret with a custom prefix (`f-` for file, `b-` for batch).
 */
export function generatePrefixedSecret(prefix = 'f', length = 12) {
  let raw = '';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  for (let i = 0; i < length; i++) {
    raw += ALPHABET[bytes[i] % ALPHABET.length];
  }
  if (/^\d+$/.test(raw)) {
    raw = `a${raw.slice(1)}`;
  }
  return `${prefix}-${raw}`;
}

export function generateFileSecret(length = 12) {
  return generatePrefixedSecret('f', length);
}

export function generateBatchSecret(length = 12) {
  return generatePrefixedSecret('b', length);
}
