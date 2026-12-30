import { db, kv } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { botVaultChannels, botFiles, botBatches, botFileVaultMessages } from '../../tgcloud/schema.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { i18n } from '../core/i18n/I18n.js';
import { generateFileSecret, generateBatchSecret } from './SecretGenerator.js';
import { formatUploaderMessage } from './MessageFormatter.js';
import { resolvePublicBotUsername } from '../services/ManagedBotService.js';

const MEDIA_GROUP_KV_TTL_SEC = 120;

export function getMaxBatchFiles(platformSettings) {
  const raw = platformSettings?.maxBatchFiles;
  if (raw === undefined || raw === null) return 20;
  const val = Number(raw);
  if (!Number.isFinite(val) || val <= 0) return 0; // 0 = unlimited
  return Math.floor(val);
}

export function detectMedia(message) {
  if (!message) return null;
  // Check animation BEFORE document because Telegram populates both fields on GIFs
  if (message.animation) return { type: 'animation', fileName: message.animation.file_name || 'animation.gif' };
  if (message.document) return { type: 'document', fileName: message.document.file_name || 'document' };
  if (message.video) return { type: 'video', fileName: message.video.file_name || 'video.mp4' };
  if (message.photo?.length) return { type: 'photo', fileName: 'photo.jpg' };
  if (message.audio) return { type: 'audio', fileName: message.audio.file_name || message.audio.title || 'audio.mp3' };
  if (message.voice) return { type: 'voice', fileName: 'voice.ogg' };
  if (message.video_note) return { type: 'video_note', fileName: 'video_note.mp4' };
  if (message.sticker) return { type: 'sticker', fileName: message.sticker.emoji ? `sticker_${message.sticker.emoji}` : 'sticker.webp' };
  return null;
}

export class UploadHandler {
  async _loadActiveVaults(botId) {
    return db
      .select()
      .from(botVaultChannels)
      .where(and(eq(botVaultChannels.botId, botId), eq(botVaultChannels.isActive, true)))
      .orderBy(asc(botVaultChannels.sortOrder), asc(botVaultChannels.id))
      .all();
  }

  async _replicateMessage({ bot, client, vaults, chatId, uploaderUserId, message }) {
    const media = detectMedia(message);
    if (!media) return null;

    const replicated = [];
    let backupCount = 0;
    for (let i = 0; i < vaults.length; i++) {
      const vault = vaults[i];
      try {
        const fwd = await client.forwardMessage({
          chat_id: vault.chatId,
          from_chat_id: chatId,
          message_id: message.message_id,
        });
        if (fwd?.message_id) {
          backupCount++;
          replicated.push({
            vaultChatId: vault.chatId,
            messageId: fwd.message_id,
            sortOrder: replicated.length,
          });
        }
      } catch (err) {
        console.warn(`Vault forward failed (bot=${bot.botId}, vault=${vault.chatId}):`, err?.description || err?.message);
      }
    }

    // Always include the uploader's Private Chat (PV) message as built-in storage / fallback.
    // When 0 backup vaults exist, this is sortOrder 0 (instant upload, zero extra API calls).
    // When backup vaults exist, this sits after them as a resilient failover copy.
    const pvChatId = Number(chatId);
    const pvMessageId = Number(message.message_id);
    if (
      pvChatId &&
      pvMessageId &&
      !replicated.some((r) => Number(r.vaultChatId) === pvChatId && Number(r.messageId) === pvMessageId)
    ) {
      replicated.push({
        vaultChatId: pvChatId,
        messageId: pvMessageId,
        sortOrder: replicated.length,
      });
    }

    if (replicated.length === 0) return null;

    const secret = generateFileSecret(12);
    const vaultStatus = vaults.length === 0 || backupCount === vaults.length ? 'healthy' : 'degraded';

    const inserted = await db
      .insert(botFiles)
      .values({
        botId: bot.botId,
        ownerUserId: bot.ownerUserId,
        secret,
        uploaderUserId,
        mediaType: media.type,
        fileName: media.fileName,
        caption: message.caption || null,
        deleteAfterSeconds: null,
        downloadCount: 0,
        isActive: true,
        vaultStatus,
        updatedAt: new Date(),
      })
      .returning({ id: botFiles.id });

    const fileId = inserted?.[0]?.id;
    if (fileId) {
      await db
        .insert(botFileVaultMessages)
        .values(
          replicated.map((r) => ({
            fileId,
            botId: bot.botId,
            vaultChatId: r.vaultChatId,
            messageId: r.messageId,
            sortOrder: r.sortOrder,
            isHealthy: true,
          })),
        )
        .run();
    }

    return { fileId, media, secret, replicatedCount: replicated.length, backupCount };
  }

  _buildBatchControls(batchId, count, lang) {
    return inlineKeyboard()
      .button(i18n.t('uploader:btn_batch_finish', { count }, lang), `batch:finish:${batchId}`, { style: 'success' })
      .row()
      .button(i18n.t('core:nav.cancel', {}, lang), `batch:cancel:${batchId}`, { style: 'danger' })
      .row()
      .buildMarkup();
  }

  async _editOrSend(client, chatId, messageId, payload) {
    if (messageId) {
      try {
        await client.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          ...payload,
        });
        return messageId;
      } catch {
        // Fallback to sending a new message if message was deleted or unchanged
      }
    }
    const sent = await client.sendMessage({ chat_id: chatId, ...payload });
    return sent?.message_id || null;
  }

  async handle({ bot, botSettings, platformSettings = null, client, message, lang = 'fa', batchId = null, showManageButton = false }) {
    const media = detectMedia(message);
    if (!media) return false;

    // Route gallery/album items through media_group_id handler so split polls also merge cleanly
    if (message.media_group_id) {
      return this.handleMediaGroup({
        bot,
        botSettings,
        platformSettings,
        client,
        messages: [message],
        lang,
        batchId,
        showManageButton,
      });
    }

    const chatId = message.chat.id;
    const uploaderUserId = message.from.id;
    const maxBatchFiles = getMaxBatchFiles(platformSettings);

    // Enforce batch file cap BEFORE forwarding to vaults
    let activeBatch = null;
    if (batchId) {
      activeBatch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.id, Number(batchId)), eq(botBatches.botId, bot.botId), eq(botBatches.isActive, false)))
        .get();
      if (activeBatch) {
        const currentCount = Array.isArray(activeBatch.fileIds) ? activeBatch.fileIds.length : 0;
        if (maxBatchFiles > 0 && currentCount >= maxBatchFiles) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage()
              .quote(i18n.t('uploader:batch_limit_reached', { count: currentCount, max: maxBatchFiles }, lang))
              .build(),
            reply_markup: this._buildBatchControls(activeBatch.id, currentCount, lang),
          });
          return true;
        }
      }
    }

    const vaults = await this._loadActiveVaults(bot.botId);

    const statusMsg = await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .raw(formatUploaderMessage('upload_processing', { file_name: media.fileName }, botSettings, lang))
        .build(),
    });

    const result = await this._replicateMessage({ bot, client, vaults, chatId, uploaderUserId, message });
    if (!result || !result.fileId) {
      await client.editMessageText({
        chat_id: chatId,
        message_id: statusMsg.message_id,
        ...richMessage().quote(i18n.t('uploader:upload_failed', {}, lang)).build(),
      });
      return true;
    }

    // If uploading inside an active Batch session, append to batch and show Finish button
    if (activeBatch) {
      const nextIds = [...(Array.isArray(activeBatch.fileIds) ? activeBatch.fileIds : []), result.fileId];
      await db
        .update(botBatches)
        .set({ fileIds: nextIds })
        .where(eq(botBatches.id, activeBatch.id))
        .run();

      const maxLabel = maxBatchFiles > 0 ? String(maxBatchFiles) : '∞';
      await client.editMessageText({
        chat_id: chatId,
        message_id: statusMsg.message_id,
        ...richMessage()
          .quote(
            i18n.t(
              'uploader:batch_item_added',
              { count: nextIds.length, max: maxLabel, file_name: result.media.fileName },
              lang,
            ),
          )
          .build(),
        reply_markup: this._buildBatchControls(activeBatch.id, nextIds.length, lang),
      });
      return true;
    }

    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${result.secret}`;
    const storageInfo =
      result.backupCount > 0
        ? i18n.t('uploader:storage_pv_and_vaults', { count: result.backupCount }, lang)
        : i18n.t('uploader:storage_pv_only', {}, lang);
    const successText = formatUploaderMessage(
      'upload_success',
      {
        file_name: result.media.fileName,
        vault_count: result.replicatedCount,
        storage_info: storageInfo,
        link,
      },
      botSettings,
      lang,
    );

    const kb = inlineKeyboard()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row();
    if (showManageButton && result.fileId) {
      kb.button(i18n.t('uploader:panel.btn_manage_item', {}, lang), `adm:file:open:${result.fileId}`)
        .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
        .row();
    }

    await client.editMessageText({
      chat_id: chatId,
      message_id: statusMsg.message_id,
      ...richMessage().raw(successText).build(),
      reply_markup: kb.buildMarkup(),
    });

    return true;
  }

  async handleMediaGroup({ bot, botSettings, platformSettings = null, client, messages = [], lang = 'fa', batchId = null, showManageButton = false }) {
    const validMessages = messages.filter((m) => detectMedia(m));
    if (validMessages.length === 0) return false;

    const firstMsg = validMessages[0];
    const chatId = firstMsg.chat.id;
    const uploaderUserId = firstMsg.from.id;
    const mediaGroupId = String(firstMsg.media_group_id || '');
    const maxBatchFiles = getMaxBatchFiles(platformSettings);
    const maxLabel = maxBatchFiles > 0 ? String(maxBatchFiles) : '∞';

    const vaults = await this._loadActiveVaults(bot.botId);

    const mgKey = mediaGroupId ? `mg:${bot.botId}:${chatId}:${mediaGroupId}` : null;
    const prevMg = mgKey ? await kv.get(mgKey).catch(() => null) : null;

    // Case A: Gallery sent inside an active /batch session
    if (batchId) {
      const batch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.id, Number(batchId)), eq(botBatches.botId, bot.botId), eq(botBatches.isActive, false)))
        .get();
      if (batch) {
        const existingIds = Array.isArray(batch.fileIds) ? [...batch.fileIds] : [];
        const remaining = maxBatchFiles > 0 ? Math.max(0, maxBatchFiles - existingIds.length) : validMessages.length;
        const reuseStatusId = prevMg?.mode === 'batch' && prevMg?.batchId === batch.id ? prevMg.statusMsgId : null;

        if (remaining === 0) {
          await this._editOrSend(client, chatId, reuseStatusId, {
            ...richMessage()
              .quote(i18n.t('uploader:batch_limit_reached', { count: existingIds.length, max: maxBatchFiles }, lang))
              .build(),
            reply_markup: this._buildBatchControls(batch.id, existingIds.length, lang),
          });
          return true;
        }

        const toProcess = validMessages.slice(0, remaining);
        let statusMsgId = reuseStatusId;
        if (!statusMsgId) {
          const sent = await client.sendMessage({
            chat_id: chatId,
            ...richMessage()
              .quote(i18n.t('uploader:gallery_processing', { count: toProcess.length }, lang))
              .build(),
          });
          statusMsgId = sent?.message_id || null;
        }

        const addedIds = [];
        for (const msg of toProcess) {
          const res = await this._replicateMessage({ bot, client, vaults, chatId, uploaderUserId, message: msg });
          if (res?.fileId) addedIds.push(res.fileId);
        }

        if (addedIds.length === 0 && !reuseStatusId) {
          await this._editOrSend(client, chatId, statusMsgId, {
            ...richMessage().quote(i18n.t('uploader:upload_failed', {}, lang)).build(),
          });
          return true;
        }

        const nextIds = [...existingIds, ...addedIds];
        await db.update(botBatches).set({ fileIds: nextIds }).where(eq(botBatches.id, batch.id)).run();

        const prevAdded = prevMg?.mode === 'batch' && prevMg?.batchId === batch.id ? Number(prevMg.addedTotal || 0) : 0;
        const prevSkipped = prevMg?.mode === 'batch' && prevMg?.batchId === batch.id ? Number(prevMg.skippedCount || 0) : 0;
        const addedTotal = prevAdded + addedIds.length;
        const skippedCount = prevSkipped + Math.max(0, validMessages.length - remaining);

        let body = i18n.t(
          'uploader:gallery_added_to_batch',
          { added: addedTotal, count: nextIds.length, max: maxLabel },
          lang,
        );
        if (skippedCount > 0 && maxBatchFiles > 0) {
          body += `\n\n${i18n.t('uploader:gallery_partial_limit', { max: maxBatchFiles, skipped: skippedCount }, lang)}`;
        }

        statusMsgId = await this._editOrSend(client, chatId, statusMsgId, {
          ...richMessage().quote(body).build(),
          reply_markup: this._buildBatchControls(batch.id, nextIds.length, lang),
        });

        if (mgKey) {
          await kv
            .set(
              mgKey,
              { mode: 'batch', batchId: batch.id, statusMsgId, addedTotal, skippedCount },
              { ttl: MEDIA_GROUP_KV_TTL_SEC },
            )
            .catch(() => {});
        }
        return true;
      }
    }

    // Case B: Gallery sent OUTSIDE /batch -> Auto-Pack into a single b-<secret> link
    let batch = null;
    let statusMsgId = null;
    if (prevMg?.mode === 'auto' && prevMg?.batchId) {
      batch = await db.select().from(botBatches).where(eq(botBatches.id, Number(prevMg.batchId))).get();
      if (batch) statusMsgId = prevMg.statusMsgId || null;
    }

    if (!batch) {
      const secret = generateBatchSecret(12);
      const inserted = await db
        .insert(botBatches)
        .values({
          botId: bot.botId,
          ownerUserId: bot.ownerUserId,
          uploaderUserId,
          secret,
          fileIds: [],
          isActive: true,
        })
        .returning({ id: botBatches.id, secret: botBatches.secret });

      const newId = inserted?.[0]?.id;
      if (!newId) return false;
      batch = { id: newId, secret: inserted[0].secret || secret, fileIds: [] };
    }

    const existingIds = Array.isArray(batch.fileIds) ? [...batch.fileIds] : [];
    const remaining = maxBatchFiles > 0 ? Math.max(0, maxBatchFiles - existingIds.length) : validMessages.length;
    const toProcess = validMessages.slice(0, remaining);

    if (!statusMsgId) {
      const sent = await client.sendMessage({
        chat_id: chatId,
        ...richMessage()
          .quote(i18n.t('uploader:gallery_processing', { count: Math.max(1, toProcess.length) }, lang))
          .build(),
      });
      statusMsgId = sent?.message_id || null;
    }

    const addedIds = [];
    for (const msg of toProcess) {
      const res = await this._replicateMessage({ bot, client, vaults, chatId, uploaderUserId, message: msg });
      if (res?.fileId) addedIds.push(res.fileId);
    }

    const nextIds = [...existingIds, ...addedIds];
    if (nextIds.length === 0) {
      await this._editOrSend(client, chatId, statusMsgId, {
        ...richMessage().quote(i18n.t('uploader:upload_failed', {}, lang)).build(),
      });
      return true;
    }

    await db.update(botBatches).set({ fileIds: nextIds, isActive: true }).where(eq(botBatches.id, batch.id)).run();

    const prevSkipped = prevMg?.mode === 'auto' && prevMg?.batchId === batch.id ? Number(prevMg.skippedCount || 0) : 0;
    const skippedCount = prevSkipped + Math.max(0, validMessages.length - remaining);

    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${batch.secret}`;

    let desc = i18n.t('uploader:gallery_ready_desc', { count: nextIds.length, link }, lang);
    if (skippedCount > 0 && maxBatchFiles > 0) {
      desc += `\n\n${i18n.t('uploader:gallery_partial_limit', { max: maxBatchFiles, skipped: skippedCount }, lang)}`;
    }

    const kb = inlineKeyboard()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row();
    if (showManageButton && batch.id) {
      kb.button(i18n.t('uploader:panel.btn_manage_item', {}, lang), `adm:pack:open:${batch.id}`)
        .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
        .row();
    }

    statusMsgId = await this._editOrSend(client, chatId, statusMsgId, {
      ...richMessage()
        .header('🖼', i18n.t('uploader:gallery_ready_title', {}, lang))
        .quote(desc, { raw: true })
        .build(),
      reply_markup: kb.buildMarkup(),
    });

    if (mgKey) {
      await kv
        .set(
          mgKey,
          { mode: 'auto', batchId: batch.id, statusMsgId, skippedCount },
          { ttl: MEDIA_GROUP_KV_TTL_SEC },
        )
        .catch(() => {});
    }

    return true;
  }

  /**
   * Uploads a single file or gallery as an inactive draft for the Guided Upload Wizard.
   */
  async uploadDraftForWizard({ bot, platformSettings = null, client, messages = [], lang = 'fa' }) {
    const validMessages = messages.filter((m) => detectMedia(m));
    if (validMessages.length === 0) return null;

    const firstMsg = validMessages[0];
    const chatId = firstMsg.chat.id;
    const uploaderUserId = firstMsg.from.id;
    const maxBatchFiles = getMaxBatchFiles(platformSettings);

    const vaults = await this._loadActiveVaults(bot.botId);

    const statusMsg = await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .quote(i18n.t('uploader:gallery_processing', { count: validMessages.length }, lang))
        .build(),
    });

    const limit = maxBatchFiles > 0 ? Math.min(validMessages.length, maxBatchFiles) : validMessages.length;
    const toProcess = validMessages.slice(0, limit);
    const replicated = [];
    for (const msg of toProcess) {
      const res = await this._replicateMessage({ bot, client, vaults, chatId, uploaderUserId, message: msg });
      if (res?.fileId) replicated.push(res);
    }

    if (replicated.length === 0) {
      await this._editOrSend(client, chatId, statusMsg?.message_id, {
        ...richMessage().quote(i18n.t('uploader:upload_failed', {}, lang)).build(),
      });
      return null;
    }

    if (replicated.length === 1 && !firstMsg.media_group_id) {
      const one = replicated[0];
      await db.update(botFiles).set({ isActive: false }).where(eq(botFiles.id, one.fileId)).run();
      if (statusMsg?.message_id) {
        try { await client.deleteMessage({ chat_id: chatId, message_id: statusMsg.message_id }); } catch {}
      }
      return {
        targetType: 'file',
        targetId: one.fileId,
        fileName: one.media.fileName,
        fileCount: 1,
        secret: one.secret,
        caption: firstMsg.caption || null,
      };
    }

    const secret = generateBatchSecret(12);
    const fileIds = replicated.map((r) => r.fileId);
    const inserted = await db
      .insert(botBatches)
      .values({
        botId: bot.botId,
        ownerUserId: bot.ownerUserId,
        uploaderUserId,
        secret,
        fileIds,
        isActive: false,
      })
      .returning({ id: botBatches.id, secret: botBatches.secret });

    if (statusMsg?.message_id) {
      try { await client.deleteMessage({ chat_id: chatId, message_id: statusMsg.message_id }); } catch {}
    }

    const batchId = inserted?.[0]?.id;
    if (!batchId) return null;

    return {
      targetType: 'batch',
      targetId: batchId,
      fileName: `${fileIds.length} files`,
      fileCount: fileIds.length,
      secret: inserted[0].secret || secret,
      caption: null,
      mediaGroupId: firstMsg.media_group_id ? String(firstMsg.media_group_id) : null,
    };
  }
}

export const uploadHandler = new UploadHandler();
