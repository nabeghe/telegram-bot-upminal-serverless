import { db } from 'sdk';
import { eq, desc } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

const PAGE_SIZE = 6;

export class BotListActivity extends Activity {
  constructor() {
    super('bot_list', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const page = Math.max(0, Number(this.state.page || 0));

    const allBots = await db
      .select()
      .from(managedBots)
      .where(eq(managedBots.ownerUserId, Number(ctx.userId)))
      .orderBy(desc(managedBots.createdAt))
      .all();

    const msgBuilder = richMessage().header('🤖', i18n.t('manager:bots.title', {}, lang));
    const kb = inlineKeyboard();

    if (allBots.length === 0) {
      msgBuilder.quote(i18n.t('manager:bots.empty', {}, lang));
      kb.button(i18n.t('manager:home.btn_create', {}, lang), 'botlist:create', { style: 'primary' }).row();
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    const totalPages = Math.max(1, Math.ceil(allBots.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages - 1);
    const slice = allBots.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    for (const bot of slice) {
      const statusLabel = i18n.t(`core:status.${bot.status || 'active'}`, {}, lang);
      kb.button(
        i18n.t('manager:bots.item_line', { username: bot.username, status: statusLabel }, lang),
        `botlist:open:${bot.botId}`,
        { style: bot.status === 'active' ? 'primary' : undefined },
      ).row();
    }

    if (totalPages > 1) {
      if (safePage > 0) kb.button(i18n.t('core:nav.prev', {}, lang), `botlist:page:${safePage - 1}`);
      if (safePage < totalPages - 1) kb.button(i18n.t('core:nav.next', {}, lang), `botlist:page:${safePage + 1}`);
      kb.row();
    }

    kb.button(i18n.t('manager:home.btn_create', {}, lang), 'botlist:create', { style: 'success' }).row();

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const data = callbackQuery.data || '';
    if (data === 'botlist:create') {
      await ctx.navigation.navigate(ctx.chatId, 'create_bot', {}, ctx);
      return true;
    }
    if (data.startsWith('botlist:page:')) {
      const page = Number(data.split(':')[2] || 0);
      await ctx.navigation.updateState(ctx.chatId, { page });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('botlist:open:')) {
      const botId = Number(data.split(':')[2]);
      await ctx.navigation.navigate(ctx.chatId, 'bot_detail', { botId }, ctx);
      return true;
    }
    return false;
  }
}
