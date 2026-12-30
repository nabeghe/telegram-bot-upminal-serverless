import { db } from 'sdk';
import { adminAuditLogs } from '../../../tgcloud/schema.js';

/**
 * Records an administrative action in `admin_audit_logs`.
 * Best-effort: never throws or interrupts the primary operation.
 */
export async function logAdminAction({
  adminUserId,
  action,
  targetType = null,
  targetId = null,
  details = null,
}) {
  try {
    if (!adminUserId || !action) return;
    await db
      .insert(adminAuditLogs)
      .values({
        adminUserId: Number(adminUserId),
        action: String(action).slice(0, 80),
        targetType: targetType ? String(targetType).slice(0, 40) : null,
        targetId: targetId !== null && targetId !== undefined ? String(targetId).slice(0, 80) : null,
        details: details || null,
      })
      .run();
  } catch (err) {
    console.warn('Audit log write failed:', err?.message || err);
  }
}
