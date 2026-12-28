import { cache } from 'sdk';

/**
 * Lightweight anti-spam Rate Limiter backed by `sdk/cache` (`cache.incr`, zero DB writes).
 */
export class RateLimiter {
  async check(scope, userId, maxPerMinute = 25) {
    const limit = Number(maxPerMinute || 0);
    if (limit <= 0 || !userId) return { allowed: true, count: 0, limit: 0 };

    const safeScope = String(scope).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 48);
    const key = `rl:${safeScope}:${Number(userId)}`;
    try {
      const count = await cache.incr(key, 1, { ttl: 60 });
      return { allowed: count <= limit, count, limit };
    } catch {
      // Fail open if cache is momentarily unavailable
      return { allowed: true, count: 0, limit };
    }
  }
}

export const rateLimiter = new RateLimiter();
