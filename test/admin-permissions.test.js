import { describe, it, expect } from 'vitest';
import { ALL_ADMIN_PERMISSIONS, expandAdminPermissions } from '../src/core/auth/AdminManager.js';
import { LABELS } from '../src/webapp/src/i18n/labels.js';

describe('Granular Platform Admin RBAC Permissions', () => {
  it('expands action permissions to include their read/view dependencies', () => {
    expect(expandAdminPermissions(['bots.suspend'])).toEqual(['bots.suspend', 'bots.view']);
    expect(expandAdminPermissions(['bots.delete'])).toEqual(['bots.delete', 'bots.view']);
    expect(expandAdminPermissions(['users.ban'])).toEqual(['users.ban', 'users.view']);
    expect(expandAdminPermissions(['users.slots'])).toEqual(['users.slots', 'users.view']);
    expect(expandAdminPermissions(['broadcast.send'])).toEqual(['broadcast.send', 'broadcast.view']);
    expect(expandAdminPermissions(['monitor.actions'])).toEqual(['monitor.actions', 'monitor.view']);
    expect(expandAdminPermissions(['sponsor.manage'])).toEqual(['sponsor.manage', 'sponsor.view', 'cache.clear']);
  });

  it('maintains backward compatibility for legacy coarse permissions', () => {
    expect(expandAdminPermissions(['bots.manage'])).toEqual(['bots.view', 'bots.suspend', 'bots.delete']);
    expect(expandAdminPermissions(['users.manage'])).toEqual(['users.view', 'users.slots']);
    expect(expandAdminPermissions(['*'])).toEqual(['*']);
  });

  it('has complete FA and EN titles, short labels, and descriptions for every permission', () => {
    for (const perm of ALL_ADMIN_PERMISSIONS) {
      for (const lang of ['fa', 'en']) {
        const entry = LABELS[lang].admins.perms[perm];
        expect(entry, `Missing ${lang} label for ${perm}`).toBeDefined();
        expect(entry.title.trim().length).toBeGreaterThan(2);
        expect(entry.short.trim().length).toBeGreaterThan(2);
        expect(entry.desc.trim().length).toBeGreaterThan(5);
      }
    }
  });
});
