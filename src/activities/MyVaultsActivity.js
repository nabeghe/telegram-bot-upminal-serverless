import { db, api } from 'sdk';
import { eq, and, desc } from 'sdk/db';
import { userVaults, botVaultChannels, managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

export class MyVaultsActivity extends Activity {
  constructor() {
    super('my_vaults', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const uid = Number(ctx.userId);

    const vaults = await db
      .select()
      .from(userVaults)
      .where(eq(userVaults.ownerUserId, uid))
      .orderBy(desc(userVaults.createdAt))
      .all();

    const msgBuilder = richMessage()
      .header('🗄', i18n.t('manager:my_vaults.title', {}, lang))
      .quote(i18n.t('manager:my_vaults.desc', {}, lang));

    const kb = inlineKeyboard();

    if (vaults.length === 0) {
      msgBuilder.text(i18n.t('manager:my_vaults.empty', {}, lang));
    } else {
      const ownedBots = await db
        .select()
        .from(managedBots)
        .where(eq(managedBots.ownerUserId, uid))
        .all();
      const botMap = new Map(ownedBots.map((b) => [Number(b.botId), b.username]));

      for (const v of vaults) {
        const links = await db
          .select()
          .from(botVaultChannels)
          .where(eq(botVaultChannels.chatId, v.chatId))
          .all();
        const linkedNames = links
          .map((l) => botMap.get(Number(l.botId)))
          .filter(Boolean)
          .map((u) => `@${u}`);

        const label = `🗄 ${v.title || v.chatId} (${linkedNames.length})`;
        kb.button(label, `mv:info:${v.id}`)
          .button('🗑', `mv:del:${v.id}`, { style: 'danger' })
          .row();
      }
    }

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const uid = Number(ctx.userId);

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
          text: `${v.title || v.chatId}\nID: ${v.chatId}`,
          show_alert: true,
        });
      }
      return true;
    }

    if (data.startsWith('mv:del:')) {
      const id = Number(data.split(':')[2]);
      const v = await db
        .select()
        .from(userVaults)
        .where(and(eq(userVaults.id, id), eq(userVaults.ownerUserId, uid)))
        .get();
      if (v) {
        await db.delete(userVaults).where(eq(userVaults.id, id)).run();
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('manager:my_vaults.removed_ok', { title: v.title || v.chatId }, lang),
        });
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    return false;
  }
}
