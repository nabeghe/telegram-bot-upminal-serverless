import { db } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { botVaultChannels, botFiles, botBatches, botFileVaultMessages } from '../../tgcloud/schema.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { i18n } from '../core/i18n/I18n.js';
import { generateFileSecret } from './SecretGenerator.js';
import { formatUploaderMessage } from './MessageFormatter.js';
import { getManagerBotUsername, resolvePublicBotUsername } from '../services/ManagedBotService.js';

export function detectMedia(message) {
  if (!message) return null;
  if (message.document) return { type: 'document', fileName: message.document.file_name || 'document' };
  if (message.video) return { type: 'video', fileName: message.video.file_name || 'video.mp4' };
  if (message.photo?.length) return { type: 'photo', fileName: 'photo.jpg' };
  if (message.audio) return { type: 'audio', fileName: message.audio.file_name || message.audio.title || 'audio.mp3' };
  if (message.voice) return { type: 'voice', fileName: 'voice.ogg' };
  if (message.animation) return { type: 'animation', fileName: message.animation.file_name || 'animation.gif' };
  if (message.video_note) return { type: 'video_note', fileName: 'video_note.mp4' };
  if (message.sticker) return { type: 'sticker', fileName: message.sticker.emoji ? `sticker_${message.sticker.emoji}` : 'sticker.webp' };
  return null;
}

export class UploadHandler {
  async handle({ bot, botSettings, client, message, lang = 'fa', batchId = null }) {
    const media = detectMedia(message);
    if (!media) return false;

    const chatId = message.chat.id;
    const uploaderUserId = message.from.id;

    const vaults = await db
      .select()
      .from(botVaultChannels)
      .where(and(eq(botVaultChannels.botId, bot.botId), eq(botVaultChannels.isActive, true)))
      .orderBy(asc(botVaultChannels.sortOrder), asc(botVaultChannels.id))
      .all();

    if (vaults.length === 0) {
      const managerUsername = await getManagerBotUsername();
      const payload = {
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:upload_no_vault', {}, lang)).build(),
      };
      if (managerUsername) {
        const deepLink = `https://t.me/${managerUsername}?start=vaults_${bot.botId}`;
        payload.reply_markup = inlineKeyboard()
          .url(i18n.t('uploader:btn_add_vault_in_manager', {}, lang), deepLink, { style: 'primary' })
          .row()
          .buildMarkup();
      }
      await client.sendMessage(payload);
      return true;
    }

    const statusMsg = await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .raw(formatUploaderMessage('upload_processing', { file_name: media.fileName }, botSettings, lang))
        .build(),
    });

    const replicated = [];
    for (let i = 0; i < vaults.length; i++) {
      const vault = vaults[i];
      try {
        const fwd = await client.forwardMessage({
          chat_id: vault.chatId,
          from_chat_id: chatId,
          message_id: message.message_id,
        });
        if (fwd?.message_id) {
          replicated.push({
            vaultChatId: vault.chatId,
            messageId: fwd.message_id,
            sortOrder: i,
          });
        }
      } catch (err) {
        console.warn(`Vault forward failed (bot=${bot.botId}, vault=${vault.chatId}):`, err?.description || err?.message);
      }
    }

    if (replicated.length === 0) {
      await client.editMessageText({
        chat_id: chatId,
        message_id: statusMsg.message_id,
        ...richMessage().quote(i18n.t('uploader:upload_failed', {}, lang)).build(),
      });
      return true;
    }

    const secret = generateFileSecret(12);
    const vaultStatus = replicated.length === vaults.length ? 'healthy' : 'degraded';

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

    // If uploading inside an active Batch session, append to batch and show Finish button
    if (batchId && fileId) {
      const batch = await db.select().from(botBatches).where(eq(botBatches.id, Number(batchId))).get();
      if (batch) {
        const nextIds = [...(Array.isArray(batch.fileIds) ? batch.fileIds : []), fileId];
        await db
          .update(botBatches)
          .set({ fileIds: nextIds })
          .where(eq(botBatches.id, batch.id))
          .run();

        const kb = inlineKeyboard()
          .button(i18n.t('uploader:btn_batch_finish', { count: nextIds.length }, lang), `batch:finish:${batch.id}`, { style: 'success' })
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), `batch:cancel:${batch.id}`, { style: 'danger' })
          .row();

        await client.editMessageText({
          chat_id: chatId,
          message_id: statusMsg.message_id,
          ...richMessage()
            .quote(i18n.t('uploader:batch_item_added', { count: nextIds.length, file_name: media.fileName }, lang))
            .build(),
          reply_markup: kb.buildMarkup(),
        });
        return true;
      }
    }

    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${secret}`;
    const successText = formatUploaderMessage(
      'upload_success',
      {
        file_name: media.fileName,
        vault_count: replicated.length,
        link,
      },
      botSettings,
      lang,
    );

    const kb = inlineKeyboard()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row();

    await client.editMessageText({
      chat_id: chatId,
      message_id: statusMsg.message_id,
      ...richMessage().raw(successText).build(),
      reply_markup: kb.buildMarkup(),
    });

    return true;
  }
}

export const uploadHandler = new UploadHandler();
