import { db } from 'sdk';
import { eq } from 'sdk/db';
import { platformAdmins } from '../../../tgcloud/schema.js';

export const ALL_ADMIN_PERMISSIONS = [
  'dashboard.view',
  'bots.manage',
  'users.manage',
  'users.ban',
  'sponsor.manage',
  'admins.manage',
  'settings.manage',
];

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
    return {
      userId: row.userId,
      role: row.role || 'admin',
      label: row.label || '',
      permissions: isSuper ? ['*'] : (Array.isArray(row.permissions) ? row.permissions : []),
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
    if (profile.isSuperAdmin || profile.permissions.includes('*')) return true;
    return profile.permissions.includes(permission);
  }

  async upsertAdmin({ userId, role = 'admin', label = '', permissions = [], addedBy = 0 }) {
    const numId = Number(userId);
    const cleanPerms = Array.isArray(permissions)
      ? permissions.filter((p) => p === '*' || ALL_ADMIN_PERMISSIONS.includes(p))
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
