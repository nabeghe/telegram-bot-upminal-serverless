import { db, api } from 'sdk';
import { eq, and, desc, inArray } from 'sdk/db';
import { userVaults, botVaultChannels, managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

const PAGE_SIZE = 10;

export class MyVaultsActivity extends Activity {
  constructor() {
    super('my_vaults', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const uid = Number(ctx.userId);
    const rawPage = Number(this.state.page || 0);
    const page = Number.isFinite(rawPage) ? Math.max(0, Math.floor(rawPage)) : 0;

    const vaults = await db
      .select()
      .from(userVaults)
      .where(eq(userVaults.ownerUserId, uid))
      .orderBy(desc(userVaults.createdAt), desc(userVaults.id))
      .all();

    const msgBuilder = richMessage()
      .header('🗄', i18n.t('manager:my_vaults.title', {}, lang))
      .quote(i18n.t('manager:my_vaults.desc', {}, lang));

    const kb = inlineKeyboard();

    if (vaults.length === 0) {
      msgBuilder.text(i18n.t('manager:my_vaults.empty', {}, lang));
    } else {
      const totalPages = Math.max(1, Math.ceil(vaults.length / PAGE_SIZE));
      const safePage = Math.min(page, totalPages - 1);
      const offset = safePage * PAGE_SIZE;
      const slice = vaults.slice(offset, offset + PAGE_SIZE);

      msgBuilder.text(
        i18n.t(
          'manager:my_vaults.list_summary',
          { total: vaults.length, page: safePage + 1, total_pages: totalPages },
          lang,
        ),
      );

      const ownedBots = await db
        .select()
        .from(managedBots)
        .where(eq(managedBots.ownerUserId, uid))
        .all();
      const botMap = new Map(ownedBots.map((b) => [Number(b.botId), b.username]));

      const sliceChatIds = slice.map((v) => v.chatId);
      const allLinks = sliceChatIds.length > 0
        ? await db.select().from(botVaultChannels).where(inArray(botVaultChannels.chatId, sliceChatIds)).all()
        : [];
      const linksByChat = new Map();
      for (const l of allLinks) {
        const key = Number(l.chatId);
        if (!linksByChat.has(key)) linksByChat.set(key, []);
        linksByChat.get(key).push(l);
      }

      for (let i = 0; i < slice.length; i += 1) {
        const v = slice[i];
        if (Number(this.state.confirmDeleteId) === Number(v.id)) {
          const confirmKb = inlineKeyboard()
            .button(i18n.t('core:nav.confirm', {}, lang), `mv:del_ok:${v.id}`, { style: 'danger' })
            .button(i18n.t('core:nav.cancel', {}, lang), 'mv:del_cancel')
            .row();
          return {
            ...richMessage()
              .header('⚠️', i18n.t('manager:my_vaults.title', {}, lang))
              .quote(`${v.title || v.chatId} (${v.chatId})`)
              .build(),
            keyboard: confirmKb.buildRows(),
          };
        }
        const links = linksByChat.get(Number(v.chatId)) || [];
        const linkedNames = links
          .map((l) => botMap.get(Number(l.botId)))
          .filter(Boolean)
          .map((u) => `@${u}`);

        const label = `${offset + i + 1}. 🗄 ${v.title || v.chatId} (${linkedNames.length})`;
        kb.button(label, `mv:info:${v.id}`)
          .button('🗑', `mv:del:${v.id}`, { style: 'danger' })
          .row();
      }

      if (totalPages > 1) {
        if (safePage > 0) kb.button(i18n.t('core:nav.prev', {}, lang), `mv:page:${safePage - 1}`);
        kb.button(`📄 ${safePage + 1}/${totalPages}`, 'mv:noop');
        if (safePage < totalPages - 1) kb.button(i18n.t('core:nav.next', {}, lang), `mv:page:${safePage + 1}`);
        kb.row();
      }
    }

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const uid = Number(ctx.userId);

    if (data === 'mv:noop') {
      await api.answerCallbackQuery({ callback_query_id: callbackQuery.id });
      return true;
    }

    if (data.startsWith('mv:page:')) {
      const n = Number(data.split(':')[2] || 0);
      const page = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
      await ctx.navigation.updateState(ctx.chatId, { page });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('mv:info:')) {
      const id = Number(data.split(':')[2]);
      const v = await db
        .select()
        .from(userVaults)
        .where(and(eq(userVaults.id, id), eq(userVaults.ownerUserId, uid)))
        .get();
      if (v) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: `${v.title || v.chatId}\nID: ${v.chatId}`.slice(0, 200),
          show_alert: true,
        });
      }
      return true;
    }

    if (data === 'mv:del_cancel') {
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('mv:del_ok:')) {
      const id = Number(data.split(':')[2]);
      const v = await db
        .select()
        .from(userVaults)
        .where(and(eq(userVaults.id, id), eq(userVaults.ownerUserId, uid)))
        .get();
      if (v) {
        await db
          .update(botVaultChannels)
          .set({ userVaultId: null })
          .where(eq(botVaultChannels.userVaultId, id))
          .run();
        await db.delete(userVaults).where(eq(userVaults.id, id)).run();
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:my_vaults.removed_ok', { title: v.title || v.chatId }, lang).slice(0, 200),
        });
      }
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('mv:del:')) {
      const id = Number(data.split(':')[2]);
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: id });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    return false;
  }
}
