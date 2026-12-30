import { db, kv } from 'sdk';
import { eq, and, asc, desc, sql } from 'sdk/db';
import {
  botAdmins,
  botBatches,
  botChats,
  botFiles,
  botForceJoinChannels,
  botVaultChannels,
  chats,
  managedBots,
} from '../../tgcloud/schema.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard, replyKeyboard, removeKeyboard } from '../core/ui/RichMessage.js';
import {
  BOT_ADMIN_PERMISSIONS,
  BOT_ADMIN_PERM_ICONS,
  DEFAULT_SUBADMIN_PERMISSIONS,
  hasBotPerm,
  normalizeBotAdminPermissions,
  extractSecretOrId,
} from '../core/auth/BotAdminPermissions.js';
import {
  deleteFileCascade,
  deleteBatchCascade,
  deleteForceJoinChannelCascade,
  getManagedBotStats,
  getManagerBotUsername,
  mergeBotSettings,
  resolvePublicBotUsername,
} from '../services/ManagedBotService.js';
import { isPaidStarsFilesAllowed } from '../services/ManagedBotCascade.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import { detectMedia, getMaxBatchFiles, uploadHandler } from './UploadHandler.js';
import { fileDeliveryService } from './FileDeliveryService.js';
import { computeReorderUpdates, nextSortOrder } from '../utils/sortOrder.js';

const PAGE_SIZE = 10;
const WIZARD_KV_TTL_SEC = 1800;
const MENU_MSG_KV_TTL_SEC = 172800; // 48h (Telegram deleteMessage window)
const TEMPLATE_VARS = {
  welcome: '{user_name}, {bot_username}',
  default_user: '{user_name}, {bot_username}',
  delete_notice: '{delete_seconds}, {file_name}',
  force_join_prompt: '{user_name}, {bot_username}',
  upload_success: '{file_name}, {storage_info}, {vault_count}, {link}',
};

function wizardKey(botId, chatId) {
  return `wiz:${botId}:${chatId}`;
}

function fjWizardKey(botId, chatId) {
  return `fj_wiz:${botId}:${chatId}`;
}

function menuMsgKey(botId, chatId) {
  return `menu_msg:${botId}:${chatId}`;
}

export async function trackAndReplaceBotMenu({ botId, client, chatId, newMessageId }) {
  if (!botId || !chatId || !newMessageId) return;
  const key = menuMsgKey(botId, chatId);
  const prevId = await kv.get(key).catch(() => null);
  await kv.set(key, Number(newMessageId), { ttl: MENU_MSG_KV_TTL_SEC }).catch(() => {});
  if (prevId && Number(prevId) !== Number(newMessageId)) {
    try {
      await client.deleteMessage({ chat_id: chatId, message_id: Number(prevId) });
    } catch {
      // Ignore if already deleted or older than Telegram's 48h window
    }
  }
}

export async function clearTrackedBotMenu(botId, chatId) {
  if (!botId || !chatId) return;
  await kv.delete(menuMsgKey(botId, chatId)).catch(() => {});
}

export class InBotAdminPanel {
  async _setPending(botId, chatId, pendingPayload) {
    await db
      .update(botChats)
      .set({ pendingPayload, updatedAt: new Date() })
      .where(and(eq(botChats.botId, botId), eq(botChats.chatId, Number(chatId))))
      .run();
  }

  async _editOrSend(client, chatId, messageId, payload, { botId = null, trackMenu = true } = {}) {
    let resultMsgId = null;
    if (messageId) {
      try {
        await client.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          ...payload,
        });
        resultMsgId = messageId;
      } catch (err) {
        if (/message is not modified/i.test(String(err?.description || ''))) {
          resultMsgId = messageId;
        }
        // Fallback to sending a new message for any other edit error
      }
    }
    if (!resultMsgId) {
      const sent = await client.sendMessage({ chat_id: chatId, ...payload });
      resultMsgId = sent?.message_id || null;
    }
    if (botId && trackMenu && resultMsgId) {
      await trackAndReplaceBotMenu({ botId, client, chatId, newMessageId: resultMsgId });
    }
    return resultMsgId;
  }

  _canManageSubAdmin(access, callerId, targetRow) {
    if (!access?.isActive) return false;
    if (access.isOwner) return true;
    if (!targetRow) return false;
    if (Number(targetRow.userId) === Number(callerId)) return false;
    const targetPerms = normalizeBotAdminPermissions(targetRow.permissions);
    return targetPerms.every((p) => hasBotPerm(access, p));
  }

  _formatExpiry(expiresAt) {
    if (!expiresAt || expiresAt <= 0) return '∞';
    const d = new Date(Number(expiresAt) * 1000);
    if (!Number.isFinite(d.getTime())) return '∞';
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }

  // ---------------------------------------------------------------------------
  // 1. HOME ADMIN MENU
  // ---------------------------------------------------------------------------
  async renderHome({ bot, botSettings = null, client, chatId, access, lang = 'fa', messageId = null }) {
    const canUpload = hasBotPerm(access, 'upload');
    const canFiles = hasBotPerm(access, 'files');
    const canForceJoin = hasBotPerm(access, 'force_join');
    const canSettings = hasBotPerm(access, 'settings');
    const canAdmins = hasBotPerm(access, 'admins');
    const canStats = hasBotPerm(access, 'stats');

    const roleLabel = access.isOwner
      ? i18n.t('uploader:panel.role_owner', {}, lang)
      : i18n.t('uploader:panel.role_subadmin', {}, lang);

    const msg = richMessage()
      .header('🛡', i18n.t('uploader:panel.home_title', { username: bot.username }, lang))
      .quote(i18n.t('uploader:panel.home_desc', { role: roleLabel }, lang), { raw: true })
      .build();

    const kb = inlineKeyboard();
    if (canUpload) {
      kb.button(i18n.t('uploader:panel.btn_wizard', {}, lang), 'adm:wiz:start', { style: 'primary' })
        .button(i18n.t('uploader:panel.btn_quick', {}, lang), 'adm:quick')
        .row();
      kb.button(i18n.t('uploader:btn_batch_start', {}, lang), 'batch:start', { style: 'success' }).row();
    }
    if (canFiles) {
      kb.button(i18n.t('uploader:panel.btn_search', {}, lang), 'adm:search')
        .button(i18n.t('uploader:panel.btn_files', {}, lang), 'adm:files:f:0')
        .row();
    }
    if (canForceJoin || canSettings) {
      if (canForceJoin) kb.button(i18n.t('uploader:panel.btn_force_join', {}, lang), 'adm:fj:list');
      if (canSettings) kb.button(i18n.t('uploader:panel.btn_settings', {}, lang), 'adm:settings');
      kb.row();
    }
    if (canAdmins || canStats) {
      if (canStats) kb.button(i18n.t('uploader:panel.btn_stats', {}, lang), 'adm:stats');
      if (canAdmins) kb.button(i18n.t('uploader:panel.btn_admins', {}, lang), 'adm:admins:0');
      kb.row();
    }
    const languageMode = botSettings?.languageMode || bot?.settings?.languageMode || 'both';
    if (languageMode === 'both') {
      kb.button(i18n.t('core:lang.switch_btn', {}, lang), 'lang:toggle').row();
    }

    await this._editOrSend(
      client,
      chatId,
      messageId,
      {
        ...msg,
        reply_markup: kb.buildMarkup(),
      },
      { botId: bot.botId },
    );
  }

  // ---------------------------------------------------------------------------
  // 2. GUIDED UPLOAD WIZARD
  // ---------------------------------------------------------------------------
  async _startWizard({ bot, client, chatId, lang, messageId = null }) {
    const state = {
      step: 'media',
      targetType: null,
      targetId: null,
      fileName: '',
      fileCount: 0,
      secret: '',
      caption: null,
      password: null,
      maxDownloads: null,
      expiresAt: null,
      expiresHours: null,
      deleteAfterSeconds: null,
      protectContent: null,
    };
    await kv.set(wizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
    await this._setPending(bot.botId, chatId, 'adm:wiz');
    await this._renderWizardStep({ bot, client, chatId, state, lang, messageId });
  }

  async _cancelWizard({ bot, client, chatId, access, lang, messageId = null }) {
    const state = await kv.get(wizardKey(bot.botId, chatId)).catch(() => null);
    if (state?.targetId) {
      try {
        if (state.targetType === 'file') {
          await deleteFileCascade(bot.botId, state.targetId);
        } else if (state.targetType === 'batch') {
          await deleteBatchCascade(bot.botId, state.targetId);
        }
      } catch {}
    }
    await kv.delete(wizardKey(bot.botId, chatId)).catch(() => {});
    await this._setPending(bot.botId, chatId, null);
    await this.renderHome({ bot, client, chatId, access, lang, messageId });
  }

  async _renderWizardStep({ bot, client, chatId, state, lang, messageId = null }) {
    const kb = inlineKeyboard();
    let msg;

    if (state.step === 'media') {
      msg = richMessage()
        .header('🎛', i18n.t('uploader:wiz.step_media_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_media_desc', {}, lang))
        .build();
      kb.button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' }).row();
    } else if (state.step === 'caption') {
      msg = richMessage()
        .header('✏️', i18n.t('uploader:wiz.step_caption_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_caption_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_skip', {}, lang), 'adm:wiz:cap:keep', { style: 'primary' })
        .button(i18n.t('uploader:wiz.btn_clear_caption', {}, lang), 'adm:wiz:cap:clear')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'password') {
      msg = richMessage()
        .header('🔐', i18n.t('uploader:wiz.step_pwd_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_pwd_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_no_pwd', {}, lang), 'adm:wiz:pwd:none', { style: 'primary' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'max_dl') {
      msg = richMessage()
        .header('🔢', i18n.t('uploader:wiz.step_maxdl_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_maxdl_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_unlimited', {}, lang), 'adm:wiz:maxdl:0', { style: 'primary' })
        .row()
        .button('1', 'adm:wiz:maxdl:1')
        .button('10', 'adm:wiz:maxdl:10')
        .button('50', 'adm:wiz:maxdl:50')
        .button('100', 'adm:wiz:maxdl:100')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'expires') {
      msg = richMessage()
        .header('⏳', i18n.t('uploader:wiz.step_exp_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_exp_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_no_expiry', {}, lang), 'adm:wiz:exp:0', { style: 'primary' })
        .row()
        .button(i18n.t('uploader:wiz.exp_1h', {}, lang), 'adm:wiz:exp:1')
        .button(i18n.t('uploader:wiz.exp_24h', {}, lang), 'adm:wiz:exp:24')
        .row()
        .button(i18n.t('uploader:wiz.exp_7d', {}, lang), 'adm:wiz:exp:168')
        .button(i18n.t('uploader:wiz.exp_30d', {}, lang), 'adm:wiz:exp:720')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'auto_del') {
      msg = richMessage()
        .header('⏱', i18n.t('uploader:wiz.step_del_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_del_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_bot_default', {}, lang), 'adm:wiz:del:-1', { style: 'primary' })
        .button(i18n.t('manager:settings.disabled_val', {}, lang), 'adm:wiz:del:0')
        .row()
        .button('10s', 'adm:wiz:del:10')
        .button('15s', 'adm:wiz:del:15')
        .button('20s', 'adm:wiz:del:20')
        .row()
        .button('30s', 'adm:wiz:del:30')
        .button('45s', 'adm:wiz:del:45')
        .button('60s', 'adm:wiz:del:60')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'protect') {
      msg = richMessage()
        .header('🔒', i18n.t('uploader:wiz.step_protect_title', {}, lang))
        .quote(i18n.t('uploader:wiz.step_protect_desc', {}, lang))
        .build();
      kb.button(i18n.t('uploader:wiz.btn_bot_default', {}, lang), 'adm:wiz:prot:inherit', { style: 'primary' })
        .row()
        .button(i18n.t('uploader:wiz.btn_protect_on', {}, lang), 'adm:wiz:prot:on')
        .button(i18n.t('uploader:wiz.btn_protect_off', {}, lang), 'adm:wiz:prot:off')
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    } else if (state.step === 'confirm') {
      const delVal =
        state.deleteAfterSeconds === null
          ? i18n.t('uploader:wiz.btn_bot_default', {}, lang)
          : state.deleteAfterSeconds === 0
            ? i18n.t('manager:settings.disabled_val', {}, lang)
            : i18n.t('manager:settings.seconds_val', { sec: state.deleteAfterSeconds }, lang);
      const protVal =
        state.protectContent === null
          ? i18n.t('uploader:wiz.btn_bot_default', {}, lang)
          : i18n.t(`core:status.${state.protectContent ? 'enabled' : 'disabled'}`, {}, lang);

      const rows = [
        {
          icon: state.targetType === 'batch' ? '📦' : '📄',
          label: i18n.t('uploader:wiz.label_item', {}, lang),
          value: state.targetType === 'batch' ? `${state.fileCount} files` : state.fileName || state.secret,
        },
        {
          icon: '🔐',
          label: i18n.t('manager:files.label_password', {}, lang),
          value: state.password || i18n.t('manager:settings.disabled_val', {}, lang),
          code: Boolean(state.password),
        },
        {
          icon: '🔢',
          label: i18n.t('manager:files.label_max_dl', {}, lang),
          value: state.maxDownloads ? state.maxDownloads : '∞',
        },
        {
          icon: '⏳',
          label: i18n.t('manager:files.label_expires', {}, lang),
          value: state.expiresHours ? `${state.expiresHours}h` : '∞',
        },
        { icon: '⏱', label: i18n.t('manager:files.label_delete_sec', {}, lang), value: delVal },
        { icon: '🔒', label: i18n.t('manager:files.label_protect', {}, lang), value: protVal },
      ];
      if (state.targetType === 'file') {
        rows.splice(1, 0, {
          icon: '✏️',
          label: i18n.t('uploader:wiz.label_caption', {}, lang),
          value: state.caption ? state.caption.slice(0, 60) : '—',
        });
      }

      msg = richMessage()
        .header('✅', i18n.t('uploader:wiz.step_confirm_title', {}, lang))
        .card(rows)
        .build();
      kb.button(i18n.t('uploader:wiz.btn_publish', {}, lang), 'adm:wiz:publish', { style: 'success' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'adm:wiz:cancel', { style: 'danger' })
        .row();
    }

    if (msg) {
      await this._editOrSend(
        client,
        chatId,
        messageId,
        {
          ...msg,
          reply_markup: kb.buildMarkup(),
        },
        { botId: bot.botId },
      );
    }
  }

  async _publishWizard({ bot, client, chatId, state, lang, messageId = null }) {
    if (!state?.targetId) return;
    if (state.targetType === 'file') {
      await db
        .update(botFiles)
        .set({
          caption: state.caption,
          password: state.password,
          maxDownloads: state.maxDownloads,
          expiresAt: state.expiresAt,
          deleteAfterSeconds: state.deleteAfterSeconds,
          protectContent: state.protectContent,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(and(eq(botFiles.id, state.targetId), eq(botFiles.botId, bot.botId)))
        .run();
    } else if (state.targetType === 'batch') {
      await db
        .update(botBatches)
        .set({
          password: state.password,
          maxDownloads: state.maxDownloads,
          expiresAt: state.expiresAt,
          deleteAfterSeconds: state.deleteAfterSeconds,
          protectContent: state.protectContent,
          isActive: true,
        })
        .where(and(eq(botBatches.id, state.targetId), eq(botBatches.botId, bot.botId)))
        .run();
    }

    await kv.delete(wizardKey(bot.botId, chatId)).catch(() => {});
    await this._setPending(bot.botId, chatId, null);

    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${state.secret}`;
    const openCb = state.targetType === 'batch' ? `adm:pack:open:${state.targetId}` : `adm:file:open:${state.targetId}`;

    const msg = richMessage()
      .header('🎉', i18n.t('uploader:wiz.published_title', {}, lang))
      .quote(i18n.t('uploader:wiz.published_desc', { link }, lang), { raw: true })
      .build();

    const kb = inlineKeyboard()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row()
      .button(i18n.t('uploader:panel.btn_manage_item', {}, lang), openCb)
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await clearTrackedBotMenu(bot.botId, chatId);
    await this._editOrSend(
      client,
      chatId,
      messageId,
      {
        ...msg,
        reply_markup: kb.buildMarkup(),
      },
      { trackMenu: false },
    );
  }

  async handleWizardMedia({ bot, platformSettings, client, chatId, messages, lang }) {
    const state = await kv.get(wizardKey(bot.botId, chatId)).catch(() => null);
    if (!state) return false;

    // Handle split-poll trailing album items so they append to the wizard draft instead of leaking publicly
    const firstMgId = messages?.[0]?.media_group_id ? String(messages[0].media_group_id) : null;
    if (
      state.step !== 'media' &&
      firstMgId &&
      state.mediaGroupId &&
      state.mediaGroupId === firstMgId &&
      state.targetType === 'batch' &&
      state.targetId
    ) {
      const batch = await db
        .select()
        .from(botBatches)
        .where(and(eq(botBatches.id, Number(state.targetId)), eq(botBatches.botId, bot.botId)))
        .get();
      if (batch) {
        const currentIds = Array.isArray(batch.fileIds) ? [...batch.fileIds] : [];
        const maxBatchFiles = getMaxBatchFiles(platformSettings);
        const vaults = await uploadHandler._loadActiveVaults(bot.botId);
        for (const msg of messages) {
          if (maxBatchFiles > 0 && currentIds.length >= maxBatchFiles) break;
          if (!detectMedia(msg)) continue;
          const rep = await uploadHandler._replicateMessage({
            bot,
            client,
            vaults,
            chatId,
            uploaderUserId: msg.from?.id || bot.ownerUserId,
            message: msg,
          });
          if (rep?.fileId) currentIds.push(rep.fileId);
        }
        await db.update(botBatches).set({ fileIds: currentIds }).where(eq(botBatches.id, batch.id)).run();
        state.fileCount = currentIds.length;
        state.fileName = `${currentIds.length} files`;
        await kv.set(wizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
      }
      return true;
    }

    if (state.step !== 'media') return false;

    const draft = await uploadHandler.uploadDraftForWizard({
      bot,
      platformSettings,
      client,
      messages,
      lang,
    });
    if (!draft) return true;

    const nextState = {
      ...state,
      targetType: draft.targetType,
      targetId: draft.targetId,
      fileName: draft.fileName || '',
      fileCount: draft.fileCount || 1,
      secret: draft.secret,
      caption: draft.caption || null,
      mediaGroupId: draft.mediaGroupId || null,
      step: draft.targetType === 'file' ? 'caption' : 'password',
    };
    await kv.set(wizardKey(bot.botId, chatId), nextState, { ttl: WIZARD_KV_TTL_SEC });
    await this._renderWizardStep({ bot, client, chatId, state: nextState, lang, messageId: null });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 3. FILE & PACK BROWSER + LINK SEARCH + MANAGEMENT CARD
  // ---------------------------------------------------------------------------
  async _renderFilesList({ bot, client, chatId, tab = 'f', page = 0, lang, messageId = null }) {
    const isPacks = tab === 'b';
    const rawPage = Number(page);
    const requestedPage = Number.isFinite(rawPage) ? Math.max(0, Math.floor(rawPage)) : 0;

    const total = isPacks
      ? await db.$count(botBatches, eq(botBatches.botId, bot.botId))
      : await db.$count(botFiles, eq(botFiles.botId, bot.botId));

    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(requestedPage, totalPages - 1));
    const offset = safePage * PAGE_SIZE;

    const slice = isPacks
      ? await db
          .select()
          .from(botBatches)
          .where(eq(botBatches.botId, bot.botId))
          .orderBy(desc(botBatches.createdAt), desc(botBatches.id))
          .limit(PAGE_SIZE)
          .offset(offset)
          .all()
      : await db
          .select()
          .from(botFiles)
          .where(eq(botFiles.botId, bot.botId))
          .orderBy(desc(botFiles.createdAt), desc(botFiles.id))
          .limit(PAGE_SIZE)
          .offset(offset)
          .all();

    const msgBuilder = richMessage().header('📁', i18n.t('uploader:panel.files_title', {}, lang));
    if (total === 0) {
      msgBuilder.quote(i18n.t(isPacks ? 'uploader:panel.packs_empty' : 'uploader:panel.files_empty', {}, lang));
    } else {
      msgBuilder.text(
        i18n.t(
          'uploader:panel.list_summary',
          { total, page: safePage + 1, total_pages: totalPages },
          lang,
        ),
      );
    }

    const kb = inlineKeyboard()
      .button(i18n.t('uploader:panel.tab_packs', {}, lang), 'adm:files:b:0', { style: isPacks ? 'primary' : undefined })
      .button(i18n.t('uploader:panel.tab_files', {}, lang), 'adm:files:f:0', { style: !isPacks ? 'primary' : undefined })
      .row();

    slice.forEach((item, idx) => {
      const num = offset + idx + 1;
      if (isPacks) {
        const count = Array.isArray(item.fileIds) ? item.fileIds.length : 0;
        const lockIcon = item.password ? '🔐' : '';
        const label = `${num}. 📦 #${item.id} (${count}📁 ${item.downloadCount || 0}⬇) ${lockIcon}`.trim();
        kb.button(label, `adm:pack:open:${item.id}`).row();
      } else {
        const icon = item.isActive ? (item.vaultStatus === 'healthy' ? '📄' : '⚠️') : '⛔️';
        const lockIcon = item.password ? '🔐' : '';
        const name = (item.fileName || item.secret).slice(0, 22);
        const label = `${num}. ${icon} ${name} (${item.downloadCount || 0}⬇) ${lockIcon}`.trim();
        kb.button(label, `adm:file:open:${item.id}`).row();
      }
    });

    if (totalPages > 1) {
      if (safePage > 0) kb.button(i18n.t('core:nav.prev', {}, lang), `adm:files:${tab}:${safePage - 1}`);
      kb.button(`📄 ${safePage + 1}/${totalPages}`, 'adm:noop');
      if (safePage < totalPages - 1) kb.button(i18n.t('core:nav.next', {}, lang), `adm:files:${tab}:${safePage + 1}`);
      kb.row();
    }

    kb.button(i18n.t('uploader:panel.btn_search', {}, lang), 'adm:search')
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await this._editOrSend(client, chatId, messageId, {
      ...msgBuilder.build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _renderItemDetail({ bot, client, chatId, kind, itemId, access, lang, messageId = null }) {
    const isPack = kind === 'pack';
    const item = isPack
      ? await db
          .select()
          .from(botBatches)
          .where(and(eq(botBatches.id, Number(itemId)), eq(botBatches.botId, bot.botId)))
          .get()
      : await db
          .select()
          .from(botFiles)
          .where(and(eq(botFiles.id, Number(itemId)), eq(botFiles.botId, bot.botId)))
          .get();

    if (!item) {
      await this._editOrSend(client, chatId, messageId, {
        ...richMessage().quote(i18n.t('uploader:file_not_found', {}, lang)).build(),
        reply_markup: inlineKeyboard()
          .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
          .row()
          .buildMarkup(),
      });
      return;
    }

    const publicUsername = await resolvePublicBotUsername(bot);
    const link = `https://t.me/${publicUsername}?start=${item.secret}`;
    const delText =
      item.deleteAfterSeconds === null || item.deleteAfterSeconds === undefined
        ? i18n.t('uploader:wiz.btn_bot_default', {}, lang)
        : item.deleteAfterSeconds === 0
          ? i18n.t('manager:settings.disabled_val', {}, lang)
          : i18n.t('manager:settings.seconds_val', { sec: item.deleteAfterSeconds }, lang);
    const protectText =
      item.protectContent === null || item.protectContent === undefined
        ? i18n.t('manager:files.protect_inherit', {}, lang)
        : i18n.t(`core:status.${item.protectContent ? 'enabled' : 'disabled'}`, {}, lang);

    const rows = isPack
      ? [
          { icon: '📦', label: i18n.t('uploader:panel.label_pack_count', {}, lang), value: Array.isArray(item.fileIds) ? item.fileIds.length : 0 },
          { icon: '📥', label: i18n.t('manager:files.label_downloads', {}, lang), value: item.downloadCount || 0 },
        ]
      : [
          { icon: '📦', label: i18n.t('manager:files.label_type', {}, lang), value: item.mediaType },
          { icon: '📝', label: i18n.t('manager:files.label_name', {}, lang), value: item.fileName || item.secret, code: true },
          { icon: '📥', label: i18n.t('manager:files.label_downloads', {}, lang), value: item.downloadCount || 0 },
        ];

    rows.push(
      { icon: '⏱', label: i18n.t('manager:files.label_delete_sec', {}, lang), value: delText },
      { icon: '🔒', label: i18n.t('manager:files.label_protect', {}, lang), value: protectText },
      {
        icon: '🔐',
        label: i18n.t('manager:files.label_password', {}, lang),
        value: item.password ? item.password : i18n.t('manager:settings.disabled_val', {}, lang),
        code: Boolean(item.password),
      },
      {
        icon: '🔢',
        label: i18n.t('manager:files.label_max_dl', {}, lang),
        value: item.maxDownloads > 0 ? item.maxDownloads : '∞',
      },
      {
        icon: '⏳',
        label: i18n.t('manager:files.label_expires', {}, lang),
        value: this._formatExpiry(item.expiresAt),
      },
      {
        icon: '📂',
        label: i18n.t('uploader:panel.label_folder', {}, lang),
        value: item.folder || i18n.t('manager:settings.disabled_val', {}, lang),
      },
      {
        icon: '🏷',
        label: i18n.t('uploader:panel.label_tags', {}, lang),
        value: Array.isArray(item.tags) && item.tags.length > 0
          ? item.tags.map((tg) => `#${tg}`).join(' ')
          : i18n.t('manager:settings.disabled_val', {}, lang),
      },
      {
        icon: '⭐️',
        label: i18n.t('uploader:panel.label_star_price', {}, lang),
        value: Number(item.starPrice || 0) > 0
          ? `${item.starPrice} XTR`
          : i18n.t('uploader:panel.free_val', {}, lang),
      },
      { icon: '📡', label: i18n.t('manager:files.label_status', {}, lang), value: i18n.t(`core:status.${item.isActive ? 'enabled' : 'disabled'}`, {}, lang) },
      { icon: '🔗', label: i18n.t('manager:files.label_link', {}, lang), value: link, code: true },
    );

    const pfx = isPack ? 'adm:pack' : 'adm:file';
    const kb = inlineKeyboard()
      .button(
        i18n.t(isPack ? 'manager:files.btn_preview_pack' : 'manager:files.btn_preview', {}, lang),
        `${pfx}:view:${item.id}`,
        { style: 'success' },
      )
      .row()
      .copy(i18n.t('uploader:btn_copy_link', {}, lang), link, { style: 'primary' })
      .row();

    if (!isPack) {
      kb.button(i18n.t('manager:files.btn_edit_delete', {}, lang), `${pfx}:ed:del:${item.id}`)
        .button(i18n.t('manager:files.btn_edit_caption', {}, lang), `${pfx}:ed:cap:${item.id}`)
        .row();
    } else {
      kb.button(i18n.t('manager:files.btn_edit_delete', {}, lang), `${pfx}:ed:del:${item.id}`).row();
    }

    kb.button(i18n.t('manager:files.btn_toggle_protect', {}, lang), `${pfx}:prot:${item.id}`)
      .button(i18n.t('manager:files.btn_edit_password', {}, lang), `${pfx}:ed:pwd:${item.id}`)
      .row()
      .button(i18n.t('manager:files.btn_edit_max_dl', {}, lang), `${pfx}:ed:maxdl:${item.id}`)
      .button(i18n.t('manager:files.btn_edit_expires', {}, lang), `${pfx}:ed:exp:${item.id}`)
      .row()
      .button(i18n.t('uploader:panel.btn_edit_folder', {}, lang), `${pfx}:ed:folder:${item.id}`)
      .button(i18n.t('uploader:panel.btn_edit_tags', {}, lang), `${pfx}:ed:tags:${item.id}`)
      .row()
      .button(i18n.t('uploader:panel.btn_edit_price', {}, lang), `${pfx}:ed:price:${item.id}`)
      .button(i18n.t('manager:files.btn_toggle_active', {}, lang), `${pfx}:tog:${item.id}`);

    if (hasBotPerm(access, 'delete_files')) {
      kb.button(i18n.t('manager:files.btn_delete', {}, lang), `${pfx}:del:${item.id}`, { style: 'danger' });
    }
    kb.row()
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .button(i18n.t('uploader:panel.btn_back_list', {}, lang), `adm:files:${isPack ? 'b' : 'f'}:0`)
      .row();

    const title = isPack
      ? i18n.t('uploader:panel.pack_detail_title', { id: item.id }, lang)
      : i18n.t('manager:files.detail_title', { id: item.id }, lang);

    await this._editOrSend(
      client,
      chatId,
      messageId,
      {
        ...richMessage().header(isPack ? '📦' : '📁', title).card(rows).build(),
        reply_markup: kb.buildMarkup(),
      },
      { botId: bot.botId },
    );
  }

  async _renderPaidStarsVipRequired({ bot, client, chatId, messageId, kind, itemId, currentPrice = 0, settings = {}, lang = 'fa' }) {
    const managerUsername = await getManagerBotUsername().catch(() => null);
    const vipPrice = Math.max(0, Number(settings?.vipStarPrice || 0));
    const vipDays = Math.max(1, Number(settings?.vipDurationDays || 30));
    const vipSalesOpen = Boolean(settings?.vipEnabled) && vipPrice > 0;

    const desc = vipSalesOpen
      ? i18n.t('uploader:panel.vip_required_desc', { price: vipPrice, days: vipDays }, lang)
      : i18n.t('uploader:panel.vip_required_desc_paused', {}, lang);

    const kb = inlineKeyboard();
    if (vipSalesOpen && managerUsername) {
      kb.url(
        i18n.t('uploader:panel.btn_buy_vip_manager', {}, lang),
        `https://t.me/${managerUsername}?start=buy_vip`,
        { style: 'primary' },
      ).row();
    }
    if (Number(currentPrice || 0) > 0) {
      kb.button(
        i18n.t('uploader:panel.btn_make_free', {}, lang),
        `adm:${kind}:free:${itemId}`,
        { style: 'success' },
      ).row();
    }
    kb.button(i18n.t('core:nav.back', {}, lang), `adm:${kind}:open:${itemId}`).row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      {
        ...richMessage()
          .header('👑', i18n.t('uploader:panel.vip_required_title', {}, lang))
          .quote(desc)
          .build(),
        reply_markup: kb.buildMarkup(),
      },
      { botId: bot.botId },
    );
  }

  // ---------------------------------------------------------------------------
  // 4. VISUAL SUB-ADMIN & PERMISSIONS MANAGER
  // ---------------------------------------------------------------------------
  async _renderAdminsList({ bot, client, chatId, page = 0, lang, messageId = null }) {
    const list = await db
      .select()
      .from(botAdmins)
      .where(eq(botAdmins.botId, bot.botId))
      .orderBy(desc(botAdmins.createdAt), desc(botAdmins.id))
      .all();

    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const offset = safePage * PAGE_SIZE;
    const slice = list.slice(offset, offset + PAGE_SIZE);

    const msgBuilder = richMessage()
      .header('👮', i18n.t('uploader:panel.admins_title', {}, lang))
      .text(i18n.t('uploader:panel.admins_desc', {}, lang));

    if (list.length === 0) {
      msgBuilder.quote(i18n.t('manager:bot_admins.empty', {}, lang));
    }

    const kb = inlineKeyboard();
    slice.forEach((a, idx) => {
      const badge = a.canUpload !== false ? '🟢' : '⚪️';
      const perms = normalizeBotAdminPermissions(a.permissions);
      const label = `${offset + idx + 1}. ${badge} ${a.label || a.userId} (${perms.length}/${BOT_ADMIN_PERMISSIONS.length}🔑)`;
      kb.button(label, `adm:admins:open:${a.id}`).row();
    });

    if (totalPages > 1) {
      if (safePage > 0) kb.button(i18n.t('core:nav.prev', {}, lang), `adm:admins:${safePage - 1}`);
      kb.button(`📄 ${safePage + 1}/${totalPages}`, 'adm:noop');
      if (safePage < totalPages - 1) kb.button(i18n.t('core:nav.next', {}, lang), `adm:admins:${safePage + 1}`);
      kb.row();
    }

    kb.button(i18n.t('manager:bot_admins.btn_add', {}, lang), 'adm:admins:add', { style: 'primary' })
      .row()
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await this._editOrSend(client, chatId, messageId, {
      ...msgBuilder.build(),
      reply_markup: kb.buildMarkup(),
    });
  }

  async _renderAdminDetail({ bot, client, chatId, rowId, lang, messageId = null }) {
    const row = await db
      .select()
      .from(botAdmins)
      .where(and(eq(botAdmins.id, Number(rowId)), eq(botAdmins.botId, bot.botId)))
      .get();

    if (!row) {
      await this._renderAdminsList({ bot, client, chatId, page: 0, lang, messageId });
      return;
    }

    const perms = new Set(normalizeBotAdminPermissions(row.permissions));
    const isActive = row.canUpload !== false;
    const uploadedCount = await db.$count(
      botFiles,
      and(eq(botFiles.botId, bot.botId), eq(botFiles.uploaderUserId, Number(row.userId))),
    );

    const msg = richMessage()
      .header('👮', row.label || String(row.userId))
      .card([
        { icon: '🆔', label: 'ID', value: row.userId, code: true },
        { icon: '📡', label: i18n.t('manager:files.label_status', {}, lang), value: i18n.t(`core:status.${isActive ? 'enabled' : 'disabled'}`, {}, lang) },
        { icon: '📁', label: i18n.t('manager:bots.label_files', {}, lang), value: uploadedCount },
      ])
      .text(i18n.t('uploader:panel.admins_perm_hint', {}, lang))
      .build();

    const kb = inlineKeyboard()
      .button(
        isActive ? i18n.t('uploader:panel.btn_admin_disable', {}, lang) : i18n.t('uploader:panel.btn_admin_enable', {}, lang),
        `adm:admins:active:${row.id}`,
        { style: isActive ? undefined : 'success' },
      )
      .row();

    for (const perm of BOT_ADMIN_PERMISSIONS) {
      const checked = perms.has(perm) ? '✅' : '⬜️';
      const icon = BOT_ADMIN_PERM_ICONS[perm] || '';
      const label = `${checked} ${icon} ${i18n.t(`uploader:perms.${perm}`, {}, lang)}`;
      kb.button(label, `adm:admins:perm:${row.id}:${perm}`).row();
    }

    kb.button(i18n.t('uploader:panel.preset_uploader', {}, lang), `adm:admins:preset:${row.id}:uploader`)
      .button(i18n.t('uploader:panel.preset_full', {}, lang), `adm:admins:preset:${row.id}:full`, { style: 'primary' })
      .row()
      .button(i18n.t('manager:bot_admins.btn_remove', {}, lang), `adm:admins:del:${row.id}`, { style: 'danger' })
      .row()
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .button(i18n.t('core:nav.back', {}, lang), 'adm:admins:0')
      .row();

    await this._editOrSend(client, chatId, messageId, {
      ...msg,
      reply_markup: kb.buildMarkup(),
    });
  }
  async _startAddAdmin({ bot, client, chatId, lang }) {
    await this._setPending(bot.botId, chatId, 'adm:add_admin');
    const requestId = Math.floor(Date.now() % 2147483000) + 100;
    const rk = replyKeyboard({ resize: true, oneTime: true })
      .requestUsers(i18n.t('manager:bot_admins.btn_pick_user', {}, lang), {
        requestId,
        maxQuantity: 1,
        userIsBot: false,
        requestName: true,
        requestUsername: true,
        style: 'primary',
      })
      .row()
      .text(i18n.t('core:nav.cancel', {}, lang), { style: 'danger' })
      .buildMarkup();

    await client.sendMessage({
      chat_id: chatId,
      ...richMessage()
        .header('👮', i18n.t('manager:bot_admins.btn_add', {}, lang))
        .quote(i18n.t('manager:bot_admins.ask_user_id', {}, lang))
        .build(),
      reply_markup: rk,
    });
  }

  async _resolveTargetUser(message, bot) {
    const shared = message.users_shared?.users?.[0];
    if (shared?.user_id) {
      const name =
        [shared.first_name, shared.last_name].filter(Boolean).join(' ') ||
        (shared.username ? `@${shared.username}` : `User ${shared.user_id}`);
      return { userId: Number(shared.user_id), label: name.slice(0, 64) };
    }

    const fwdUser = message.forward_origin?.sender_user || message.forward_from;
    if (fwdUser?.id) {
      const name =
        [fwdUser.first_name, fwdUser.last_name].filter(Boolean).join(' ') ||
        (fwdUser.username ? `@${fwdUser.username}` : `User ${fwdUser.id}`);
      return { userId: Number(fwdUser.id), label: name.slice(0, 64) };
    }

    const text = (message.text || '').trim();
    if (!text) return null;
    if (/^\d+$/.test(text)) {
      const uid = Number(text);
      if (uid > 0) return { userId: uid, label: `Admin ${uid}` };
    }

    if (text.startsWith('@') && text.length > 2) {
      const uname = text.slice(1).toLowerCase();
      const matchBotChat = await db
        .select()
        .from(botChats)
        .where(and(eq(botChats.botId, bot.botId), sql`LOWER(COALESCE(${botChats.username}, '')) = ${uname}`))
        .limit(1)
        .get();
      if (matchBotChat) {
        return { userId: Number(matchBotChat.chatId), label: matchBotChat.name || `@${matchBotChat.username}` };
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 5. QUICK BOT STATS
  // ---------------------------------------------------------------------------
  async _renderStats({ bot, client, chatId, lang, messageId = null }) {
    const stats = await getManagedBotStats(bot.botId);
    const packsCount = await db.$count(botBatches, eq(botBatches.botId, bot.botId));
    const activeVaults = await db.$count(
      botVaultChannels,
      and(eq(botVaultChannels.botId, bot.botId), eq(botVaultChannels.isActive, true)),
    );
    const adminsCount = await db.$count(botAdmins, eq(botAdmins.botId, bot.botId));

    const msg = richMessage()
      .header('📊', i18n.t('uploader:panel.stats_title', { username: bot.username }, lang))
      .card([
        { icon: '📄', label: i18n.t('manager:bots.label_files', {}, lang), value: stats.filesCount },
        { icon: '📦', label: i18n.t('uploader:panel.tab_packs', {}, lang), value: packsCount },
        { icon: '📥', label: i18n.t('manager:bots.label_downloads', {}, lang), value: stats.downloadsCount },
        { icon: '👥', label: i18n.t('manager:bots.label_users', {}, lang), value: stats.usersCount },
        {
          icon: '🗄',
          label: i18n.t('manager:bots.label_vaults', {}, lang),
          value: activeVaults > 0 ? activeVaults : i18n.t('manager:bots.vault_pv_default', {}, lang),
        },
        { icon: '👮', label: i18n.t('uploader:panel.admins_title', {}, lang), value: adminsCount },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(i18n.t('core:nav.refresh', {}, lang), 'adm:stats', { style: 'primary' })
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await this._editOrSend(client, chatId, messageId, {
      ...msg,
      reply_markup: kb.buildMarkup(),
    });
  }

  // ---------------------------------------------------------------------------
  // 5b. IN-BOT FORCE-JOIN MANAGEMENT
  // ---------------------------------------------------------------------------
  _fjScopeLabel(applyOn, lang) {
    if (applyOn === 'relay') return i18n.t('manager:force_join.btn_apply_relay', {}, lang);
    if (applyOn === 'both') return i18n.t('manager:force_join.btn_apply_both', {}, lang);
    return i18n.t('manager:force_join.btn_apply_uploader', {}, lang);
  }

  async _loadForceJoinChannels(botId) {
    return db
      .select()
      .from(botForceJoinChannels)
      .where(eq(botForceJoinChannels.botId, botId))
      .orderBy(asc(botForceJoinChannels.sortOrder), asc(botForceJoinChannels.id))
      .all();
  }

  async _reorderForceJoinChannel(botId, channelId, direction) {
    const rows = await this._loadForceJoinChannels(botId);
    const { moved, updates } = computeReorderUpdates(rows, channelId, direction);
    if (moved && updates.length > 0) {
      for (const u of updates) {
        await db
          .update(botForceJoinChannels)
          .set({ sortOrder: u.sortOrder })
          .where(and(eq(botForceJoinChannels.id, u.id), eq(botForceJoinChannels.botId, botId)))
          .run();
      }
    }
    return moved;
  }

  async _renderForceJoinList({ bot, client, chatId, lang, messageId = null }) {
    const channels = await this._loadForceJoinChannels(bot.botId);

    const msgBuilder = richMessage()
      .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
      .text(i18n.t('manager:force_join.desc', {}, lang));

    const kb = inlineKeyboard();
    if (channels.length === 0) {
      msgBuilder.quote(i18n.t('manager:force_join.empty', {}, lang));
    } else {
      msgBuilder.quote(i18n.t('manager:force_join.list_hint', {}, lang));
      for (let idx = 0; idx < channels.length; idx++) {
        const ch = channels[idx];
        const badge = ch.isActive ? '🟢' : '⚪️';
        const scopeTag = ch.applyOn === 'both' ? '🔁' : ch.applyOn === 'relay' ? '🔀' : '📦';
        const quotaInfo = ch.mode === 'quota' ? ` (${ch.currentJoins}/${ch.targetJoins})` : '';
        kb.button(`${idx + 1}. ${badge}${scopeTag} ${ch.title}${quotaInfo}`, `adm:fj:view:${ch.id}`);
        if (channels.length > 1) {
          if (idx > 0) kb.button('⬆️', `adm:fj:move:up:${ch.id}`);
          if (idx < channels.length - 1) kb.button('⬇️', `adm:fj:move:down:${ch.id}`);
        }
        kb.row();
      }
    }

    kb.button(i18n.t('manager:force_join.btn_add', {}, lang), 'adm:fj:add', { style: 'primary' })
      .row()
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msgBuilder.build(), reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderForceJoinDetail({ bot, client, chatId, channelId, lang, messageId = null }) {
    const channels = await this._loadForceJoinChannels(bot.botId);
    const idx = channels.findIndex((c) => c.id === Number(channelId));
    if (idx === -1) {
      await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
      return;
    }

    const ch = channels[idx];
    const modeVal =
      ch.mode === 'quota'
        ? i18n.t('manager:force_join.mode_quota_val', { current: ch.currentJoins || 0, target: ch.targetJoins || 0 }, lang)
        : i18n.t('manager:force_join.mode_permanent_val', {}, lang);

    const msg = richMessage()
      .header('📢', ch.title || String(ch.chatId))
      .card([
        {
          icon: ch.isActive ? '🟢' : '⚪️',
          label: i18n.t('manager:force_join.label_status', {}, lang),
          value: i18n.t(`core:status.${ch.isActive ? 'enabled' : 'disabled'}`, {}, lang),
        },
        { icon: '🆔', label: i18n.t('manager:force_join.label_chat_id', {}, lang), value: String(ch.chatId) },
        { icon: '🔗', label: i18n.t('manager:force_join.label_link', {}, lang), value: ch.inviteLink || '-' },
        { icon: '📍', label: i18n.t('manager:force_join.label_apply_on', {}, lang), value: this._fjScopeLabel(ch.applyOn, lang) },
        { icon: '🎯', label: i18n.t('manager:force_join.label_mode', {}, lang), value: modeVal },
        { icon: '🔢', label: i18n.t('manager:force_join.label_order', {}, lang), value: `#${idx + 1} / ${channels.length}` },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(
        ch.isActive
          ? i18n.t('manager:force_join.btn_deactivate', {}, lang)
          : i18n.t('manager:force_join.btn_activate', {}, lang),
        `adm:fj:toggle:${ch.id}`,
        { style: ch.isActive ? undefined : 'success' },
      )
      .row()
      .button(i18n.t('manager:force_join.btn_edit_title', {}, lang), `adm:fj:edit:title:${ch.id}`, { style: 'primary' })
      .button(i18n.t('manager:force_join.btn_edit_link', {}, lang), `adm:fj:edit:link:${ch.id}`, { style: 'primary' })
      .row()
      .button(i18n.t('manager:force_join.btn_edit_apply', {}, lang), `adm:fj:edit:apply:${ch.id}`)
      .button(i18n.t('manager:force_join.btn_edit_mode', {}, lang), `adm:fj:edit:mode:${ch.id}`)
      .row();

    if (channels.length > 1) {
      if (idx > 0) kb.button(i18n.t('manager:force_join.btn_move_up', {}, lang), `adm:fj:vup:${ch.id}`);
      if (idx < channels.length - 1) kb.button(i18n.t('manager:force_join.btn_move_down', {}, lang), `adm:fj:vdown:${ch.id}`);
      kb.row();
    }

    kb.button(i18n.t('manager:force_join.btn_remove', {}, lang), `adm:fj:del:${ch.id}`, { style: 'danger' })
      .row()
      .button(i18n.t('manager:force_join.btn_back_list', {}, lang), 'adm:fj:list')
      .row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderForceJoinEditPrompt({ bot, client, chatId, state, lang, messageId = null }) {
    const kb = inlineKeyboard();
    let msg;
    if (state.step === 'edit_title') {
      msg = richMessage()
        .header('✏️', i18n.t('manager:force_join.btn_edit_title', {}, lang))
        .quote(i18n.t('manager:force_join.ask_title', {}, lang))
        .build();
    } else if (state.step === 'edit_link') {
      msg = richMessage()
        .header('🔗', i18n.t('manager:force_join.btn_edit_link', {}, lang))
        .quote(i18n.t('manager:force_join.ask_link', {}, lang))
        .build();
    } else if (state.step === 'edit_apply_on') {
      msg = richMessage()
        .header('📍', i18n.t('manager:force_join.btn_edit_apply', {}, lang))
        .quote(i18n.t('manager:force_join.ask_apply_on', {}, lang))
        .build();
      kb.button(i18n.t('manager:force_join.btn_apply_uploader', {}, lang), 'adm:fj:setapply:uploader', { style: 'primary' })
        .row()
        .button(i18n.t('manager:force_join.btn_apply_relay', {}, lang), 'adm:fj:setapply:relay')
        .row()
        .button(i18n.t('manager:force_join.btn_apply_both', {}, lang), 'adm:fj:setapply:both', { style: 'success' })
        .row();
    } else if (state.step === 'edit_mode') {
      msg = richMessage()
        .header('🎯', i18n.t('manager:force_join.btn_edit_mode', {}, lang))
        .quote(i18n.t('manager:force_join.ask_mode', {}, lang))
        .build();
      kb.button(i18n.t('manager:force_join.btn_mode_permanent', {}, lang), 'adm:fj:setmode:permanent', { style: 'primary' })
        .button(i18n.t('manager:force_join.btn_mode_quota', {}, lang), 'adm:fj:setmode:quota')
        .row();
    } else {
      msg = richMessage()
        .header('🎯', i18n.t('manager:force_join.btn_edit_mode', {}, lang))
        .quote(i18n.t('manager:force_join.ask_quota', {}, lang))
        .build();
    }
    kb.button(i18n.t('core:nav.cancel', {}, lang), `adm:fj:cancel_edit:${state.channelId}`, { style: 'danger' }).row();
    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderForceJoinWizard({ bot, client, chatId, state, lang, messageId = null }) {
    const kb = inlineKeyboard();
    let msg;

    if (state.step === 'ask_chat') {
      msg = richMessage()
        .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_chat', { username: bot.username }, lang), { raw: true })
        .build();
      kb.url(
        i18n.t('uploader:panel.btn_add_bot_channel', { username: bot.username }, lang),
        `https://t.me/${bot.username}?startchannel=true&admin=invite_users+post_messages`,
        { style: 'primary' },
      ).row();
    } else if (state.step === 'ask_title') {
      msg = richMessage()
        .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_title', {}, lang))
        .build();
      if (state.suggestedTitle) {
        kb.button(
          i18n.t('uploader:panel.fj_use_suggested', { title: state.suggestedTitle }, lang),
          'adm:fj:title:auto',
          { style: 'primary' },
        ).row();
      }
    } else if (state.step === 'ask_link') {
      msg = richMessage()
        .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_link', {}, lang))
        .build();
      if (state.publicUsername) {
        kb.button(
          i18n.t('uploader:panel.fj_use_public_link', { username: state.publicUsername }, lang),
          'adm:fj:link:auto',
          { style: 'primary' },
        ).row();
      }
    } else if (state.step === 'ask_apply_on') {
      msg = richMessage()
        .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_apply_on', {}, lang))
        .build();
      kb.button(i18n.t('manager:force_join.btn_apply_uploader', {}, lang), 'adm:fj:apply:uploader', { style: 'primary' })
        .row()
        .button(i18n.t('manager:force_join.btn_apply_relay', {}, lang), 'adm:fj:apply:relay')
        .row()
        .button(i18n.t('manager:force_join.btn_apply_both', {}, lang), 'adm:fj:apply:both', { style: 'success' })
        .row();
    } else if (state.step === 'ask_mode') {
      msg = richMessage()
        .header('📢', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_mode', {}, lang))
        .build();
      kb.button(i18n.t('manager:force_join.btn_mode_permanent', {}, lang), 'adm:fj:mode:permanent', { style: 'primary' })
        .button(i18n.t('manager:force_join.btn_mode_quota', {}, lang), 'adm:fj:mode:quota')
        .row();
    } else {
      msg = richMessage()
        .header('🎯', i18n.t('manager:force_join.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:force_join.ask_quota', {}, lang))
        .build();
    }

    kb.button(i18n.t('core:nav.cancel', {}, lang), 'adm:fj:cancel', { style: 'danger' }).row();
    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _saveForceJoinDraft({ bot, client, chatId, state, mode, targetJoins = 0, lang, messageId = null }) {
    const applyOn = ['uploader', 'relay', 'both'].includes(state.applyOn) ? state.applyOn : 'uploader';
    const existing = await db
      .select()
      .from(botForceJoinChannels)
      .where(and(eq(botForceJoinChannels.botId, bot.botId), eq(botForceJoinChannels.chatId, Number(state.chatId))))
      .get();

    if (existing) {
      await db
        .update(botForceJoinChannels)
        .set({
          title: state.title || 'Channel',
          inviteLink: state.inviteLink || 'https://t.me/',
          mode,
          applyOn,
          targetJoins: Number(targetJoins || 0),
          isActive: true,
        })
        .where(eq(botForceJoinChannels.id, existing.id))
        .run();
    } else {
      const settings = await platformSettingsService.getAll();
      const maxFj = Number(settings.maxForceJoinPerBot || 5);
      const currentChannels = await this._loadForceJoinChannels(bot.botId);
      if (currentChannels.length >= maxFj) {
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('manager:force_join.limit_reached', { max: maxFj }, lang)).build(),
        });
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        return;
      }
      await db
        .insert(botForceJoinChannels)
        .values({
          botId: bot.botId,
          chatId: Number(state.chatId),
          title: state.title || 'Channel',
          inviteLink: state.inviteLink || 'https://t.me/',
          mode,
          applyOn,
          targetJoins: Number(targetJoins || 0),
          currentJoins: 0,
          isActive: true,
          sortOrder: nextSortOrder(currentChannels),
        })
        .run();
    }

    await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
    await this._setPending(bot.botId, chatId, null);
    await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
  }

  // ---------------------------------------------------------------------------
  // 5c. IN-BOT GLOBAL BOT SETTINGS (ALL FILES DEFAULTS)
  // ---------------------------------------------------------------------------
  async _updateBotSettings(bot, mutator) {
    const freshBot = await db.select().from(managedBots).where(eq(managedBots.botId, bot.botId)).get();
    const current =
      freshBot?.settings && typeof freshBot.settings === 'object' ? { ...freshBot.settings } : {};
    const platform = await platformSettingsService.getAll();
    const merged = mergeBotSettings(current, platform);
    mutator(current, merged, platform);
    await db
      .update(managedBots)
      .set({ settings: current, updatedAt: new Date() })
      .where(eq(managedBots.botId, bot.botId))
      .run();
    bot.settings = current;
    return mergeBotSettings(current, platform);
  }

  async _renderSettingsHome({ bot, client, chatId, lang, messageId = null }) {
    const freshBot = await db.select().from(managedBots).where(eq(managedBots.botId, bot.botId)).get();
    const platform = await platformSettingsService.getAll();
    const merged = mergeBotSettings(freshBot?.settings || bot.settings, platform);

    const delVal =
      merged.autoDeleteSeconds > 0
        ? i18n.t('manager:settings.seconds_val', { sec: merged.autoDeleteSeconds }, lang)
        : i18n.t('manager:settings.disabled_val', {}, lang);
    const langModeVal = i18n.t(`manager:settings.lang_mode_${merged.languageMode || 'both'}`, {}, lang);

    const msg = richMessage()
      .header('⚙️', i18n.t('uploader:panel.settings_title', { username: bot.username }, lang))
      .quote(i18n.t('uploader:panel.settings_desc', {}, lang), { raw: true })
      .card([
        { icon: '⏱', label: i18n.t('manager:settings.label_auto_delete', {}, lang), value: delVal },
        {
          icon: '🔒',
          label: i18n.t('manager:settings.label_protect_content', {}, lang),
          value: i18n.t(`core:status.${merged.protectContent ? 'enabled' : 'disabled'}`, {}, lang),
        },
        { icon: '🌐', label: i18n.t('manager:settings.label_lang_mode', {}, lang), value: langModeVal },
      ])
      .build();

    const kb = inlineKeyboard()
      .button(
        i18n.t(
          merged.autoDeleteSeconds > 0 ? 'manager:settings.btn_toggle_del_off' : 'manager:settings.btn_toggle_del_on',
          {},
          lang,
        ),
        'adm:settings:toggle_del',
        { style: merged.autoDeleteSeconds > 0 ? 'success' : undefined },
      )
      .button(i18n.t('manager:settings.btn_auto_delete', {}, lang), 'adm:settings:autodel', { style: 'primary' })
      .row()
      .button(
        i18n.t(
          merged.protectContent ? 'manager:settings.btn_protect_off' : 'manager:settings.btn_protect_on',
          {},
          lang,
        ),
        'adm:settings:toggle_protect',
        { style: merged.protectContent ? 'success' : undefined },
      )
      .row()
      .button(i18n.t('manager:settings.btn_lang_mode', {}, lang), 'adm:settings:lang')
      .button(i18n.t('uploader:panel.btn_messages', {}, lang), 'adm:settings:msgs')
      .row()
      .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
      .row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderAutoDeletePicker({ bot, client, chatId, lang, messageId = null }) {
    const freshBot = await db.select().from(managedBots).where(eq(managedBots.botId, bot.botId)).get();
    const platform = await platformSettingsService.getAll();
    const merged = mergeBotSettings(freshBot?.settings || bot.settings, platform);
    const cur = Number(merged.autoDeleteSeconds || 0);

    const msg = richMessage()
      .header('⏱', i18n.t('uploader:panel.autodel_title', {}, lang))
      .quote(i18n.t('uploader:panel.autodel_desc', {}, lang))
      .build();

    const presetBtn = (sec) => ({
      label: `${cur === sec ? '✅ ' : ''}${sec}s`,
      cb: `adm:settings:set_del:${sec}`,
      opts: cur === sec ? { style: 'success' } : {},
    });

    const kb = inlineKeyboard();
    for (const sec of [10, 15, 20]) {
      const b = presetBtn(sec);
      kb.button(b.label, b.cb, b.opts);
    }
    kb.row();
    for (const sec of [30, 45, 60]) {
      const b = presetBtn(sec);
      kb.button(b.label, b.cb, b.opts);
    }
    kb.row()
      .button(
        `${cur === 0 ? '✅ ' : ''}${i18n.t('manager:settings.disabled_val', {}, lang)}`,
        'adm:settings:set_del:0',
        cur === 0 ? { style: 'danger' } : {},
      )
      .button(i18n.t('core:nav.back', {}, lang), 'adm:settings')
      .row();

    await this._setPending(bot.botId, chatId, 'adm:set:autodel');
    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderLangModePicker({ bot, client, chatId, lang, messageId = null }) {
    const freshBot = await db.select().from(managedBots).where(eq(managedBots.botId, bot.botId)).get();
    const platform = await platformSettingsService.getAll();
    const merged = mergeBotSettings(freshBot?.settings || bot.settings, platform);
    const curMode = merged.languageMode || 'both';

    const msg = richMessage()
      .header('🌐', i18n.t('manager:settings.btn_lang_mode', {}, lang))
      .quote(i18n.t('manager:settings.ask_lang_mode', {}, lang))
      .build();

    const kb = inlineKeyboard();
    for (const m of ['both', 'fa', 'en']) {
      const active = curMode === m;
      kb.button(
        `${active ? '✅ ' : ''}${i18n.t(`manager:settings.lang_mode_${m}`, {}, lang)}`,
        `adm:settings:set_lang:${m}`,
        active ? { style: 'success' } : {},
      ).row();
    }
    kb.button(i18n.t('core:nav.back', {}, lang), 'adm:settings').row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  async _renderMessagesMenu({ bot, client, chatId, lang, messageId = null }) {
    const msg = richMessage()
      .header('✏️', i18n.t('uploader:panel.messages_title', { username: bot.username }, lang))
      .quote(i18n.t('uploader:panel.messages_desc', {}, lang), { raw: true })
      .build();

    const kb = inlineKeyboard()
      .button(i18n.t('manager:settings.btn_welcome', {}, lang), 'adm:settings:tpl:welcome')
      .button(i18n.t('manager:settings.btn_default_msg', {}, lang), 'adm:settings:tpl:default_user')
      .row()
      .button(i18n.t('manager:settings.btn_delete_notice', {}, lang), 'adm:settings:tpl:delete_notice')
      .button(i18n.t('manager:settings.btn_fj_msg', {}, lang), 'adm:settings:tpl:force_join_prompt')
      .row()
      .button(i18n.t('manager:settings.btn_upload_ok', {}, lang), 'adm:settings:tpl:upload_success')
      .row()
      .button(i18n.t('core:nav.back', {}, lang), 'adm:settings')
      .row();

    await this._editOrSend(
      client,
      chatId,
      messageId,
      { ...msg, reply_markup: kb.buildMarkup() },
      { botId: bot.botId },
    );
  }

  // ---------------------------------------------------------------------------
  // 6. CALLBACK DISPATCHER (`adm:*`)
  // ---------------------------------------------------------------------------
  async handleCallback({ bot, client, callbackQuery, access, lang }) {
    const data = callbackQuery.data || '';
    const chatId = callbackQuery.message?.chat?.id;
    const messageId = callbackQuery.message?.message_id || null;
    if (!chatId || !data.startsWith('adm:')) return false;

    if (!access?.isActive) {
      await client.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('core:errors.unauthorized', {}, lang),
        show_alert: true,
      });
      return true;
    }

    if (data === 'adm:noop') {
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    if (data === 'adm:home') {
      await this._setPending(bot.botId, chatId, null);
      await this.renderHome({ bot, client, chatId, access, lang, messageId });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    if (data === 'adm:quick') {
      if (!hasBotPerm(access, 'upload')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      await this._setPending(bot.botId, chatId, null);
      await this._editOrSend(client, chatId, messageId, {
        ...richMessage()
          .header('⚡', i18n.t('uploader:panel.btn_quick', {}, lang))
          .quote(i18n.t('uploader:panel.quick_desc', {}, lang))
          .build(),
        reply_markup: inlineKeyboard()
          .button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home')
          .row()
          .buildMarkup(),
      });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    // --- Wizard callbacks ---
    if (data.startsWith('adm:wiz:')) {
      if (!hasBotPerm(access, 'upload')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const parts = data.split(':');
      const action = parts[2];

      if (action === 'start') {
        await this._startWizard({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'cancel') {
        await this._cancelWizard({ bot, client, chatId, access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      const state = await kv.get(wizardKey(bot.botId, chatId)).catch(() => null);
      if (!state) {
        await this.renderHome({ bot, client, chatId, access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'cap') {
        if (parts[3] === 'clear') state.caption = '';
        state.step = 'password';
      } else if (action === 'pwd') {
        state.password = null;
        state.step = 'max_dl';
      } else if (action === 'maxdl') {
        const val = Number(parts[3] || 0);
        state.maxDownloads = val > 0 ? val : null;
        state.step = 'expires';
      } else if (action === 'exp') {
        const hours = Number(parts[3] || 0);
        state.expiresHours = hours > 0 ? hours : null;
        state.expiresAt = hours > 0 ? Math.floor(Date.now() / 1000) + Math.floor(hours * 3600) : null;
        state.step = 'auto_del';
      } else if (action === 'del') {
        const sec = Number(parts[3]);
        state.deleteAfterSeconds = sec === -1 ? null : Math.max(0, sec);
        state.step = 'protect';
      } else if (action === 'prot') {
        state.protectContent = parts[3] === 'on' ? true : parts[3] === 'off' ? false : null;
        state.step = 'confirm';
      } else if (action === 'publish') {
        await this._publishWizard({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      await kv.set(wizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
      await this._renderWizardStep({ bot, client, chatId, state, lang, messageId });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    // --- Files & Packs list ---
    if (data.startsWith('adm:files:')) {
      if (!hasBotPerm(access, 'files')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const [, , tab, pageStr] = data.split(':');
      await this._renderFilesList({ bot, client, chatId, tab: tab === 'b' ? 'b' : 'f', page: Number(pageStr || 0), lang, messageId });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    // --- Search by link ---
    if (data === 'adm:search') {
      if (!hasBotPerm(access, 'files')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      await this._setPending(bot.botId, chatId, 'adm:search');
      await this._editOrSend(client, chatId, messageId, {
        ...richMessage()
          .header('🔍', i18n.t('uploader:panel.btn_search', {}, lang))
          .quote(i18n.t('uploader:panel.search_ask', {}, lang))
          .build(),
        reply_markup: inlineKeyboard()
          .button(i18n.t('core:nav.cancel', {}, lang), 'adm:home', { style: 'danger' })
          .row()
          .buildMarkup(),
      });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    // --- Single File / Pack actions ---
    if (data.startsWith('adm:file:') || data.startsWith('adm:pack:')) {
      if (!hasBotPerm(access, 'files')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const parts = data.split(':');
      const kind = parts[1]; // 'file' | 'pack'
      const action = parts[2];
      const isPack = kind === 'pack';
      const table = isPack ? botBatches : botFiles;

      if (action === 'open') {
        await this._setPending(bot.botId, chatId, null);
        await this._renderItemDetail({ bot, client, chatId, kind, itemId: Number(parts[3]), access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'view') {
        const rl = await rateLimiter.check(`preview:${bot.botId}`, callbackQuery.from.id, 10);
        if (!rl.allowed) {
          await client.answerCallbackQuery({
            callback_query_id: callbackQuery.id,
            text: i18n.t('core:errors.rate_limited', {}, lang),
            show_alert: true,
          });
          return true;
        }
        const itemId = Number(parts[3]);
        const res = isPack
          ? await fileDeliveryService.deliverBatchPreview({ bot, client, chatId, batchId: itemId })
          : await fileDeliveryService.deliverPreview({ bot, client, chatId, fileId: itemId });
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: res.delivered ? '✅' : i18n.t('manager:files.preview_unavailable', {}, lang),
          show_alert: !res.delivered,
        });
        return true;
      }

      if (action === 'tog') {
        const itemId = Number(parts[3]);
        const row = await db.select().from(table).where(and(eq(table.id, itemId), eq(table.botId, bot.botId))).get();
        if (row) {
          await db.update(table).set({ isActive: !row.isActive }).where(eq(table.id, row.id)).run();
        }
        await this._renderItemDetail({ bot, client, chatId, kind, itemId, access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'prot') {
        const itemId = Number(parts[3]);
        const row = await db.select().from(table).where(and(eq(table.id, itemId), eq(table.botId, bot.botId))).get();
        if (row) {
          const nextVal =
            row.protectContent === null || row.protectContent === undefined
              ? true
              : row.protectContent === true
                ? false
                : null;
          await db.update(table).set({ protectContent: nextVal }).where(eq(table.id, row.id)).run();
        }
        await this._renderItemDetail({ bot, client, chatId, kind, itemId, access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'free') {
        const itemId = Number(parts[3]);
        await db.update(table).set({ starPrice: 0 }).where(and(eq(table.id, itemId), eq(table.botId, bot.botId))).run();
        await this._renderItemDetail({ bot, client, chatId, kind, itemId, access, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'ed') {
        const field = parts[3];
        const itemId = Number(parts[4]);
        if (field === 'price') {
          const settings = await platformSettingsService.getAll();
          const eligibility = await isPaidStarsFilesAllowed(bot.ownerUserId, settings);
          if (!eligibility.allowed) {
            const existingItem = await db
              .select({ starPrice: table.starPrice })
              .from(table)
              .where(and(eq(table.id, itemId), eq(table.botId, bot.botId)))
              .get();
            await this._renderPaidStarsVipRequired({
              bot,
              client,
              chatId,
              messageId,
              kind,
              itemId,
              currentPrice: Number(existingItem?.starPrice || 0),
              settings,
              lang,
            });
            await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
            return true;
          }
        }
        const promptMap = {
          del: 'manager:files.ask_delete_sec',
          cap: 'manager:files.ask_caption',
          pwd: 'manager:files.ask_password',
          maxdl: 'manager:files.ask_max_dl',
          exp: 'manager:files.ask_expires',
          folder: 'uploader:panel.ask_folder',
          tags: 'uploader:panel.ask_tags',
          price: 'uploader:panel.ask_star_price',
        };
        await this._setPending(bot.botId, chatId, `adm:edit:${isPack ? 'b' : 'f'}:${field}:${itemId}`);
        await this._editOrSend(client, chatId, messageId, {
          ...richMessage()
            .header('✏️', i18n.t('uploader:panel.edit_title', {}, lang))
            .quote(i18n.t(promptMap[field] || 'manager:files.ask_caption', {}, lang))
            .build(),
          reply_markup: inlineKeyboard()
            .button(i18n.t('core:nav.cancel', {}, lang), `adm:${kind}:open:${itemId}`, { style: 'danger' })
            .row()
            .buildMarkup(),
        });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'del') {
        if (!hasBotPerm(access, 'delete_files')) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
          return true;
        }
        const itemId = Number(parts[3]);
        await this._editOrSend(client, chatId, messageId, {
          ...richMessage()
            .header('🗑', i18n.t('manager:files.btn_delete', {}, lang))
            .quote(i18n.t('uploader:panel.confirm_delete_item', {}, lang))
            .build(),
          reply_markup: inlineKeyboard()
            .button(i18n.t('uploader:panel.btn_confirm_delete', {}, lang), `adm:${kind}:delok:${itemId}`, { style: 'danger' })
            .button(i18n.t('core:nav.cancel', {}, lang), `adm:${kind}:open:${itemId}`)
            .row()
            .buildMarkup(),
        });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'delok') {
        if (!hasBotPerm(access, 'delete_files')) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
          return true;
        }
        const itemId = Number(parts[3]);
        if (isPack) {
          await deleteBatchCascade(bot.botId, itemId);
        } else {
          await deleteFileCascade(bot.botId, itemId);
        }
        await client.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:files.deleted_ok', {}, lang),
        });
        await this._renderFilesList({ bot, client, chatId, tab: isPack ? 'b' : 'f', page: 0, lang, messageId });
        return true;
      }
    }

    // --- Sub-Admins management ---
    if (data.startsWith('adm:admins:')) {
      if (!hasBotPerm(access, 'admins')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const parts = data.split(':');
      const action = parts[2];

      if (action === 'add') {
        await this._startAddAdmin({ bot, client, chatId, lang });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'open') {
        await this._renderAdminDetail({ bot, client, chatId, rowId: Number(parts[3]), lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'active') {
        const rowId = Number(parts[3]);
        const row = await db.select().from(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).get();
        if (row) {
          if (!this._canManageSubAdmin(access, callbackQuery.from?.id, row)) {
            await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
            return true;
          }
          await db.update(botAdmins).set({ canUpload: !(row.canUpload !== false) }).where(eq(botAdmins.id, row.id)).run();
        }
        await this._renderAdminDetail({ bot, client, chatId, rowId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'perm') {
        const rowId = Number(parts[3]);
        const perm = parts[4];
        const row = await db.select().from(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).get();
        if (row && BOT_ADMIN_PERMISSIONS.includes(perm)) {
          if (!this._canManageSubAdmin(access, callbackQuery.from?.id, row) || (!access.isOwner && !hasBotPerm(access, perm))) {
            await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
            return true;
          }
          const cur = new Set(normalizeBotAdminPermissions(row.permissions));
          if (cur.has(perm)) cur.delete(perm);
          else cur.add(perm);
          await db.update(botAdmins).set({ permissions: Array.from(cur) }).where(eq(botAdmins.id, row.id)).run();
        }
        await this._renderAdminDetail({ bot, client, chatId, rowId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'preset') {
        const rowId = Number(parts[3]);
        const preset = parts[4];
        const row = await db.select().from(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).get();
        if (!row) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
          return true;
        }
        if (!this._canManageSubAdmin(access, callbackQuery.from?.id, row)) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
          return true;
        }
        const desiredPerms = preset === 'full' ? [...BOT_ADMIN_PERMISSIONS] : [...DEFAULT_SUBADMIN_PERMISSIONS];
        const nextPerms = access.isOwner
          ? desiredPerms
          : desiredPerms.filter((p) => hasBotPerm(access, p));
        await db
          .update(botAdmins)
          .set({ canUpload: true, permissions: nextPerms })
          .where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId)))
          .run();
        await this._renderAdminDetail({ bot, client, chatId, rowId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'del') {
        const rowId = Number(parts[3]);
        const row = await db.select().from(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).get();
        if (!row) {
          await this._renderAdminsList({ bot, client, chatId, page: 0, lang, messageId });
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
          return true;
        }
        if (!this._canManageSubAdmin(access, callbackQuery.from?.id, row)) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
          return true;
        }
        const msg = richMessage()
          .header('🗑', row.label || String(row.userId))
          .quote(i18n.t('manager:bot_admins.confirm_remove', { name: row.label || String(row.userId) }, lang))
          .build();
        const kb = inlineKeyboard()
          .button(i18n.t('manager:bot_admins.btn_confirm_remove', {}, lang), `adm:admins:delok:${rowId}`, { style: 'danger' })
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), `adm:admins:open:${rowId}`)
          .row();
        await this._editOrSend(client, chatId, messageId, { ...msg, reply_markup: kb.buildMarkup() }, { botId: bot.botId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'delok') {
        const rowId = Number(parts[3]);
        const row = await db.select().from(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).get();
        if (row && !this._canManageSubAdmin(access, callbackQuery.from?.id, row)) {
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
          return true;
        }
        await db.delete(botAdmins).where(and(eq(botAdmins.id, rowId), eq(botAdmins.botId, bot.botId))).run();
        await this._renderAdminsList({ bot, client, chatId, page: 0, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      const page = Number(action || 0);
      await this._renderAdminsList({ bot, client, chatId, page, lang, messageId });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    // --- In-Bot Force-Join Management ---
    if (data.startsWith('adm:fj:')) {
      if (!hasBotPerm(access, 'force_join')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const parts = data.split(':');
      const action = parts[2];

      if (action === 'list') {
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'cancel') {
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'cancel_edit') {
        const channelId = Number(parts[3]);
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await this._renderForceJoinDetail({ bot, client, chatId, channelId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'view') {
        const id = Number(parts[3]);
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await this._renderForceJoinDetail({ bot, client, chatId, channelId: id, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'move') {
        const direction = parts[3];
        const id = Number(parts[4]);
        if (id && (direction === 'up' || direction === 'down')) {
          await this._reorderForceJoinChannel(bot.botId, id, direction);
        }
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'vup' || action === 'vdown') {
        const direction = action === 'vup' ? 'up' : 'down';
        const id = Number(parts[3]);
        if (id) {
          await this._reorderForceJoinChannel(bot.botId, id, direction);
        }
        await this._renderForceJoinDetail({ bot, client, chatId, channelId: id, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'edit') {
        const field = parts[3];
        const id = Number(parts[4]);
        const stepMap = {
          title: 'edit_title',
          link: 'edit_link',
          apply: 'edit_apply_on',
          mode: 'edit_mode',
        };
        const step = stepMap[field];
        if (!step || !id) {
          await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
          return true;
        }
        const state = { mode: 'edit', channelId: id, step };
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._setPending(bot.botId, chatId, 'adm:fj');
        await this._renderForceJoinEditPrompt({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'add') {
        const settings = await platformSettingsService.getAll();
        const maxFj = Number(settings.maxForceJoinPerBot || 5);
        const currentCount = await db.$count(botForceJoinChannels, eq(botForceJoinChannels.botId, bot.botId));
        if (currentCount >= maxFj) {
          await client.answerCallbackQuery({
            callback_query_id: callbackQuery.id,
            text: i18n.t('manager:force_join.limit_reached', { max: maxFj }, lang),
            show_alert: true,
          });
          return true;
        }
        const state = { step: 'ask_chat' };
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._setPending(bot.botId, chatId, 'adm:fj');
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'toggle') {
        const id = Number(parts[3]);
        const row = await db
          .select()
          .from(botForceJoinChannels)
          .where(and(eq(botForceJoinChannels.id, id), eq(botForceJoinChannels.botId, bot.botId)))
          .get();
        if (row) {
          await db.update(botForceJoinChannels).set({ isActive: !row.isActive }).where(eq(botForceJoinChannels.id, id)).run();
        }
        await this._renderForceJoinDetail({ bot, client, chatId, channelId: id, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'del') {
        const id = Number(parts[3]);
        const row = await db
          .select()
          .from(botForceJoinChannels)
          .where(and(eq(botForceJoinChannels.id, id), eq(botForceJoinChannels.botId, bot.botId)))
          .get();
        if (!row) {
          await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
          await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
          return true;
        }
        const msg = richMessage()
          .header('🗑', row.title || String(row.chatId))
          .quote(i18n.t('manager:force_join.confirm_remove', { title: row.title || String(row.chatId) }, lang))
          .build();
        const kb = inlineKeyboard()
          .button(i18n.t('manager:force_join.btn_confirm_remove', {}, lang), `adm:fj:delok:${id}`, { style: 'danger' })
          .row()
          .button(i18n.t('core:nav.cancel', {}, lang), `adm:fj:view:${id}`)
          .row();
        await this._editOrSend(client, chatId, messageId, { ...msg, reply_markup: kb.buildMarkup() }, { botId: bot.botId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'delok') {
        const id = Number(parts[3]);
        await deleteForceJoinChannelCascade(bot.botId, id);
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      const state = await kv.get(fjWizardKey(bot.botId, chatId)).catch(() => null);
      if (!state) {
        await this._renderForceJoinList({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'setapply' && state.mode === 'edit' && state.channelId) {
        const applyOn = parts[3];
        if (['uploader', 'relay', 'both'].includes(applyOn)) {
          await db
            .update(botForceJoinChannels)
            .set({ applyOn })
            .where(and(eq(botForceJoinChannels.id, Number(state.channelId)), eq(botForceJoinChannels.botId, bot.botId)))
            .run();
        }
        await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
        await this._setPending(bot.botId, chatId, null);
        await this._renderForceJoinDetail({ bot, client, chatId, channelId: state.channelId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'setmode' && state.mode === 'edit' && state.channelId) {
        if (parts[3] === 'permanent') {
          await db
            .update(botForceJoinChannels)
            .set({ mode: 'permanent', targetJoins: 0 })
            .where(and(eq(botForceJoinChannels.id, Number(state.channelId)), eq(botForceJoinChannels.botId, bot.botId)))
            .run();
          await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
          await this._setPending(bot.botId, chatId, null);
          await this._renderForceJoinDetail({ bot, client, chatId, channelId: state.channelId, lang, messageId });
        } else {
          state.step = 'edit_quota';
          await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
          await this._renderForceJoinEditPrompt({ bot, client, chatId, state, lang, messageId });
        }
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }

      if (action === 'title' && parts[3] === 'auto' && state.suggestedTitle) {
        state.title = String(state.suggestedTitle).slice(0, 64);
        state.step = 'ask_link';
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'link' && parts[3] === 'auto' && state.publicUsername) {
        state.inviteLink = `https://t.me/${state.publicUsername}`;
        state.step = 'ask_apply_on';
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'apply') {
        state.applyOn = parts[3] || 'uploader';
        state.step = 'ask_mode';
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'mode') {
        if (parts[3] === 'permanent') {
          await this._saveForceJoinDraft({ bot, client, chatId, state, mode: 'permanent', targetJoins: 0, lang, messageId });
        } else {
          state.step = 'ask_quota';
          await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
          await this._renderForceJoinWizard({ bot, client, chatId, state, lang, messageId });
        }
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
    }

    // --- In-Bot Global Bot Settings ---
    if (data === 'adm:settings' || data.startsWith('adm:settings:')) {
      if (!hasBotPerm(access, 'settings')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      const parts = data.split(':');
      const action = parts[2] || '';

      if (!action) {
        await this._setPending(bot.botId, chatId, null);
        await this._renderSettingsHome({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'toggle_del') {
        await this._updateBotSettings(bot, (cur, merged, platform) => {
          if (merged.autoDeleteSeconds > 0) {
            cur.lastAutoDeleteSeconds = merged.autoDeleteSeconds;
            cur.autoDeleteSeconds = 0;
          } else {
            cur.autoDeleteSeconds = Math.max(10, Number(cur.lastAutoDeleteSeconds || platform.defaultAutoDeleteSeconds || 30));
          }
        });
        await this._renderSettingsHome({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('manager:settings.saved_ok', {}, lang) });
        return true;
      }
      if (action === 'toggle_protect') {
        await this._updateBotSettings(bot, (cur, merged) => {
          cur.protectContent = !merged.protectContent;
        });
        await this._renderSettingsHome({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('manager:settings.saved_ok', {}, lang) });
        return true;
      }
      if (action === 'autodel') {
        await this._renderAutoDeletePicker({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'set_del') {
        const sec = Math.max(0, Math.min(86400 * 7, Math.floor(Number(parts[3] || 0))));
        await this._updateBotSettings(bot, (cur) => {
          if (sec > 0) cur.lastAutoDeleteSeconds = sec;
          cur.autoDeleteSeconds = sec;
        });
        await this._setPending(bot.botId, chatId, null);
        await this._renderSettingsHome({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('manager:settings.saved_ok', {}, lang) });
        return true;
      }
      if (action === 'lang') {
        await this._renderLangModePicker({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'set_lang') {
        const mode = parts[3];
        if (['both', 'fa', 'en'].includes(mode)) {
          await this._updateBotSettings(bot, (cur) => {
            cur.languageMode = mode;
            if (mode === 'fa' || mode === 'en') cur.language = mode;
          });
        }
        const nextLang = mode === 'fa' || mode === 'en' ? mode : lang;
        await this._renderSettingsHome({ bot, client, chatId, lang: nextLang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('manager:settings.saved_ok', {}, nextLang) });
        return true;
      }
      if (action === 'msgs') {
        await this._setPending(bot.botId, chatId, null);
        await this._renderMessagesMenu({ bot, client, chatId, lang, messageId });
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
      if (action === 'tpl') {
        const field = parts[3];
        if (TEMPLATE_VARS[field]) {
          await this._setPending(bot.botId, chatId, `adm:set:tpl:${field}`);
          const msg = richMessage()
            .header('✏️', i18n.t('uploader:panel.messages_title', { username: bot.username }, lang))
            .quote(i18n.t('manager:settings.ask_template', { field, vars: TEMPLATE_VARS[field] }, lang))
            .build();
          const kb = inlineKeyboard()
            .button(i18n.t('core:nav.cancel', {}, lang), 'adm:settings:msgs', { style: 'danger' })
            .row();
          await this._editOrSend(client, chatId, messageId, { ...msg, reply_markup: kb.buildMarkup() }, { botId: bot.botId });
        }
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
        return true;
      }
    }

    // --- Quick Bot Stats ---
    if (data === 'adm:stats') {
      if (!hasBotPerm(access, 'stats')) {
        await client.answerCallbackQuery({ callback_query_id: callbackQuery.id, text: i18n.t('core:errors.unauthorized', {}, lang), show_alert: true });
        return true;
      }
      await this._renderStats({ bot, client, chatId, lang, messageId });
      await client.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    return false;
  }

  // ---------------------------------------------------------------------------
  // 7. PENDING ADMIN MESSAGE INPUT HANDLER (`pendingPayload.startsWith('adm:')`)
  // ---------------------------------------------------------------------------
  async handlePendingMessage({ bot, platformSettings, client, message, userRow, access, lang }) {
    const pending = userRow?.pendingPayload || '';
    if (!pending.startsWith('adm:')) return false;
    const chatId = message.chat.id;
    const text = (message.text || '').trim();

    if (!access?.isActive) {
      await this._setPending(bot.botId, chatId, null);
      return false;
    }

    // Re-verify granular permission for the pending admin action
    const requiredPerm =
      pending === 'adm:add_admin'
        ? 'admins'
        : pending === 'adm:search' || pending.startsWith('adm:edit:')
          ? 'files'
          : pending === 'adm:wiz'
            ? 'upload'
            : pending === 'adm:fj'
              ? 'force_join'
              : pending.startsWith('adm:set:')
                ? 'settings'
                : null;
    if (requiredPerm && !hasBotPerm(access, requiredPerm)) {
      await this._setPending(bot.botId, chatId, null);
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('core:errors.unauthorized', {}, lang)).build(),
      });
      return true;
    }

    // Global `/cancel` escape hatch for all pending admin input flows
    if (text === '/cancel') {
      await this._setPending(bot.botId, chatId, null);
      await kv.delete(`wiz:${bot.botId}:${chatId}`).catch(() => {});
      await kv.delete(`fj_wiz:${bot.botId}:${chatId}`).catch(() => {});
      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().text(i18n.t('core:nav.cancel', {}, lang)).build(),
        ...(pending === 'adm:add_admin' ? { reply_markup: removeKeyboard() } : {}),
      });
      const botSettings = mergeBotSettings(bot.settings, platformSettings);
      await this.renderHome({ bot, botSettings, client, chatId, access, lang });
      return true;
    }

    // 1. Add Sub-Admin input (`users_shared`, forward, ID, @username)
    if (pending === 'adm:add_admin') {
      if (text === i18n.t('core:nav.cancel', {}, lang)) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().text(i18n.t('core:nav.cancel', {}, lang)).build(),
          reply_markup: removeKeyboard(),
        });
        await this._setPending(bot.botId, chatId, null);
        await this._renderAdminsList({ bot, client, chatId, page: 0, lang });
        return true;
      }

      const target = await this._resolveTargetUser(message, bot);
      if (!target?.userId || Number(target.userId) === Number(bot.ownerUserId) || Number(target.userId) === Number(bot.botId)) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().quote(i18n.t('manager:bot_admins.user_not_found', {}, lang)).build(),
        });
        return true;
      }

      const existing = await db
        .select()
        .from(botAdmins)
        .where(and(eq(botAdmins.botId, bot.botId), eq(botAdmins.userId, target.userId)))
        .get();

      let rowId;
      if (existing) {
        if (!this._canManageSubAdmin(access, message.from?.id, existing)) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage().quote(i18n.t('core:errors.unauthorized', {}, lang)).build(),
          });
          return true;
        }
        await db.update(botAdmins).set({ label: target.label, canUpload: true }).where(eq(botAdmins.id, existing.id)).run();
        rowId = existing.id;
      } else {
        const initialPerms = access.isOwner
          ? [...DEFAULT_SUBADMIN_PERMISSIONS]
          : DEFAULT_SUBADMIN_PERMISSIONS.filter((p) => hasBotPerm(access, p));
        const ins = await db
          .insert(botAdmins)
          .values({
            botId: bot.botId,
            userId: target.userId,
            label: target.label,
            canUpload: true,
            permissions: initialPerms,
          })
          .returning({ id: botAdmins.id });
        rowId = ins?.[0]?.id;
      }

      // Notify newly added admin
      try {
        await client.sendMessage({
          chat_id: target.userId,
          ...richMessage()
            .header('🎉', i18n.t('uploader:admin_added_title', {}, lang))
            .quote(i18n.t('uploader:admin_added_desc', { bot_username: bot.username }, lang))
            .build(),
        });
      } catch {}

      await client.sendMessage({
        chat_id: chatId,
        ...richMessage()
          .text(i18n.t('manager:bot_admins.added_ok', { user_id: `${target.label} (${target.userId})` }, lang))
          .build(),
        reply_markup: removeKeyboard(),
      });
      await this._setPending(bot.botId, chatId, null);
      if (rowId) {
        await this._renderAdminDetail({ bot, client, chatId, rowId, lang });
      } else {
        await this._renderAdminsList({ bot, client, chatId, page: 0, lang });
      }
      return true;
    }

    // 2. Search by Link / Code / Name / Folder / Tag
    if (pending === 'adm:search') {
      const parsed = extractSecretOrId(text);
      let foundKind = null;
      let foundId = null;

      if (parsed?.type === 'file_secret') {
        const f = await db
          .select()
          .from(botFiles)
          .where(and(eq(botFiles.botId, bot.botId), eq(botFiles.secret, parsed.value)))
          .get();
        if (f) {
          foundKind = 'file';
          foundId = f.id;
        }
      } else if (parsed?.type === 'batch_secret') {
        const b = await db
          .select()
          .from(botBatches)
          .where(and(eq(botBatches.botId, bot.botId), eq(botBatches.secret, parsed.value)))
          .get();
        if (b) {
          foundKind = 'pack';
          foundId = b.id;
        }
      } else if (parsed?.type === 'id') {
        const f = await db
          .select()
          .from(botFiles)
          .where(and(eq(botFiles.botId, bot.botId), eq(botFiles.id, parsed.value)))
          .get();
        if (f) {
          foundKind = 'file';
          foundId = f.id;
        } else {
          const b = await db
            .select()
            .from(botBatches)
            .where(and(eq(botBatches.botId, bot.botId), eq(botBatches.id, parsed.value)))
            .get();
          if (b) {
            foundKind = 'pack';
            foundId = b.id;
          }
        }
      }

      if (foundId) {
        await this._setPending(bot.botId, chatId, null);
        await this._renderItemDetail({ bot, client, chatId, kind: foundKind, itemId: foundId, access, lang });
        return true;
      }

      // Keyword search across fileName, caption, folder, and tags
      const needle = String(text || '').trim().replace(/^#/, '').toLowerCase();
      if (needle.length >= 1) {
        const [allFiles, allBatches] = await Promise.all([
          db.select().from(botFiles).where(eq(botFiles.botId, bot.botId)).orderBy(desc(botFiles.id)).limit(200).all(),
          db.select().from(botBatches).where(eq(botBatches.botId, bot.botId)).orderBy(desc(botBatches.id)).limit(100).all(),
        ]);
        const matches = [];
        for (const f of allFiles || []) {
          const tagMatch = Array.isArray(f.tags) && f.tags.some((tg) => String(tg).toLowerCase().includes(needle));
          if (
            String(f.fileName || '').toLowerCase().includes(needle) ||
            String(f.caption || '').toLowerCase().includes(needle) ||
            String(f.folder || '').toLowerCase().includes(needle) ||
            tagMatch
          ) {
            matches.push({ kind: 'file', item: f });
          }
          if (matches.length >= 10) break;
        }
        for (const b of allBatches || []) {
          if (matches.length >= 10) break;
          const tagMatch = Array.isArray(b.tags) && b.tags.some((tg) => String(tg).toLowerCase().includes(needle));
          if (String(b.folder || '').toLowerCase().includes(needle) || tagMatch) {
            matches.push({ kind: 'pack', item: b });
          }
        }

        if (matches.length === 1) {
          await this._setPending(bot.botId, chatId, null);
          await this._renderItemDetail({ bot, client, chatId, kind: matches[0].kind, itemId: matches[0].item.id, access, lang });
          return true;
        }

        if (matches.length > 1) {
          await this._setPending(bot.botId, chatId, null);
          const kb = inlineKeyboard();
          for (const m of matches) {
            const label = m.kind === 'pack'
              ? `📦 #${m.item.id}${m.item.folder ? ` • ${m.item.folder}` : ''}`
              : `📁 #${m.item.id} • ${(m.item.fileName || m.item.secret).slice(0, 28)}`;
            kb.button(label, `adm:${m.kind}:open:${m.item.id}`).row();
          }
          kb.button(i18n.t('uploader:panel.btn_home', {}, lang), 'adm:home').row();
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage()
              .header('🔍', i18n.t('uploader:panel.search_results_title', { count: matches.length }, lang))
              .build(),
            reply_markup: kb.buildMarkup(),
          });
          return true;
        }
      }

      await client.sendMessage({
        chat_id: chatId,
        ...richMessage().quote(i18n.t('uploader:panel.search_not_found', {}, lang)).build(),
        reply_markup: inlineKeyboard()
          .button(i18n.t('core:nav.cancel', {}, lang), 'adm:home', { style: 'danger' })
          .row()
          .buildMarkup(),
      });
      return true;
    }

    // 3. Field edit on File or Pack (`adm:edit:<f|b>:<field>:<id>`)
    if (pending.startsWith('adm:edit:')) {
      const [, , typeCode, field, idStr] = pending.split(':');
      const isPack = typeCode === 'b';
      const itemId = Number(idStr);
      const table = isPack ? botBatches : botFiles;

      if (!text) return true;

      let patch = null;
      if (field === 'del') {
        const val = Number(text);
        const floored = Math.floor(val);
        if (!Number.isFinite(val) || floored < -1 || floored > 604800) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        patch = { deleteAfterSeconds: floored === -1 ? null : floored };
      } else if (field === 'cap' && !isPack) {
        patch = { caption: text.toLowerCase() === 'clear' ? '' : text.slice(0, 1024) };
      } else if (field === 'pwd') {
        patch = { password: text.toLowerCase() === 'clear' ? null : text.slice(0, 64) };
      } else if (field === 'maxdl') {
        const val = Number(text);
        if (!Number.isFinite(val) || val < 0 || val > 1000000000) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        patch = { maxDownloads: Math.floor(val) === 0 ? null : Math.floor(val) };
      } else if (field === 'exp') {
        const hours = Number(text);
        if (!Number.isFinite(hours) || hours < 0 || hours > 87600) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        patch = { expiresAt: hours === 0 ? null : Math.floor(Date.now() / 1000) + Math.floor(hours * 3600) };
      } else if (field === 'folder') {
        const clean = text.trim();
        patch = { folder: clean.toLowerCase() === 'clear' || clean === '-' ? null : clean.slice(0, 60) };
      } else if (field === 'tags') {
        const clean = text.trim();
        if (clean.toLowerCase() === 'clear' || clean === '-') {
          patch = { tags: [] };
        } else {
          const parsedTags = Array.from(
            new Set(
              clean
                .split(/[\s,،#]+/)
                .map((s) => s.trim().toLowerCase().slice(0, 32))
                .filter(Boolean),
            ),
          ).slice(0, 10);
          patch = { tags: parsedTags };
        }
      } else if (field === 'price') {
        const stars = Number(text);
        if (!Number.isFinite(stars) || stars < 0 || stars > 100000) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        const cleanStars = Math.floor(stars);
        if (cleanStars > 0) {
          const eligibility = await isPaidStarsFilesAllowed(bot.ownerUserId, platformSettings);
          if (!eligibility.allowed) {
            await this._setPending(bot.botId, chatId, null);
            const existingItem = await db
              .select({ starPrice: table.starPrice })
              .from(table)
              .where(and(eq(table.id, itemId), eq(table.botId, bot.botId)))
              .get();
            await this._renderPaidStarsVipRequired({
              bot,
              client,
              chatId,
              messageId: null,
              kind: isPack ? 'pack' : 'file',
              itemId,
              currentPrice: Number(existingItem?.starPrice || 0),
              settings: platformSettings || (await platformSettingsService.getAll()),
              lang,
            });
            return true;
          }
        }
        patch = { starPrice: cleanStars };
      }

      if (patch) {
        await db.update(table).set(patch).where(and(eq(table.id, itemId), eq(table.botId, bot.botId))).run();
      }
      await this._setPending(bot.botId, chatId, null);
      await this._renderItemDetail({ bot, client, chatId, kind: isPack ? 'pack' : 'file', itemId, access, lang });
      return true;
    }

    // 4. Guided Upload Wizard input (`adm:wiz`)
    if (pending === 'adm:wiz') {
      const state = await kv.get(wizardKey(bot.botId, chatId)).catch(() => null);
      if (!state) {
        await this._setPending(bot.botId, chatId, null);
        return false;
      }

      if (state.step === 'media') {
        if (detectMedia(message)) {
          return this.handleWizardMedia({ bot, platformSettings, client, chatId, messages: [message], lang });
        }
        await this._renderWizardStep({ bot, client, chatId, state, lang });
        return true;
      }

      if (!text) return true;

      if (state.step === 'caption') {
        state.caption = text.toLowerCase() === 'clear' ? '' : text.slice(0, 1024);
        state.step = 'password';
      } else if (state.step === 'password') {
        state.password = text.toLowerCase() === 'clear' ? null : text.slice(0, 64);
        state.step = 'max_dl';
      } else if (state.step === 'max_dl') {
        const val = Number(text);
        if (!Number.isFinite(val) || val < 0 || val > 1000000000) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        state.maxDownloads = Math.floor(val) > 0 ? Math.floor(val) : null;
        state.step = 'expires';
      } else if (state.step === 'expires') {
        const hours = Number(text);
        if (!Number.isFinite(hours) || hours < 0 || hours > 87600) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        state.expiresHours = hours > 0 ? hours : null;
        state.expiresAt = hours > 0 ? Math.floor(Date.now() / 1000) + Math.floor(hours * 3600) : null;
        state.step = 'auto_del';
      } else if (state.step === 'auto_del') {
        const sec = Number(text);
        const floored = Math.floor(sec);
        if (!Number.isFinite(sec) || floored < -1 || floored > 604800) {
          await client.sendMessage({ chat_id: chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
          return true;
        }
        state.deleteAfterSeconds = floored === -1 ? null : floored;
        state.step = 'protect';
      } else {
        return true;
      }

      await kv.set(wizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
      await this._renderWizardStep({ bot, client, chatId, state, lang });
      return true;
    }

    // 5. In-Bot Force-Join Wizard input (`adm:fj`)
    if (pending === 'adm:fj') {
      const state = await kv.get(fjWizardKey(bot.botId, chatId)).catch(() => null);
      if (!state) {
        await this._setPending(bot.botId, chatId, null);
        return false;
      }

      if (state.step === 'ask_chat') {
        const fwdChat = message.forward_origin?.chat || message.forward_from_chat;
        const lookupId = fwdChat?.id || text;
        if (!lookupId) return true;
        try {
          const info = await client.getChat({ chat_id: lookupId });
          if (!['channel', 'group', 'supergroup'].includes(info?.type)) {
            throw new Error('Target must be a channel or group');
          }
          const member = await client.getChatMember({ chat_id: Number(info.id), user_id: Number(bot.botId) });
          if (!['administrator', 'creator'].includes(member?.status)) {
            throw new Error('Bot must be an administrator in this channel/group');
          }
          state.chatId = Number(info.id);
          state.suggestedTitle = (info.title || info.username || String(info.id)).slice(0, 64);
          state.publicUsername = info.username || null;
          state.step = 'ask_title';
          await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
          await this._renderForceJoinWizard({ bot, client, chatId, state, lang });
        } catch (err) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage()
              .quote(
                i18n.t(
                  'manager:vaults.verify_failed',
                  { username: bot.username, error: err?.description || err?.message || 'Error' },
                  lang,
                ),
              )
              .build(),
          });
        }
        return true;
      }

      if (!text) return true;

      if (state.mode === 'edit' && state.channelId) {
        const editId = Number(state.channelId);
        if (state.step === 'edit_title') {
          await db
            .update(botForceJoinChannels)
            .set({ title: text.slice(0, 64) })
            .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
            .run();
          await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
          await this._setPending(bot.botId, chatId, null);
          await this._renderForceJoinDetail({ bot, client, chatId, channelId: editId, lang });
          return true;
        }
        if (state.step === 'edit_link') {
          const validUrl = /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(text);
          if (!validUrl) {
            await client.sendMessage({
              chat_id: chatId,
              ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build(),
            });
            return true;
          }
          await db
            .update(botForceJoinChannels)
            .set({ inviteLink: text.slice(0, 300) })
            .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
            .run();
          await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
          await this._setPending(bot.botId, chatId, null);
          await this._renderForceJoinDetail({ bot, client, chatId, channelId: editId, lang });
          return true;
        }
        if (state.step === 'edit_quota') {
          const target = Number(text);
          if (!Number.isFinite(target) || target < 1) {
            await client.sendMessage({
              chat_id: chatId,
              ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build(),
            });
            return true;
          }
          await db
            .update(botForceJoinChannels)
            .set({ mode: 'quota', targetJoins: Math.floor(target) })
            .where(and(eq(botForceJoinChannels.id, editId), eq(botForceJoinChannels.botId, bot.botId)))
            .run();
          await kv.delete(fjWizardKey(bot.botId, chatId)).catch(() => {});
          await this._setPending(bot.botId, chatId, null);
          await this._renderForceJoinDetail({ bot, client, chatId, channelId: editId, lang });
          return true;
        }
        return true;
      }

      if (state.step === 'ask_title') {
        state.title = text.slice(0, 64);
        state.step = 'ask_link';
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang });
        return true;
      }

      if (state.step === 'ask_link') {
        const validUrl = /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(text);
        if (!validUrl) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build(),
          });
          return true;
        }
        state.inviteLink = text;
        state.step = 'ask_apply_on';
        await kv.set(fjWizardKey(bot.botId, chatId), state, { ttl: WIZARD_KV_TTL_SEC });
        await this._renderForceJoinWizard({ bot, client, chatId, state, lang });
        return true;
      }

      if (state.step === 'ask_quota') {
        const target = Number(text);
        if (!Number.isFinite(target) || target < 1) {
          await client.sendMessage({
            chat_id: chatId,
            ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build(),
          });
          return true;
        }
        await this._saveForceJoinDraft({ bot, client, chatId, state, mode: 'quota', targetJoins: Math.floor(target), lang });
        return true;
      }

      return true;
    }

    // 6. In-Bot Global Settings text input (`adm:set:autodel` & `adm:set:tpl:*`)
    if (pending === 'adm:set:autodel') {
      if (!text) return true;
      const sec = Number(text);
      if (!Number.isFinite(sec) || sec < 0 || sec > 86400 * 7) {
        await client.sendMessage({
          chat_id: chatId,
          ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build(),
        });
        return true;
      }
      await this._updateBotSettings(bot, (cur) => {
        const val = Math.floor(sec);
        if (val > 0) cur.lastAutoDeleteSeconds = val;
        cur.autoDeleteSeconds = val;
      });
      await this._setPending(bot.botId, chatId, null);
      await this._renderSettingsHome({ bot, client, chatId, lang });
      return true;
    }

    if (pending.startsWith('adm:set:tpl:')) {
      if (!text) return true;
      const field = pending.slice('adm:set:tpl:'.length);
      if (TEMPLATE_VARS[field]) {
        await this._updateBotSettings(bot, (cur) => {
          cur.messages = { ...(cur.messages || {}) };
          cur.messages[field] = text.toLowerCase() === 'reset' ? '' : text.slice(0, 2000);
        });
      }
      await this._setPending(bot.botId, chatId, null);
      await this._renderMessagesMenu({ bot, client, chatId, lang });
      return true;
    }

    return false;
  }
}

export const inBotAdminPanel = new InBotAdminPanel();
