const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a URL-safe, non-numeric secret with a custom prefix (`f-` for file, `b-` for batch).
 */
export function generatePrefixedSecret(prefix = 'f', length = 12) {
  const maxValid = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let raw = '';
  const hasCrypto = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function';
  while (raw.length < length) {
    const buf = new Uint8Array(Math.max(16, (length - raw.length) * 2));
    if (hasCrypto) {
      crypto.getRandomValues(buf);
    } else {
      for (let i = 0; i < buf.length; i++) {
        buf[i] = Math.floor(Math.random() * 256);
      }
    }
    for (let i = 0; i < buf.length && raw.length < length; i++) {
      if (buf[i] < maxValid) {
        raw += ALPHABET[buf[i] % ALPHABET.length];
      }
    }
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
