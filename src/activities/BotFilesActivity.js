import { db, api } from 'sdk';
import { eq, and, desc, ne } from 'sdk/db';
import { managedBots, botFiles } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { deleteFileCascade, resolvePublicBotUsername } from '../services/ManagedBotService.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { rateLimiter } from '../core/limits/RateLimiter.js';
import { fileDeliveryService } from '../uploader/FileDeliveryService.js';

const PAGE_SIZE = 6;

export class BotFilesActivity extends Activity {
  constructor() {
    super('bot_files', { showDefaultNav: true });
  }

  async _loadBot(ctx) {
    return db
      .select()
      .from(managedBots)
      .where(and(eq(managedBots.botId, Number(this.state.botId)), eq(managedBots.ownerUserId, Number(ctx.userId))))
      .get();
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const bot = await this._loadBot(ctx);
    if (!bot) return { ...richMessage().text(i18n.t('core:errors.unknown_action', {}, lang)).build(), keyboard: [] };

    if (this.state.step === 'edit_delete') {
      return {
        ...richMessage()
          .header('⏱', i18n.t('manager:files.btn_edit_delete', {}, lang))
          .quote(i18n.t('manager:files.ask_delete_sec', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'file:cancel_edit', { style: 'danger' }).row().buildRows(),
      };
    }
    if (this.state.step === 'edit_caption') {
      return {
        ...richMessage()
          .header('✏️', i18n.t('manager:files.btn_edit_caption', {}, lang))
          .quote(i18n.t('manager:files.ask_caption', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'file:cancel_edit', { style: 'danger' }).row().buildRows(),
      };
    }
    if (this.state.step === 'edit_password') {
      return {
        ...richMessage()
          .header('🔐', i18n.t('manager:files.btn_edit_password', {}, lang))
          .quote(i18n.t('manager:files.ask_password', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'file:cancel_edit', { style: 'danger' }).row().buildRows(),
      };
    }
    if (this.state.step === 'edit_max_dl') {
      return {
        ...richMessage()
          .header('🔢', i18n.t('manager:files.btn_edit_max_dl', {}, lang))
          .quote(i18n.t('manager:files.ask_max_dl', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'file:cancel_edit', { style: 'danger' }).row().buildRows(),
      };
    }
    if (this.state.step === 'edit_expires') {
      return {
        ...richMessage()
          .header('⏳', i18n.t('manager:files.btn_edit_expires', {}, lang))
          .quote(i18n.t('manager:files.ask_expires', {}, lang))
          .build(),
        keyboard: inlineKeyboard().button(i18n.t('core:nav.cancel', {}, lang), 'file:cancel_edit', { style: 'danger' }).row().buildRows(),
      };
    }

    if (this.state.fileId) {
      const file = await db
        .select()
        .from(botFiles)
        .where(and(eq(botFiles.id, Number(this.state.fileId)), eq(botFiles.botId, bot.botId)))
        .get();
      if (!file) {
        this.state.fileId = null;
      } else {
        const publicUsername = await resolvePublicBotUsername(bot);
        const link = `https://t.me/${publicUsername}?start=${file.secret}`;
        const delText =
          file.deleteAfterSeconds === null || file.deleteAfterSeconds === undefined
            ? i18n.t('uploader:wiz.btn_bot_default', {}, lang)
            : file.deleteAfterSeconds === 0
              ? i18n.t('manager:settings.disabled_val', {}, lang)
              : i18n.t('manager:settings.seconds_val', { sec: file.deleteAfterSeconds }, lang);

        const protectText =
          file.protectContent === null || file.protectContent === undefined
            ? i18n.t('manager:files.protect_inherit', {}, lang)
            : i18n.t(`core:status.${file.protectContent ? 'enabled' : 'disabled'}`, {}, lang);

        const msg = richMessage()
          .header('📁', i18n.t('manager:files.detail_title', { id: file.id }, lang))
          .card([
            { icon: '📦', label: i18n.t('manager:files.label_type', {}, lang), value: file.mediaType },
            { icon: '📝', label: i18n.t('manager:files.label_name', {}, lang), value: file.fileName || file.secret, code: true },
            { icon: '📥', label: i18n.t('manager:files.label_downloads', {}, lang), value: file.downloadCount || 0 },
            { icon: '⏱', label: i18n.t('manager:files.label_delete_sec', {}, lang), value: delText },
            { icon: '🔒', label: i18n.t('manager:files.label_protect', {}, lang), value: protectText },
            {
              icon: '🔐',
              label: i18n.t('manager:files.label_password', {}, lang),
              value: file.password ? file.password : i18n.t('manager:settings.disabled_val', {}, lang),
              code: Boolean(file.password),
            },
            {
              icon: '🔢',
              label: i18n.t('manager:files.label_max_dl', {}, lang),
              value: file.maxDownloads > 0 ? file.maxDownloads : '∞',
            },
            {
              icon: '⏳',
              label: i18n.t('manager:files.label_expires', {}, lang),
              value:
                file.expiresAt > 0 && Number.isFinite(new Date(file.expiresAt * 1000).getTime())
                  ? new Date(file.expiresAt * 1000).toISOString().slice(0, 16).replace('T', ' ')
                  : '∞',
            },
            { icon: '🛡', label: i18n.t('manager:files.label_health', {}, lang), value: i18n.t(`core:status.${file.vaultStatus || 'healthy'}`, {}, lang) },
            { icon: '📡', label: i18n.t('manager:files.label_status', {}, lang), value: i18n.t(`core:status.${file.isActive ? 'enabled' : 'disabled'}`, {}, lang) },
            { icon: '🔗', label: i18n.t('manager:files.label_link', {}, lang), value: link, code: true },
          ])
          .build();

        if (this.state.confirmDelete) {
          const confirmMsg = richMessage()
            .header('🗑', file.fileName || file.secret)
            .quote(i18n.t('manager:files.confirm_delete', { name: file.fileName || file.secret }, lang))
            .build();
          const confirmKb = inlineKeyboard()
            .button(i18n.t('manager:files.btn_confirm_delete', {}, lang), 'file:delete_yes', { style: 'danger' })
            .row()
            .button(i18n.t('core:nav.cancel', {}, lang), 'file:delete_no')
            .row();
          return { ...confirmMsg, keyboard: confirmKb.buildRows() };
        }

        const kb = inlineKeyboard()
          .button(i18n.t('manager:files.btn_preview', {}, lang), 'file:view', { style: 'success' })
          .row()
          .copy(i18n.t('manager:files.btn_copy_link', {}, lang), link, { style: 'primary' })
          .row()
          .button(i18n.t('manager:files.btn_edit_delete', {}, lang), 'file:edit_delete')
          .button(i18n.t('manager:files.btn_edit_caption', {}, lang), 'file:edit_caption')
          .row()
          .button(i18n.t('manager:files.btn_toggle_protect', {}, lang), 'file:toggle_protect')
          .button(i18n.t('manager:files.btn_edit_password', {}, lang), 'file:edit_password')
          .row()
          .button(i18n.t('manager:files.btn_edit_max_dl', {}, lang), 'file:edit_max_dl')
          .button(i18n.t('manager:files.btn_edit_expires', {}, lang), 'file:edit_expires')
          .row()
          .button(i18n.t('manager:files.btn_toggle_active', {}, lang), 'file:toggle')
          .button(i18n.t('manager:files.btn_delete', {}, lang), 'file:delete', { style: 'danger' })
          .row()
          .button(i18n.t('uploader:panel.btn_back_list', {}, lang), 'file:list')
          .row();

        return { ...msg, keyboard: kb.buildRows() };
      }
    }

    const filter = this.state.filter === 'issues' ? 'issues' : 'all';
    const rawPage = Number(this.state.page || 0);
    const page = Number.isFinite(rawPage) ? Math.max(0, Math.floor(rawPage)) : 0;
    const whereClause =
      filter === 'issues'
        ? and(eq(botFiles.botId, bot.botId), ne(botFiles.vaultStatus, 'healthy'))
        : eq(botFiles.botId, bot.botId);

    const totalFiles = await db.$count(botFiles, whereClause);
    const totalPages = Math.max(1, Math.ceil(totalFiles / PAGE_SIZE));
    const safePage = Math.min(page, totalPages - 1);

    const msgBuilder = richMessage().header('📁', i18n.t('manager:files.title', { username: bot.username }, lang));
    const kb = inlineKeyboard()
      .button(i18n.t('manager:files.filter_all', {}, lang), 'file:filter:all', { style: filter === 'all' ? 'primary' : undefined })
      .button(i18n.t('manager:files.filter_issues', {}, lang), 'file:filter:issues', { style: filter === 'issues' ? 'danger' : undefined })
      .row();

    if (totalFiles === 0) {
      msgBuilder.quote(i18n.t('manager:files.empty', { username: bot.username }, lang));
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    const slice = await db
      .select()
      .from(botFiles)
      .where(whereClause)
      .orderBy(desc(botFiles.createdAt))
      .limit(PAGE_SIZE)
      .offset(safePage * PAGE_SIZE)
      .all();

    for (const f of slice) {
      const icon = f.vaultStatus === 'healthy' ? '📄' : '⚠️';
      const label = `${icon} #${f.id} ${(f.fileName || f.secret).slice(0, 24)} (${f.downloadCount || 0}⬇)`;
      kb.button(label, `file:open:${f.id}`).row();
    }

    if (totalPages > 1) {
      if (safePage > 0) kb.button(i18n.t('core:nav.prev', {}, lang), `file:page:${safePage - 1}`);
      if (safePage < totalPages - 1) kb.button(i18n.t('core:nav.next', {}, lang), `file:page:${safePage + 1}`);
      kb.row();
    }

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data.startsWith('file:filter:')) {
      const nextFilter = data.split(':')[2] === 'issues' ? 'issues' : 'all';
      await ctx.navigation.updateState(ctx.chatId, { filter: nextFilter, page: 0, fileId: null, step: null, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('file:page:')) {
      const n = Number(data.split(':')[2] || 0);
      await ctx.navigation.updateState(ctx.chatId, { page: Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0 });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('file:open:')) {
      const targetFileId = Number(data.split(':')[2]);
      const ownedFile = await db
        .select({ id: botFiles.id })
        .from(botFiles)
        .where(and(eq(botFiles.id, targetFileId), eq(botFiles.botId, bot.botId)))
        .get();
      if (!ownedFile) {
        await ctx.navigation.updateState(ctx.chatId, { fileId: null, step: null, confirmDelete: false });
        await ctx.navigation.rerender(ctx.chatId, ctx);
        return true;
      }
      await ctx.navigation.updateState(ctx.chatId, { fileId: ownedFile.id, step: null, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:cancel_edit') {
      await ctx.navigation.updateState(ctx.chatId, { step: null, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:list') {
      await ctx.navigation.updateState(ctx.chatId, { fileId: null, step: null, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:view' && this.state.fileId) {
      const rl = await rateLimiter.check(`preview:${bot.botId}`, ctx.userId, 10);
      if (!rl.allowed) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('core:errors.rate_limited', {}, lang),
          show_alert: true,
        });
        return true;
      }
      const client = new BotApiClient(bot.token);
      const res = await fileDeliveryService.deliverPreview({
        bot,
        client,
        chatId: ctx.userId,
        fileId: Number(this.state.fileId),
      });
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: res.delivered
          ? i18n.t('manager:files.preview_sent_bot', { username: bot.username }, lang)
          : i18n.t('manager:files.preview_unavailable', {}, lang),
        show_alert: true,
      });
      return true;
    }
    if (data === 'file:toggle' && this.state.fileId) {
      const f = await db
        .select()
        .from(botFiles)
        .where(and(eq(botFiles.id, Number(this.state.fileId)), eq(botFiles.botId, bot.botId)))
        .get();
      if (f) {
        await db.update(botFiles).set({ isActive: !f.isActive, updatedAt: new Date() }).where(eq(botFiles.id, f.id)).run();
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:edit_delete' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { step: 'edit_delete' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:edit_caption' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { step: 'edit_caption' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:edit_password' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { step: 'edit_password' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:edit_max_dl' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { step: 'edit_max_dl' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:edit_expires' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { step: 'edit_expires' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:toggle_protect' && this.state.fileId) {
      const f = await db
        .select()
        .from(botFiles)
        .where(and(eq(botFiles.id, Number(this.state.fileId)), eq(botFiles.botId, bot.botId)))
        .get();
      if (f) {
        // Cycle: null (inherit) -> true (protected) -> false (allowed) -> null
        const nextVal = f.protectContent === null || f.protectContent === undefined
          ? true
          : f.protectContent === true
            ? false
            : null;
        await db.update(botFiles).set({ protectContent: nextVal, updatedAt: new Date() }).where(eq(botFiles.id, f.id)).run();
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:delete' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { confirmDelete: true });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:delete_no' && this.state.fileId) {
      await ctx.navigation.updateState(ctx.chatId, { confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'file:delete_yes' && this.state.fileId) {
      await deleteFileCascade(bot.botId, this.state.fileId);
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:files.deleted_ok', {}, lang),
      });
      await ctx.navigation.updateState(ctx.chatId, { fileId: null, step: null, confirmDelete: false });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    const text = (message.text || '').trim();
    if (!text || !this.state.fileId) return false;

    const bot = await this._loadBot(ctx);
    if (!bot) return false;
    const fileId = Number(this.state.fileId);
    const fileWhere = and(eq(botFiles.id, fileId), eq(botFiles.botId, bot.botId));

    if (this.state.step === 'edit_delete') {
      const val = Number(text);
      const floored = Math.floor(val);
      if (!Number.isFinite(val) || floored < -1 || floored > 604800) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      await db
        .update(botFiles)
        .set({ deleteAfterSeconds: floored === -1 ? null : floored, updatedAt: new Date() })
        .where(fileWhere)
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'edit_caption') {
      const caption = text.toLowerCase() === 'clear' ? '' : text.slice(0, 1024);
      await db
        .update(botFiles)
        .set({ caption, updatedAt: new Date() })
        .where(fileWhere)
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'edit_password') {
      const password = text.toLowerCase() === 'clear' ? null : text.slice(0, 64);
      await db
        .update(botFiles)
        .set({ password, updatedAt: new Date() })
        .where(fileWhere)
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'edit_max_dl') {
      const val = Number(text);
      if (!Number.isFinite(val) || val < 0 || val > 1000000000) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      await db
        .update(botFiles)
        .set({ maxDownloads: Math.floor(val) === 0 ? null : Math.floor(val), updatedAt: new Date() })
        .where(fileWhere)
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    if (this.state.step === 'edit_expires') {
      const hours = Number(text);
      if (!Number.isFinite(hours) || hours < 0 || hours > 87600) {
        await api.sendMessage({ chat_id: ctx.chatId, ...richMessage().text(i18n.t('core:errors.invalid_input', {}, lang)).build() });
        return true;
      }
      const expiresAt = hours === 0 ? null : Math.floor(Date.now() / 1000) + Math.floor(hours * 3600);
      await db
        .update(botFiles)
        .set({ expiresAt, updatedAt: new Date() })
        .where(fileWhere)
        .run();
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      return true;
    }

    return false;
  }
}
