import { db, tasks } from 'sdk';
import { eq, and, desc, asc, sql } from 'sdk/db';
import {
  botFiles,
  botBatches,
  botFileVaultMessages,
  scheduledDeletions,
} from '../../tgcloud/schema.js';
import { richMessage, escapeHtml } from '../core/ui/RichMessage.js';
import { i18n } from '../core/i18n/I18n.js';
import { formatUploaderMessage } from './MessageFormatter.js';

const OWNER_ALERT_COOLDOWN_SEC = 1800; // 30 minutes

/**
 * Distinguishes recipient/rate-limit delivery errors (403 blocked/deactivated, 429 flood)
 * from vault-side source errors so a user blocking the bot never marks healthy vaults as broken.
 */
function isRecipientOrRateError(err) {
  const code = Number(err?.code || 0);
  if (code === 429) return true;
  const desc = String(err?.description || err?.message || '').toLowerCase();
  if (code === 403 && (desc.includes('blocked') || desc.includes('deactivated') || desc.includes("can't initiate"))) {
    return true;
  }
  return false;
}

function applyCaptionParam(copyParams, caption) {
  if (caption === null || caption === undefined) return;
  if (caption === '') {
    // Explicit empty string strips the original source caption on copyMessage
    copyParams.caption = '';
    return;
  }
  copyParams.caption = escapeHtml(caption);
  copyParams.parse_mode = 'HTML';
}

export class FileDeliveryService {
  /**
   * Delivers a file to `chatId` using multi-vault failover & automatic priority promotion.
   * Schedules background auto-deletion via `tgcloud/tasks/deleteMessages`.
   */
  async deliver({ bot, botSettings, client, chatId, secret, lang = 'fa' }) {
    const file = await db
      .select()
      .from(botFiles)
      .where(eq(botFiles.secret, secret))
      .get();

    if (!file || file.botId !== bot.botId || !file.isActive) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_not_found', {}, lang)).build(),
      });
      return { delivered: false, reason: 'NOT_FOUND' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (file.expiresAt && file.expiresAt > 0 && nowSec > file.expiresAt) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_expired', {}, lang)).build(),
      });
      return { delivered: false, reason: 'EXPIRED' };
    }
    if (file.maxDownloads && file.maxDownloads > 0 && (file.downloadCount || 0) >= file.maxDownloads) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_limit_reached', {}, lang)).build(),
      });
      return { delivered: false, reason: 'LIMIT_REACHED' };
    }

    // Atomically reserve a download slot when maxDownloads is enforced to prevent TOCTOU races
    let reservedSlot = false;
    if (file.maxDownloads && file.maxDownloads > 0) {
      try {
        const res = await db
          .update(botFiles)
          .set({ downloadCount: sql`${botFiles.downloadCount} + 1` })
          .where(and(eq(botFiles.id, file.id), sql`${botFiles.downloadCount} < ${file.maxDownloads}`))
          .returning({ id: botFiles.id });
        if (Array.isArray(res) && res.length === 0) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage().quote(i18n.t('uploader:file_limit_reached', {}, lang)).build(),
          });
          return { delivered: false, reason: 'LIMIT_REACHED' };
        }
        reservedSlot = true;
      } catch {
        // Fallback for mock DBs without returning() support
        reservedSlot = false;
      }
    }

    const releaseReservedSlot = async () => {
      if (!reservedSlot) return;
      reservedSlot = false;
      try {
        await db
          .update(botFiles)
          .set({ downloadCount: sql`MAX(0, ${botFiles.downloadCount} - 1)` })
          .where(eq(botFiles.id, file.id))
          .run();
      } catch {}
    };

    const copies = await db
      .select()
      .from(botFileVaultMessages)
      .where(eq(botFileVaultMessages.fileId, file.id))
      .orderBy(desc(botFileVaultMessages.isHealthy), asc(botFileVaultMessages.sortOrder), asc(botFileVaultMessages.id))
      .all();

    let sentFileMsgId = null;
    let lastError = null;
    let healthyCount = 0;
    let failedCount = 0;

    const protectContent =
      file.protectContent !== null && file.protectContent !== undefined
        ? Boolean(file.protectContent)
        : Boolean(botSettings.protectContent ?? false);

    for (let i = 0; i < copies.length; i++) {
      const copy = copies[i];
      try {
        const copyParams = {
          chat_id: chatId,
          from_chat_id: copy.vaultChatId,
          message_id: copy.messageId,
        };
        if (protectContent) {
          copyParams.protect_content = true;
        }
        applyCaptionParam(copyParams, file.caption);
        const res = await client.copyMessage(copyParams);
        sentFileMsgId = res?.message_id || null;
        healthyCount++;

        // Promote working fallback copy to priority 0 and mark healthy
        if (!copy.isHealthy || copy.sortOrder !== 0) {
          await db
            .update(botFileVaultMessages)
            .set({ isHealthy: true, sortOrder: 0, lastError: null })
            .where(eq(botFileVaultMessages.id, copy.id))
            .run();
        }
        break;
      } catch (err) {
        if (isRecipientOrRateError(err)) {
          await releaseReservedSlot();
          return { delivered: false, reason: err?.code === 429 ? 'RATE_LIMITED' : 'BLOCKED' };
        }
        failedCount++;
        lastError = err?.description || err?.message || 'Copy failed';
        await db
          .update(botFileVaultMessages)
          .set({ isHealthy: false, lastError: String(lastError).slice(0, 250) })
          .where(eq(botFileVaultMessages.id, copy.id))
          .run();
      }
    }

    if (!sentFileMsgId) {
      await releaseReservedSlot();
      const nowSec = Math.floor(Date.now() / 1000);
      await db
        .update(botFiles)
        .set({
          vaultStatus: 'unavailable',
          lastVaultError: String(lastError || 'No vault copies').slice(0, 250),
          updatedAt: new Date(),
        })
        .where(eq(botFiles.id, file.id))
        .run();

      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_unavailable', {}, lang)).build(),
      });

      // Notify bot owner with cooldown
      if (!file.lastVaultAlertAt || nowSec - file.lastVaultAlertAt >= OWNER_ALERT_COOLDOWN_SEC) {
        await db
          .update(botFiles)
          .set({ lastVaultAlertAt: nowSec })
          .where(eq(botFiles.id, file.id))
          .run();
        try {
          await client.sendMessage({
            chat_id: bot.ownerUserId,
            ...richMessage()
              .raw(
                i18n.t(
                  'uploader:vault_alert_owner',
                  { file_id: file.id, secret: file.secret, error: escapeHtml(lastError || 'Unknown') },
                  lang,
                ),
              )
              .build(),
          });
        } catch {}
      }

      return { delivered: false, reason: 'UNAVAILABLE' };
    }

    // Update download counter and vault status
    const vaultStatus = failedCount > 0 ? 'degraded' : 'healthy';
    await db
      .update(botFiles)
      .set({
        ...(reservedSlot ? {} : { downloadCount: sql`${botFiles.downloadCount} + 1` }),
        vaultStatus,
        lastVaultError: failedCount > 0 ? String(lastError).slice(0, 250) : null,
        updatedAt: new Date(),
      })
      .where(eq(botFiles.id, file.id))
      .run();

    // Auto-delete scheduling via tgcloud/tasks/deleteMessages
    const deleteSec =
      file.deleteAfterSeconds !== null && file.deleteAfterSeconds !== undefined
        ? Number(file.deleteAfterSeconds)
        : Number(botSettings.autoDeleteSeconds || 0);

    if (deleteSec > 0) {
      const messageIds = [sentFileMsgId];
      try {
        const noticeText = formatUploaderMessage(
          'delete_notice',
          { delete_seconds: deleteSec, file_name: file.fileName || file.secret },
          botSettings,
          lang,
        );
        const noticeMsg = await client.sendMessage({
          chat_id: chatId,
          ...richMessage().raw(noticeText).build(),
        });
        if (noticeMsg?.message_id) {
          messageIds.push(noticeMsg.message_id);
        }
      } catch {}

      const deleteAt = Math.floor(Date.now() / 1000) + deleteSec;
      const recordIds = [];
      for (const mid of messageIds) {
        const inserted = await db
          .insert(scheduledDeletions)
          .values({
            botId: bot.botId,
            chatId,
            messageId: mid,
            deleteAt,
            attempts: 0,
            maxAttempts: 3,
            status: 'pending',
          })
          .returning({ id: scheduledDeletions.id });
        if (inserted?.[0]?.id) recordIds.push(inserted[0].id);
      }

      // Enqueue exact-delay serverless task when within Telegram Serverless 24h limit
      if (deleteSec <= 86400) {
        try {
          await tasks.enqueue(
            'deleteMessages',
            { botId: bot.botId, chatId, messageIds, recordIds },
            { delay: deleteSec },
          );
        } catch (err) {
          console.warn('deleteMessages enqueue fallback to cron:', err?.message || err);
        }
      }
    }

    return { delivered: true, fileId: file.id, messageId: sentFileMsgId };
  }

  /**
   * Delivers a multi-file batch/pack (`b-<secret>`) sequentially with unified auto-delete scheduling.
   */
  async deliverBatch({ bot, botSettings, client, chatId, secret, lang = 'fa' }) {
    const batch = await db.select().from(botBatches).where(eq(botBatches.secret, secret)).get();
    if (!batch || batch.botId !== bot.botId || !batch.isActive) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_not_found', {}, lang)).build(),
      });
      return { delivered: false, reason: 'NOT_FOUND' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (batch.expiresAt && batch.expiresAt > 0 && nowSec > batch.expiresAt) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_expired', {}, lang)).build(),
      });
      return { delivered: false, reason: 'EXPIRED' };
    }
    if (batch.maxDownloads && batch.maxDownloads > 0 && (batch.downloadCount || 0) >= batch.maxDownloads) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_limit_reached', {}, lang)).build(),
      });
      return { delivered: false, reason: 'LIMIT_REACHED' };
    }

    const fileIds = Array.isArray(batch.fileIds) ? batch.fileIds : [];
    if (fileIds.length === 0) {
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:file_not_found', {}, lang)).build(),
      });
      return { delivered: false, reason: 'EMPTY' };
    }

    let reservedBatchSlot = false;
    if (batch.maxDownloads && batch.maxDownloads > 0) {
      try {
        const res = await db
          .update(botBatches)
          .set({ downloadCount: sql`${botBatches.downloadCount} + 1` })
          .where(and(eq(botBatches.id, batch.id), sql`${botBatches.downloadCount} < ${batch.maxDownloads}`))
          .returning({ id: botBatches.id });
        if (Array.isArray(res) && res.length === 0) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage().quote(i18n.t('uploader:file_limit_reached', {}, lang)).build(),
          });
          return { delivered: false, reason: 'LIMIT_REACHED' };
        }
        reservedBatchSlot = true;
      } catch {
        reservedBatchSlot = false;
      }
    }

    const releaseBatchSlot = async () => {
      if (!reservedBatchSlot) return;
      reservedBatchSlot = false;
      try {
        await db
          .update(botBatches)
          .set({ downloadCount: sql`MAX(0, ${botBatches.downloadCount} - 1)` })
          .where(eq(botBatches.id, batch.id))
          .run();
      } catch {}
    };

    const sentMessageIds = [];
    let abortedByRecipientOrRate = false;
    outerLoop: for (const fid of fileIds) {
      const file = await db
        .select()
        .from(botFiles)
        .where(and(eq(botFiles.id, Number(fid)), eq(botFiles.botId, bot.botId)))
        .get();
      if (!file || !file.isActive) continue;

      const copies = await db
        .select()
        .from(botFileVaultMessages)
        .where(eq(botFileVaultMessages.fileId, file.id))
        .orderBy(desc(botFileVaultMessages.isHealthy), asc(botFileVaultMessages.sortOrder), asc(botFileVaultMessages.id))
        .all();

      const protectContent =
        file.protectContent !== null && file.protectContent !== undefined
          ? Boolean(file.protectContent)
          : batch.protectContent !== null && batch.protectContent !== undefined
            ? Boolean(batch.protectContent)
            : Boolean(botSettings.protectContent ?? false);

      let sentThisFile = false;
      let lastFileErr = null;
      for (const copy of copies) {
        try {
          const copyParams = {
            chat_id: chatId,
            from_chat_id: copy.vaultChatId,
            message_id: copy.messageId,
          };
          if (protectContent) copyParams.protect_content = true;
          applyCaptionParam(copyParams, file.caption);
          const res = await client.copyMessage(copyParams);
          if (res?.message_id) {
            sentMessageIds.push(res.message_id);
            sentThisFile = true;
            if (!copy.isHealthy || copy.sortOrder !== 0) {
              await db
                .update(botFileVaultMessages)
                .set({ isHealthy: true, sortOrder: 0, lastError: null })
                .where(eq(botFileVaultMessages.id, copy.id))
                .run();
            }
            await db
              .update(botFiles)
              .set({ downloadCount: sql`${botFiles.downloadCount} + 1` })
              .where(eq(botFiles.id, file.id))
              .run();
            break;
          }
        } catch (err) {
          if (isRecipientOrRateError(err)) {
            abortedByRecipientOrRate = true;
            break outerLoop;
          }
          lastFileErr = String(err?.description || err?.message || 'Copy failed').slice(0, 250);
          await db
            .update(botFileVaultMessages)
            .set({ isHealthy: false, lastError: lastFileErr })
            .where(eq(botFileVaultMessages.id, copy.id))
            .run();
        }
      }

      if (!sentThisFile && !abortedByRecipientOrRate && copies.length > 0) {
        await db
          .update(botFiles)
          .set({
            vaultStatus: 'unavailable',
            lastVaultError: lastFileErr || 'No vault copies',
            updatedAt: new Date(),
          })
          .where(eq(botFiles.id, file.id))
          .run();
      }
    }

    if (sentMessageIds.length === 0) {
      await releaseBatchSlot();
      if (!abortedByRecipientOrRate) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('uploader:file_unavailable', {}, lang)).build(),
        });
      }
      return { delivered: false, reason: abortedByRecipientOrRate ? 'RATE_LIMITED' : 'UNAVAILABLE' };
    }

    if (!reservedBatchSlot) {
      await db
        .update(botBatches)
        .set({ downloadCount: sql`${botBatches.downloadCount} + 1` })
        .where(eq(botBatches.id, batch.id))
        .run();
    }

    const deleteSec =
      batch.deleteAfterSeconds !== null && batch.deleteAfterSeconds !== undefined
        ? Number(batch.deleteAfterSeconds)
        : Number(botSettings.autoDeleteSeconds || 0);

    if (deleteSec > 0) {
      try {
        const noticeText = formatUploaderMessage(
          'delete_notice',
          { delete_seconds: deleteSec, file_name: `${sentMessageIds.length} files` },
          botSettings,
          lang,
        );
        const noticeMsg = await client.sendMessage({
          chat_id: chatId,
          ...richMessage().raw(noticeText).build(),
        });
        if (noticeMsg?.message_id) sentMessageIds.push(noticeMsg.message_id);
      } catch {}

      const deleteAt = Math.floor(Date.now() / 1000) + deleteSec;
      const rowsToInsert = sentMessageIds.map((mid) => ({
        botId: bot.botId,
        chatId,
        messageId: mid,
        deleteAt,
        attempts: 0,
        maxAttempts: 3,
        status: 'pending',
      }));
      const insertedRows = await db
        .insert(scheduledDeletions)
        .values(rowsToInsert)
        .returning({ id: scheduledDeletions.id });
      const recordIds = Array.isArray(insertedRows)
        ? insertedRows.map((r) => r?.id).filter(Boolean)
        : [];

      if (deleteSec <= 86400) {
        try {
          await tasks.enqueue(
            'deleteMessages',
            { botId: bot.botId, chatId, messageIds: sentMessageIds, recordIds },
            { delay: deleteSec },
          );
        } catch {}
      }
    }

    return { delivered: true, batchId: batch.id, count: sentMessageIds.length };
  }

  /**
   * Sends a free admin preview of a single file (no auto-delete, no protect_content,
   * no force-join/password/limit checks, and does not increment downloadCount).
   */
  async deliverPreview({ bot, client, chatId, fileId }) {
    const file = await db.select().from(botFiles).where(eq(botFiles.id, Number(fileId))).get();
    if (!file || Number(file.botId) !== Number(bot.botId)) {
      return { delivered: false, reason: 'NOT_FOUND' };
    }

    const copies = await db
      .select()
      .from(botFileVaultMessages)
      .where(eq(botFileVaultMessages.fileId, file.id))
      .orderBy(desc(botFileVaultMessages.isHealthy), asc(botFileVaultMessages.sortOrder), asc(botFileVaultMessages.id))
      .all();

    for (const copy of copies) {
      try {
        const copyParams = {
          chat_id: chatId,
          from_chat_id: copy.vaultChatId,
          message_id: copy.messageId,
        };
        applyCaptionParam(copyParams, file.caption);
        const res = await client.copyMessage(copyParams);
        if (res?.message_id) {
          return { delivered: true, fileId: file.id, messageId: res.message_id };
        }
      } catch {
        // Try next copy
      }
    }

    return { delivered: false, reason: 'UNAVAILABLE' };
  }

  /**
   * Sends a free admin preview of all files inside a batch/pack (no auto-delete, no limits).
   */
  async deliverBatchPreview({ bot, client, chatId, batchId }) {
    const batch = await db.select().from(botBatches).where(eq(botBatches.id, Number(batchId))).get();
    if (!batch || Number(batch.botId) !== Number(bot.botId)) {
      return { delivered: false, reason: 'NOT_FOUND' };
    }

    const fileIds = Array.isArray(batch.fileIds) ? batch.fileIds : [];
    if (fileIds.length === 0) return { delivered: false, reason: 'EMPTY' };

    let sentCount = 0;
    for (const fid of fileIds) {
      const res = await this.deliverPreview({ bot, client, chatId, fileId: fid });
      if (res.delivered) sentCount++;
    }

    return sentCount > 0
      ? { delivered: true, batchId: batch.id, count: sentCount }
      : { delivered: false, reason: 'UNAVAILABLE' };
  }
}

export const fileDeliveryService = new FileDeliveryService();
