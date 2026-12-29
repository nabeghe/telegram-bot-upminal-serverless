import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, kv } from 'sdk';
import adminEndpoint from '../src/endpoints/admin.js';

describe('Admin Factory Reset Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPERADMIN_ID = '96521356';
    process.env.FACTORY_RESET_PASSWORD = 'TestStrongPassword#1';
    db.delete.mockReturnValue({ run: vi.fn(async () => ({ rowsAffected: 0 })) });
  });

  it('rejects wrong password', async () => {
    await expect(
      adminEndpoint(
        { action: 'factoryReset', payload: { confirmPhrase: 'RESET', password: 'wrong' } },
        { initData: { user: { id: 96521356 } } },
      ),
    ).rejects.toThrow(/Invalid Factory Reset password/i);
  });

  it('rejects wrong confirmation phrase', async () => {
    await expect(
      adminEndpoint(
        { action: 'factoryReset', payload: { confirmPhrase: 'NOPE', password: 'TestStrongPassword#1' } },
        { initData: { user: { id: 96521356 } } },
      ),
    ).rejects.toThrow(/Confirmation phrase must be RESET/i);
  });

  it('wipes all tables and KV keys when root superadmin supplies RESET + valid password', async () => {
    const res = await adminEndpoint(
      { action: 'factoryReset', payload: { confirmPhrase: 'RESET', password: 'TestStrongPassword#1' } },
      { initData: { user: { id: 96521356 } } },
    );

    expect(res.ok).toBe(true);
    expect(res.wipedTables).toBe(21);
    expect(db.delete).toHaveBeenCalledTimes(21);
    expect(kv.delete).toHaveBeenCalled();
  });
});
