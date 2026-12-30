import { table, integer, text, boolean, json, index, uniqueIndex, sql } from 'sdk/db';

/**
 * 1. Manager Bot Users & Chats
 * Tracks every private user / group / channel interacting with the Manager Bot.
 */
export const chats = table('chats', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').unique().notNull(),
  type: text('type').default('private'), // 'private' | 'group' | 'supergroup' | 'channel'
  username: text('username'),
  firstName: text('first_name'),
  lastName: text('last_name'),
  title: text('title'),
  languageCode: text('language_code').default('fa'), // 'fa' | 'en'
  status: text('status').default('active'), // 'active' | 'blocked' | 'left'
  isBanned: boolean('is_banned').default(false),
  banReason: text('ban_reason'),
  extraBotSlots: integer('extra_bot_slots').default(0), // purchased via Telegram Stars or granted by admin
  vipUntil: integer('vip_until').default(0), // unix seconds; > now means active VIP subscription
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  statusIdx: index('idx_chats_status').on(t.status),
  bannedIdx: index('idx_chats_banned').on(t.isBanned),
  lastActiveIdx: index('idx_chats_last_active').on(t.lastActiveAt),
  broadcastCursorIdx: index('idx_chats_broadcast_cursor').on(t.status, t.isBanned, t.id),
}));

/**
 * 2. Android-like Activity Navigation Sessions (Manager Bot)
 */
export const userSessions = table('user_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').unique().notNull(),
  currentActivity: text('current_activity').default('home'),
  stack: json('stack'), // [{ slug, params, state }]
  state: json('state'), // active activity state
  lastMenuMessageId: integer('last_menu_message_id'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

/**
 * 3. Platform Sub-Admins (Root Admins live in .env SUPERADMIN_ID)
 */
export const platformAdmins = table('platform_admins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').unique().notNull(),
  role: text('role').default('admin'), // 'admin' | 'superadmin'
  label: text('label'),
  permissions: json('permissions'), // ['dashboard.view', 'bots.manage', 'users.manage', 'users.ban', 'sponsor.manage', 'admins.manage', 'settings.manage']
  addedBy: integer('added_by').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

/**
 * 4. Platform Runtime Settings (Key-Value JSON)
 */
export const platformSettings = table('platform_settings', {
  key: text('key').primaryKey(),
  value: json('value'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

/**
 * 5. User-Created Managed Uploader Bots
 */
export const managedBots = table('managed_bots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').unique().notNull(), // Telegram Bot user_id
  ownerUserId: integer('owner_user_id').notNull(),
  username: text('username').notNull(),
  firstName: text('first_name').notNull(),
  token: text('token').notNull(),
  role: text('role').default('uploader'), // 'uploader' | 'relay'
  targetBotId: integer('target_bot_id'), // for role === 'relay': active uploader botId
  status: text('status').default('active'), // 'active' | 'paused' | 'suspended' | 'revoked'
  suspendReason: text('suspend_reason'),
  lastUpdateId: integer('last_update_id').default(0),
  nextPollAt: integer('next_poll_at').default(0), // unix seconds
  lastActivityAt: integer('last_activity_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  lastError: text('last_error'),
  settings: json('settings'), // per-bot uploader settings & custom message templates
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  ownerIdx: index('idx_managed_bots_owner').on(t.ownerUserId),
  statusPollIdx: index('idx_managed_bots_status_poll').on(t.status, t.nextPollAt),
  targetBotIdx: index('idx_managed_bots_target').on(t.targetBotId),
}));

/**
 * 6. End Users & Chats per Managed Bot
 */
export const botChats = table('bot_chats', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  chatId: integer('chat_id').notNull(),
  type: text('type').default('private'),
  username: text('username'),
  name: text('name'),
  languageCode: text('language_code').default('fa'),
  status: text('status').default('active'), // 'active' | 'blocked' | 'left'
  isBanned: boolean('is_banned').default(false),
  pendingPayload: text('pending_payload'), // e.g. 'f-abc123' waiting for force-join
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botChatUnique: uniqueIndex('uidx_bot_chats_bot_chat').on(t.botId, t.chatId),
  botStatusIdx: index('idx_bot_chats_bot_status').on(t.botId, t.status),
  broadcastCursorIdx: index('idx_bot_chats_broadcast_cursor').on(t.botId, t.status, t.isBanned, t.id),
}));

/**
 * 7. Sub-Admins & Uploaders per Managed Bot
 */
export const botAdmins = table('bot_admins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  userId: integer('user_id').notNull(),
  label: text('label'),
  canUpload: boolean('can_upload').default(true),
  permissions: json('permissions'), // ['upload', 'files', 'vaults', 'force_join', 'users', 'settings']
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botAdminUnique: uniqueIndex('uidx_bot_admins_bot_user').on(t.botId, t.userId),
}));

/**
 * 8a. Independent User-Owned Vault Channels Library
 * Survives individual Managed Bot deletion and can be linked to multiple bots.
 */
export const userVaults = table('user_vaults', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  ownerUserId: integer('owner_user_id').notNull(),
  chatId: integer('chat_id').notNull(),
  title: text('title'),
  isActive: boolean('is_active').default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  ownerVaultUnique: uniqueIndex('uidx_user_vaults_owner_chat').on(t.ownerUserId, t.chatId),
  ownerIdx: index('idx_user_vaults_owner').on(t.ownerUserId),
}));

/**
 * 8b. Vault Storage Channels linked per Managed Bot
 */
export const botVaultChannels = table('bot_vault_channels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  userVaultId: integer('user_vault_id'), // logical link to user_vaults.id
  chatId: integer('chat_id').notNull(),
  title: text('title'),
  isActive: boolean('is_active').default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botVaultUnique: uniqueIndex('uidx_bot_vaults_bot_chat').on(t.botId, t.chatId),
  botOrderIdx: index('idx_bot_vaults_bot_order').on(t.botId, t.isActive, t.sortOrder),
  userVaultIdx: index('idx_bot_vaults_user_vault').on(t.userVaultId),
}));

/**
 * 9. Uploaded Files per Managed Bot (ownerUserId enables cross-bot recovery/transfer)
 */
export const botFiles = table('bot_files', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(), // 0 when archived/detached from a deleted bot
  ownerUserId: integer('owner_user_id'), // owner of the bot for cross-bot file migration
  secret: text('secret').unique().notNull(), // 'f-<random>'
  uploaderUserId: integer('uploader_user_id').notNull(),
  mediaType: text('media_type').notNull(), // document, video, photo, audio, voice, animation, video_note, sticker
  fileName: text('file_name'),
  caption: text('caption'),
  folder: text('folder'), // optional category/folder name
  tags: json('tags'), // optional string[] tags
  starPrice: integer('star_price').default(0), // Telegram Stars (XTR) pay-to-unlock price (0 = free)
  deleteAfterSeconds: integer('delete_after_seconds'), // null = use bot default
  protectContent: boolean('protect_content'), // null = inherit bot default; true = restrict forwarding/saving
  password: text('password'), // optional password required to unlock file
  maxDownloads: integer('max_downloads'), // null/0 = unlimited
  expiresAt: integer('expires_at'), // unix seconds; null/0 = never expires
  downloadCount: integer('download_count').default(0),
  isActive: boolean('is_active').default(true),
  vaultStatus: text('vault_status').default('healthy'), // 'healthy' | 'degraded' | 'unavailable'
  lastVaultError: text('last_vault_error'),
  lastVaultAlertAt: integer('last_vault_alert_at'), // unix seconds
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botCreatedIdx: index('idx_bot_files_bot_created').on(t.botId, t.createdAt),
  botHealthIdx: index('idx_bot_files_bot_health').on(t.botId, t.vaultStatus),
  botUploaderIdx: index('idx_bot_files_bot_uploader').on(t.botId, t.uploaderUserId),
  ownerBotIdx: index('idx_bot_files_owner_bot').on(t.ownerUserId, t.botId),
}));

/**
 * 10. Multi-Vault Copies per File
 */
export const botFileVaultMessages = table('bot_file_vault_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileId: integer('file_id').notNull(),
  botId: integer('bot_id').notNull(),
  vaultChatId: integer('vault_chat_id').notNull(),
  messageId: integer('message_id').notNull(),
  sortOrder: integer('sort_order').default(0),
  isHealthy: boolean('is_healthy').default(true),
  lastError: text('last_error'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  fileOrderIdx: index('idx_file_vault_msgs_file').on(t.fileId, t.isHealthy, t.sortOrder),
  botIdx: index('idx_file_vault_msgs_bot').on(t.botId),
  vaultChatIdx: index('idx_file_vault_msgs_vault_chat').on(t.vaultChatId),
}));

/**
 * 11. Per-Managed-Bot Force-Join Channels
 */
export const botForceJoinChannels = table('bot_force_join_channels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  chatId: integer('chat_id').notNull(),
  title: text('title').notNull(),
  inviteLink: text('invite_link').notNull(),
  mode: text('mode').default('permanent'), // 'permanent' | 'quota'
  applyOn: text('apply_on').default('uploader'), // 'uploader' | 'relay' | 'both'
  targetJoins: integer('target_joins').default(0),
  currentJoins: integer('current_joins').default(0),
  isActive: boolean('is_active').default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botChannelUnique: uniqueIndex('uidx_bot_fj_bot_chat').on(t.botId, t.chatId),
  botActiveIdx: index('idx_bot_fj_bot_active').on(t.botId, t.isActive, t.sortOrder),
}));

/**
 * 12. Per-Managed-Bot Force-Join Membership Cache & Quota Counter
 */
export const botForceJoinMembers = table('bot_force_join_members', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  channelId: integer('channel_id').notNull(),
  botId: integer('bot_id').notNull(),
  userId: integer('user_id').notNull(),
  status: text('status').default('left'), // 'member' | 'administrator' | 'creator' | 'left' | 'kicked'
  counted: boolean('counted').default(false),
  checkedAt: integer('checked_at').default(0), // unix seconds
}, (t) => ({
  channelUserUnique: uniqueIndex('uidx_bot_fj_members').on(t.channelId, t.userId),
  botIdx: index('idx_bot_fj_members_bot').on(t.botId),
}));

/**
 * 13. Platform Global Sponsor Force-Join Channels (Managed by Platform Admin)
 * Supports optimized one-time soft check ('soft_once') where child bots are NOT channel members.
 */
export const globalForceJoinChannels = table('global_force_join_channels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  inviteLink: text('invite_link').notNull(),
  chatId: integer('chat_id'), // required for Manager Bot `real_check`
  checkMode: text('check_mode').default('soft_once'), // app defaults to 'real_check'; supports 'real_check' | 'soft_once' | 'soft_cooldown'
  applyOn: text('apply_on').default('both'), // 'uploader' | 'relay' | 'both'
  cooldownHours: integer('cooldown_hours').default(24),
  targetScope: text('target_scope').default('all'), // 'all' | 'selected'
  targetBotIds: json('target_bot_ids'), // array of botId numbers when targetScope === 'selected'
  targetImpressions: integer('target_impressions').default(0), // 0 = unlimited
  currentImpressions: integer('current_impressions').default(0),
  currentClicks: integer('current_clicks').default(0),
  startsAt: integer('starts_at'), // optional campaign start (unix seconds)
  endsAt: integer('ends_at'), // optional campaign end (unix seconds)
  isActive: boolean('is_active').default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  activeOrderIdx: index('idx_global_fj_active_order').on(t.isActive, t.sortOrder),
}));

/**
 * 14. Global Sponsor Force-Join Per-User Logs (Optimized One-Time Soft Check)
 */
export const globalForceJoinLogs = table('global_force_join_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  channelId: integer('channel_id').notNull(),
  botId: integer('bot_id').notNull(),
  userId: integer('user_id').notNull(),
  promptCount: integer('prompt_count').default(0),
  confirmedCount: integer('confirmed_count').default(0),
  firstPromptedAt: integer('first_prompted_at').default(0), // unix seconds
  lastPromptedAt: integer('last_prompted_at').default(0), // unix seconds
  lastConfirmedAt: integer('last_confirmed_at').default(0), // unix seconds
}, (t) => ({
  channelBotUserUnique: uniqueIndex('uidx_global_fj_logs').on(t.channelId, t.botId, t.userId),
  botIdx: index('idx_global_fj_logs_bot').on(t.botId),
}));

/**
 * 15. Scheduled Auto-Deletions for Delivered Files
 */
export const scheduledDeletions = table('scheduled_deletions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  chatId: integer('chat_id').notNull(),
  messageId: integer('message_id').notNull(),
  deleteAt: integer('delete_at').notNull(), // unix seconds
  attempts: integer('attempts').default(0),
  maxAttempts: integer('max_attempts').default(3),
  status: text('status').default('pending'), // 'pending' | 'done' | 'failed'
  lastError: text('last_error'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  statusDueIdx: index('idx_sched_del_status_due').on(t.status, t.deleteAt),
  botIdx: index('idx_sched_del_bot').on(t.botId),
}));

/**
 * 16. Global Sponsor Force-Join Real Membership Cache (checked via Manager Bot `api.getChatMember`)
 */
export const globalForceJoinMembers = table('global_force_join_members', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  channelId: integer('channel_id').notNull(),
  userId: integer('user_id').notNull(),
  status: text('status').default('left'), // 'member' | 'administrator' | 'creator' | 'left' | 'kicked'
  checkedAt: integer('checked_at').default(0), // unix seconds
}, (t) => ({
  channelUserUnique: uniqueIndex('uidx_global_fj_members').on(t.channelId, t.userId),
}));

/**
 * 17. Telegram Stars (XTR) Payments for Extra Bot Slots
 */
export const starPayments = table('star_payments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  chargeId: text('charge_id').unique().notNull(),
  amount: integer('amount').notNull(),
  slotsGranted: integer('slots_granted').default(1),
  payload: text('payload'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  userIdx: index('idx_star_payments_user').on(t.userId),
}));

/**
 * 18. Multi-File Batch / Pack Links (`b-<secret>`)
 */
export const botBatches = table('bot_batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  ownerUserId: integer('owner_user_id').notNull(),
  uploaderUserId: integer('uploader_user_id').notNull(),
  secret: text('secret').unique().notNull(), // 'b-<random>'
  fileIds: json('file_ids'), // ordered array of bot_files.id
  folder: text('folder'),
  tags: json('tags'),
  starPrice: integer('star_price').default(0), // Telegram Stars (XTR) pay-to-unlock price (0 = free)
  deleteAfterSeconds: integer('delete_after_seconds'),
  protectContent: boolean('protect_content'),
  password: text('password'),
  maxDownloads: integer('max_downloads'),
  expiresAt: integer('expires_at'),
  downloadCount: integer('download_count').default(0),
  isActive: boolean('is_active').default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  botCreatedIdx: index('idx_bot_batches_bot').on(t.botId, t.createdAt),
}));

/**
 * 19. Admin-Only Background Broadcast Jobs
 */
export const broadcastJobs = table('broadcast_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  targetType: text('target_type').notNull(), // 'manager' | 'single_bot' | 'all_bots'
  targetBotId: integer('target_bot_id'), // set when targetType === 'single_bot'
  mode: text('mode').default('text'), // 'text' | 'copy'
  text: text('text').default(''),
  sourceChatId: integer('source_chat_id'), // for copyMessage
  sourceMessageId: integer('source_message_id'), // for copyMessage
  filters: json('filters'), // { chatTypes: ['private'], language: 'all'|'fa'|'en', excludeChatIds: number[] }
  options: json('options'), // { buttons: ButtonRow[], disablePreview, disableNotification, protectContent, captionOverride }
  status: text('status').default('queued'), // 'scheduled' | 'queued' | 'running' | 'paused' | 'done' | 'cancelled' | 'failed'
  scheduledAt: integer('scheduled_at'), // optional future unix seconds for scheduled broadcasts
  totalRecipients: integer('total_recipients').default(0),
  sentCount: integer('sent_count').default(0),
  skippedCount: integer('skipped_count').default(0),
  failedCount: integer('failed_count').default(0),
  blockedCount: integer('blocked_count').default(0),
  cursorRowId: integer('cursor_row_id').default(0),
  lastError: text('last_error'),
  startedAt: integer('started_at'), // unix seconds
  finishedAt: integer('finished_at'), // unix seconds
  createdBy: integer('created_by').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  statusIdx: index('idx_broadcast_jobs_status').on(t.status),
  statusSchedIdx: index('idx_broadcast_jobs_status_sched').on(t.status, t.scheduledAt),
  targetBotIdx: index('idx_broadcast_jobs_target_bot').on(t.targetBotId),
}));

/**
 * 20. Pending / Running Background Cascade Purge Jobs for Deleted Managed Bots
 * Tracks chunked background deletion so large bots (10k+ files/chats) never lock SQLite
 * or exceed serverless isolate timeouts, and survive crashes via watchdog recovery.
 */
export const botCleanups = table('bot_cleanups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').unique().notNull(),
  ownerUserId: integer('owner_user_id'),
  preserveFiles: boolean('preserve_files').default(false),
  reason: text('reason').default('manual'), // 'manual' | 'admin' | 'bot_deleted_on_telegram'
  status: text('status').default('pending'), // 'pending' | 'running' | 'done' | 'failed'
  deletedRows: integer('deleted_rows').default(0),
  lastError: text('last_error'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  statusIdx: index('idx_bot_cleanups_status').on(t.status),
}));

/**
 * 21. Platform Admin Audit Logs
 * Records every sensitive administrative action taken via the Admin Mini App.
 */
export const adminAuditLogs = table('admin_audit_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminUserId: integer('admin_user_id').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type'), // 'user' | 'bot' | 'sponsor' | 'broadcast' | 'template' | 'admin' | 'settings' | 'system'
  targetId: text('target_id'),
  details: json('details'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  createdIdx: index('idx_audit_logs_created').on(t.createdAt),
  adminIdx: index('idx_audit_logs_admin').on(t.adminUserId),
}));

/**
 * 22. Reusable Broadcast Message Templates (Admin-Only)
 */
export const broadcastTemplates = table('broadcast_templates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  mode: text('mode').default('text'), // 'text' | 'copy'
  text: text('text').default(''),
  sourceChatId: integer('source_chat_id'),
  sourceMessageId: integer('source_message_id'),
  options: json('options'), // { buttons, disablePreview, disableNotification, protectContent, captionOverride }
  createdBy: integer('created_by').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

/**
 * 23. Paid File & Batch Unlocks via Telegram Stars (XTR) on Managed Bots
 */
export const botFilePurchases = table('bot_file_purchases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  botId: integer('bot_id').notNull(),
  targetType: text('target_type').default('file'), // 'file' | 'batch'
  targetId: integer('target_id').notNull(),
  buyerUserId: integer('buyer_user_id').notNull(),
  starsPaid: integer('stars_paid').notNull(),
  chargeId: text('charge_id').unique().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  unlockUnique: uniqueIndex('uidx_bot_file_purchases_unlock').on(t.botId, t.targetType, t.targetId, t.buyerUserId),
  botIdx: index('idx_bot_file_purchases_bot').on(t.botId),
}));
