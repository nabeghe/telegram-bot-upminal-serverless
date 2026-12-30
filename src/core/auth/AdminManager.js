import { db } from 'sdk';
import { eq } from 'sdk/db';
import { platformAdmins } from '../../../tgcloud/schema.js';

export const ALL_ADMIN_PERMISSIONS = [
  'dashboard.view',
  'monitor.view',
  'monitor.actions',
  'cache.clear',
  'sponsor.view',
  'sponsor.manage',
  'bots.view',
  'bots.suspend',
  'bots.delete',
  'users.view',
  'users.slots',
  'users.ban',
  'users.message',
  'broadcast.view',
  'broadcast.send',
  'audit.view',
  'admins.manage',
  'settings.manage',
];

/**
 * Granular & legacy permission implication map.
 * Ensures write/action permissions naturally grant their corresponding read view,
 * and existing sub-admins with legacy `bots.manage` / `users.manage` keep working seamlessly.
 */
export const PERMISSION_IMPLIES = {
  'monitor.actions': ['monitor.view'],
  'sponsor.manage': ['sponsor.view', 'cache.clear'],
  'bots.suspend': ['bots.view'],
  'bots.delete': ['bots.view'],
  'bots.manage': ['bots.view', 'bots.suspend', 'bots.delete'],
  'users.slots': ['users.view'],
  'users.ban': ['users.view'],
  'users.message': ['users.view'],
  'users.manage': ['users.view', 'users.slots'],
  'broadcast.send': ['broadcast.view'],
};

const VALID_PERM_SET = new Set(ALL_ADMIN_PERMISSIONS);

export function expandAdminPermissions(rawPerms) {
  if (!Array.isArray(rawPerms)) return [];
  if (rawPerms.includes('*')) return ['*'];
  const result = new Set();
  for (const p of rawPerms) {
    if (VALID_PERM_SET.has(p)) result.add(p);
    const implied = PERMISSION_IMPLIES[p];
    if (Array.isArray(implied)) {
      for (const imp of implied) {
        if (VALID_PERM_SET.has(imp)) result.add(imp);
      }
    }
  }
  return Array.from(result);
}

export class AdminManager {
  getSuperAdminIds() {
    const raw = process.env.SUPERADMIN_ID || '';
    return Array.from(
      new Set(
        String(raw)
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    );
  }

  isSuperAdmin(userId) {
    if (!userId) return false;
    return this.getSuperAdminIds().includes(Number(userId));
  }

  async getAdminProfile(userId) {
    const numId = Number(userId);
    if (!numId) return null;

    if (this.isSuperAdmin(numId)) {
      return {
        userId: numId,
        role: 'superadmin',
        label: 'Root Admin',
        permissions: ['*'],
        effectivePermissions: ['*'],
        isSuperAdmin: true,
        isRootSuperAdmin: true,
      };
    }

    const row = await db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.userId, numId))
      .get();

    if (!row) return null;
    const isSuper = row.role === 'superadmin';
    const rawPerms = isSuper ? ['*'] : (Array.isArray(row.permissions) ? row.permissions : []);
    return {
      userId: row.userId,
      role: row.role || 'admin',
      label: row.label || '',
      permissions: rawPerms,
      effectivePermissions: isSuper ? ['*'] : expandAdminPermissions(rawPerms),
      isSuperAdmin: isSuper,
      isRootSuperAdmin: false,
    };
  }

  async isAdmin(userId) {
    return Boolean(await this.getAdminProfile(userId));
  }

  async hasPermission(userId, permission) {
    const profile = await this.getAdminProfile(userId);
    if (!profile) return false;
    if (profile.isSuperAdmin || profile.effectivePermissions.includes('*')) return true;
    return profile.effectivePermissions.includes(permission);
  }

  async upsertAdmin({ userId, role = 'admin', label = '', permissions = [], addedBy = 0 }) {
    const numId = Number(userId);
    const cleanPerms = Array.isArray(permissions)
      ? permissions.includes('*')
        ? ['*']
        : expandAdminPermissions(permissions)
      : [];

    await db
      .insert(platformAdmins)
      .values({
        userId: numId,
        role,
        label: String(label || '').slice(0, 64),
        permissions: cleanPerms,
        addedBy: Number(addedBy || 0),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: platformAdmins.userId,
        set: {
          role,
          label: String(label || '').slice(0, 64),
          permissions: cleanPerms,
          updatedAt: new Date(),
        },
      })
      .run();
  }

  async removeAdmin(userId) {
    await db.delete(platformAdmins).where(eq(platformAdmins.userId, Number(userId))).run();
  }
}

export const adminManager = new AdminManager();
