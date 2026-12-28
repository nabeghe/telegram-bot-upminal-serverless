import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cache } from 'sdk';
import { RateLimiter } from '../src/core/limits/RateLimiter.js';
import { generateBatchSecret } from '../src/uploader/SecretGenerator.js';

describe('RateLimiter & Batch Secrets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows requests up to limit and blocks above limit', async () => {
    let counter = 0;
    cache.incr = vi.fn(async () => ++counter);
    const limiter = new RateLimiter();

    expect((await limiter.check('mgr', 123, 2)).allowed).toBe(true);
    expect((await limiter.check('mgr', 123, 2)).allowed).toBe(true);
    expect((await limiter.check('mgr', 123, 2)).allowed).toBe(false);
  });

  it('generates non-numeric b-<secret> batch tokens', () => {
    const token = generateBatchSecret(12);
    expect(token.startsWith('b-')).toBe(true);
    expect(token.length).toBe(14);
    expect(/^b-\d+$/.test(token)).toBe(false);
  });
});
