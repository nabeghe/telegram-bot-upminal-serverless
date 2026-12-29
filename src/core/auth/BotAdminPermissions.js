import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import { botAdmins } from '../../../tgcloud/schema.js';

export const BOT_ADMIN_PERMISSIONS = [
  'upload',
  'files',
  'delete_files',
  'force_join',
  'settings',
  'stats',
  'admins',
];

export const DEFAULT_SUBADMIN_PERMISSIONS = ['upload', 'files'];

export const BOT_ADMIN_PERM_ICONS = {
  upload: '📤',
  files: '📁',
  delete_files: '🗑',
  force_join: '📢',
  settings: '⚙️',
  stats: '📊',
  admins: '👮',
};

export function normalizeBotAdminPermissions(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT_SUBADMIN_PERMISSIONS];
  const valid = new Set(BOT_ADMIN_PERMISSIONS);
  const out = [];
  for (const p of raw) {
    if (valid.has(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * Resolves owner / sub-admin access and granular permissions for a Managed Bot.
 */
export async function resolveBotAdminAccess(bot, userId) {
  const uid = Number(userId);
  if (!bot || !uid) {
    return { isOwner: false, isAdmin: false, isActive: false, permissions: new Set(), row: null };
  }

  if (Number(bot.ownerUserId) === uid) {
    return {
      isOwner: true,
      isAdmin: true,
      isActive: true,
      permissions: new Set(BOT_ADMIN_PERMISSIONS),
      row: null,
    };
  }

  const row = await db
    .select()
    .from(botAdmins)
    .where(and(eq(botAdmins.botId, bot.botId), eq(botAdmins.userId, uid)))
    .get();

  if (!row) {
    return { isOwner: false, isAdmin: false, isActive: false, permissions: new Set(), row: null };
  }

  const isActive = row.canUpload !== false;
  const perms = isActive ? normalizeBotAdminPermissions(row.permissions) : [];
  return {
    isOwner: false,
    isAdmin: true,
    isActive,
    permissions: new Set(perms),
    row,
  };
}

export function hasBotPerm(access, perm) {
  if (!access || !access.isActive) return false;
  if (access.isOwner) return true;
  return access.permissions instanceof Set && access.permissions.has(perm);
}

/**
 * Extracts a file secret (`f-...`), batch secret (`b-...`), or numeric ID (`#123` / `123`)
 * from a pasted Telegram link (including Relay Bot links) or raw code.
 */
export function extractSecretOrId(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Match `f-<alnum_- >` or `b-<alnum_->` anywhere (URL query ?start=..., /start ..., or raw)
  const secretMatch = text.match(/\b([fb]-[A-Za-z0-9_-]{4,64})\b/);
  if (secretMatch) {
    const secret = secretMatch[1];
    return {
      type: secret.startsWith('b-') ? 'batch_secret' : 'file_secret',
      value: secret,
    };
  }

  // Match `#123` or plain positive integer `123`
  const idMatch = text.match(/^#?(\d{1,12})$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (Number.isFinite(id) && id > 0) {
      return { type: 'id', value: id };
    }
  }

  return null;
}
