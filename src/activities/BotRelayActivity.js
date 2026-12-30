import { db, api, kv } from 'sdk';
import { eq, and, ne } from 'sdk/db';
import { managedBots } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import { getUserBotQuota } from '../services/ManagedBotService.js';

const RELAY_TEMPLATE_VARS = {
  relay_redirect_message: '{user_name}, {bot_username}, {relay_username}, {link}, {secret}',
  relay_button_text: '{bot_username}, {relay_username}',
  relay_welcome_message: '{user_name}, {bot_username}, {relay_username}, {link}',
};

export class BotRelayActivity extends Activity {
  constructor() {
    super('bot_relay', { showDefaultNav: true });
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

    if (this.state.step?.startsWith('tpl:')) {
      const [, relayBotId, field] = this.state.step.split(':');
      return {
        ...richMessage()
          .header('✏️', i18n.t('manager:relay.title', { username: bot.username }, lang))
          .quote(
            i18n.t(
              'manager:settings.ask_template',
              { field, vars: RELAY_TEMPLATE_VARS[field] || '' },
              lang,
            ),
          )
          .build(),
        keyboard: inlineKeyboard()
          .button(i18n.t('core:nav.cancel', {}, lang), `relay:cancel:${relayBotId}`, { style: 'danger' })
          .row()
          .buildRows(),
      };
    }

    if (this.state.step === 'pick_existing') {
      const candidates = await db
        .select()
        .from(managedBots)
        .where(and(eq(managedBots.ownerUserId, Number(ctx.userId)), ne(managedBots.botId, bot.botId)))
        .all();

      const msgBuilder = richMessage()
        .header('🔗', i18n.t('manager:relay.btn_link_existing', {}, lang))
        .quote(i18n.t('manager:relay.pick_existing_desc', { username: bot.username }, lang));

      const kb = inlineKeyboard();
      if (candidates.length === 0) {
        msgBuilder.text(i18n.t('manager:relay.no_other_bots', {}, lang));
      } else {
        for (const c of candidates) {
          const roleTag = c.role === 'relay' ? '🔀' : '📦';
          kb.button(`${roleTag} @${c.username}`, `relay:assign:${c.botId}`, { style: 'primary' }).row();
        }
      }
      kb.button(i18n.t('core:nav.cancel', {}, lang), 'relay:cancel:0').row();
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    const linkedRelays = await db
      .select()
      .from(managedBots)
      .where(
        and(
          eq(managedBots.ownerUserId, Number(ctx.userId)),
          eq(managedBots.role, 'relay'),
          eq(managedBots.targetBotId, bot.botId),
        ),
      )
      .all();

    const msgBuilder = richMessage()
      .header('🔀', i18n.t('manager:relay.title', { username: bot.username }, lang))
      .quote(i18n.t('manager:relay.guide', { username: bot.username }, lang), { expandable: true });

    const kb = inlineKeyboard();
    if (linkedRelays.length === 0) {
      msgBuilder.text(i18n.t('manager:relay.none_linked', {}, lang));
    } else {
      const cardRows = linkedRelays.map((r) => ({
        icon: '🔀',
        label: `@${r.username}`,
        value: i18n.t(`core:status.${r.status || 'active'}`, {}, lang),
      }));
      msgBuilder.card(cardRows);

      for (const r of linkedRelays) {
        kb.button(`✏️ ${i18n.t('manager:relay.btn_edit_redirect', {}, lang)} (@${r.username})`, `relay:tpl:${r.botId}:relay_redirect_message`).row();
        kb.button(`🔘 ${i18n.t('manager:relay.btn_edit_btn', {}, lang)}`, `relay:tpl:${r.botId}:relay_button_text`)
          .button(`👋 ${i18n.t('manager:relay.btn_edit_welcome', {}, lang)}`, `relay:tpl:${r.botId}:relay_welcome_message`)
          .row();
        kb.button(`🔓 ${i18n.t('manager:relay.btn_unlink', { username: r.username }, lang)}`, `relay:unlink:${r.botId}`, { style: 'danger' }).row();
      }
    }

    kb.button(i18n.t('manager:relay.btn_create_new', {}, lang), 'relay:create_new', { style: 'primary' })
      .row()
      .button(i18n.t('manager:relay.btn_link_existing', {}, lang), 'relay:pick_existing')
      .row();

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data === 'relay:create_new') {
      const settings = await platformSettingsService.getAll();
      const quota = await getUserBotQuota(ctx.userId, settings);
      if (settings.allowNewBots && quota.canCreate) {
        await kv.set(`pending_bot_role:${ctx.userId}`, { role: 'relay', targetBotId: bot.botId }, { ttl: 600 });
      }
      await ctx.navigation.navigate(ctx.chatId, 'create_bot', { isRelay: true }, ctx);
      return true;
    }

    if (data === 'relay:pick_existing') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'pick_existing' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('relay:assign:')) {
      const relayBotId = Number(data.split(':')[2]);
      if (!relayBotId || relayBotId === Number(bot.botId) || bot.role === 'relay') {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('core:errors.invalid_input', {}, lang),
          show_alert: true,
        });
        return true;
      }
      const targetRelay = await db
        .select()
        .from(managedBots)
        .where(and(eq(managedBots.botId, relayBotId), eq(managedBots.ownerUserId, Number(ctx.userId))))
        .get();
      if (!targetRelay) {
        await api.answerCallbackQuery({
          callback_query_id: callbackQuery.id,
          text: i18n.t('core:errors.unknown_action', {}, lang),
          show_alert: true,
        });
        return true;
      }
      // Detach any existing relays that pointed to this bot to prevent relay chains/loops
      await db
        .update(managedBots)
        .set({ targetBotId: null, updatedAt: new Date() })
        .where(eq(managedBots.targetBotId, relayBotId))
        .run();
      await db
        .update(managedBots)
        .set({ role: 'relay', targetBotId: bot.botId, updatedAt: new Date() })
        .where(and(eq(managedBots.botId, relayBotId), eq(managedBots.ownerUserId, Number(ctx.userId))))
        .run();
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:relay.linked_ok', {}, lang),
        show_alert: true,
      });
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('relay:unlink:')) {
      const relayBotId = Number(data.split(':')[2]);
      await db
        .update(managedBots)
        .set({ targetBotId: null, updatedAt: new Date() })
        .where(and(eq(managedBots.botId, relayBotId), eq(managedBots.ownerUserId, Number(ctx.userId))))
        .run();
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:relay.unlinked_ok', {}, lang),
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('relay:tpl:')) {
      const parts = data.split(':');
      await ctx.navigation.updateState(ctx.chatId, { step: `tpl:${parts[2]}:${parts[3]}` });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    if (data.startsWith('relay:cancel:')) {
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }

    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    if (!this.state.step?.startsWith('tpl:')) return false;
    const text = (message.text || '').trim();
    if (!text) return false;

    const [, relayBotIdStr, field] = this.state.step.split(':');
    if (!Object.prototype.hasOwnProperty.call(RELAY_TEMPLATE_VARS, field)) return false;
    const relayBotId = Number(relayBotIdStr);
    const relayBot = await db
      .select()
      .from(managedBots)
      .where(and(eq(managedBots.botId, relayBotId), eq(managedBots.ownerUserId, Number(ctx.userId))))
      .get();
    if (!relayBot) return false;

    const current = relayBot.settings && typeof relayBot.settings === 'object' ? { ...relayBot.settings } : {};
    current.messages = { ...(current.messages || {}) };
    current.messages[field] = text.toLowerCase() === 'reset' ? '' : text.slice(0, 1500);

    await db
      .update(managedBots)
      .set({ settings: current, updatedAt: new Date() })
      .where(eq(managedBots.botId, relayBotId))
      .run();

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage().text(i18n.t('manager:settings.saved_ok', {}, lang)).build(),
    });
    await ctx.navigation.updateState(ctx.chatId, { step: null });
    await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
    return true;
  }
}
