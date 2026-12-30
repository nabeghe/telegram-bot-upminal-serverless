import { db, api } from 'sdk';
import { eq, and, asc } from 'sdk/db';
import { managedBots, botVaultChannels, userVaults } from '../../tgcloud/schema.js';
import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard, escapeHtml } from '../core/ui/RichMessage.js';
import { BotApiClient } from '../core/telegram/BotApiClient.js';
import { platformSettingsService } from '../core/settings/PlatformSettings.js';
import {
  upsertUserVault,
  countTransferableFilesForBot,
  transferFilesToBot,
} from '../services/ManagedBotService.js';

function buildAddAdminChannelUrl(username) {
  return `https://t.me/${username}?startchannel=true&admin=post_messages+edit_messages+delete_messages`;
}

async function verifyBotInChannel(client, botId, targetChat) {
  const chatInfo = await client.getChat({ chat_id: targetChat });
  const resolvedId = Number(chatInfo.id);
  const title = chatInfo.title || chatInfo.username || String(resolvedId);

  const member = await client.getChatMember({ chat_id: resolvedId, user_id: Number(botId) });
  const status = member?.status || 'left';
  if (status !== 'administrator' && status !== 'creator') {
    return { ok: false, reason: 'not_admin', title, resolvedId };
  }
  if (chatInfo.type === 'channel' && member.can_post_messages === false) {
    return { ok: false, reason: 'no_post_perm', title, resolvedId };
  }

  return { ok: true, title, resolvedId };
}

export class BotVaultsActivity extends Activity {
  constructor() {
    super('bot_vaults', { showDefaultNav: true });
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

    const addAdminUrl = buildAddAdminChannelUrl(bot.username);

    if (this.state.step === 'ask_chat') {
      const msg = richMessage()
        .header('🗄', i18n.t('manager:vaults.title', { username: bot.username }, lang))
        .quote(i18n.t('manager:vaults.ask_chat', { username: bot.username }, lang), { raw: true })
        .build();

      const kb = inlineKeyboard()
        .url(i18n.t('manager:vaults.btn_direct_admin', { username: bot.username }, lang), addAdminUrl, { style: 'success' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'vault:cancel', { style: 'danger' })
        .row();

      return { ...msg, keyboard: kb.buildRows() };
    }

    if (this.state.step === 'pick_library') {
      const attached = await db
        .select({ chatId: botVaultChannels.chatId })
        .from(botVaultChannels)
        .where(eq(botVaultChannels.botId, bot.botId))
        .all();
      const attachedSet = new Set(attached.map((x) => Number(x.chatId)));

      const library = await db
        .select()
        .from(userVaults)
        .where(eq(userVaults.ownerUserId, Number(ctx.userId)))
        .all();
      const available = library.filter((v) => !attachedSet.has(Number(v.chatId)));

      const msgBuilder = richMessage()
        .header('🔗', i18n.t('manager:vaults.btn_attach_existing', {}, lang))
        .quote(i18n.t('manager:vaults.attach_existing_desc', { username: bot.username }, lang));

      const kb = inlineKeyboard();
      if (available.length === 0) {
        msgBuilder.text(i18n.t('manager:vaults.no_unattached_vaults', {}, lang));
      } else {
        for (const v of available) {
          kb.button(`🗄 ${v.title || v.chatId}`, `vault:attach:${v.id}`, { style: 'primary' }).row();
        }
      }
      kb.url(i18n.t('manager:vaults.btn_direct_admin', { username: bot.username }, lang), addAdminUrl, { style: 'success' })
        .row()
        .button(i18n.t('core:nav.cancel', {}, lang), 'vault:cancel')
        .row();
      return { ...msgBuilder.build(), keyboard: kb.buildRows() };
    }

    const settings = await platformSettingsService.getAll();
    const maxVaults = Number(settings.maxVaultsPerBot || 5);
    const vaults = await db
      .select()
      .from(botVaultChannels)
      .where(eq(botVaultChannels.botId, bot.botId))
      .orderBy(asc(botVaultChannels.sortOrder), asc(botVaultChannels.id))
      .all();

    const transferableCount = vaults.length > 0
      ? await countTransferableFilesForBot(ctx.userId, bot.botId)
      : 0;

    if (this.state.confirmDeleteId) {
      const target = vaults.find((v) => Number(v.id) === Number(this.state.confirmDeleteId));
      if (target) {
        const confirmKb = inlineKeyboard()
          .button(i18n.t('core:nav.confirm', {}, lang), `vault:del_ok:${target.id}`, { style: 'danger' })
          .button(i18n.t('core:nav.cancel', {}, lang), 'vault:del_cancel')
          .row();
        return {
          ...richMessage()
            .header('⚠️', i18n.t('manager:vaults.title', { username: bot.username }, lang))
            .quote(`${target.title || target.chatId} (${target.chatId})`)
            .build(),
          keyboard: confirmKb.buildRows(),
        };
      }
    }

    const msgBuilder = richMessage()
      .header('🗄', i18n.t('manager:vaults.title', { username: bot.username }, lang))
      .text(i18n.t('manager:vaults.desc', { count: vaults.length, max: maxVaults }, lang));

    const kb = inlineKeyboard();
    if (vaults.length === 0) {
      msgBuilder.quote(i18n.t('manager:vaults.empty', { username: bot.username }, lang));
    } else {
      vaults.forEach((v, idx) => {
        const badge = v.isActive ? '🟢' : '⚪️';
        kb.button(`${badge} #${idx + 1} ${v.title || v.chatId}`, `vault:toggle:${v.id}`)
          .button('🗑', `vault:del:${v.id}`, { style: 'danger' })
          .row();
      });
    }

    kb.url(i18n.t('manager:vaults.btn_direct_admin', { username: bot.username }, lang), addAdminUrl, { style: 'success' })
      .row()
      .button(i18n.t('manager:vaults.btn_add', {}, lang), 'vault:add', { style: 'primary' })
      .row()
      .button(i18n.t('manager:vaults.btn_attach_existing', {}, lang), 'vault:pick_library')
      .row();

    if (transferableCount > 0) {
      kb.button(
        i18n.t('manager:vaults.btn_transfer_files', { count: transferableCount }, lang),
        'vault:transfer_files',
        { style: 'success' },
      ).row();
    }

    if (vaults.length > 0) {
      kb.button(i18n.t('manager:vaults.btn_check_all', {}, lang), 'vault:check_all').row();
    }

    return { ...msgBuilder.build(), keyboard: kb.buildRows() };
  }

  async _attachVerifiedVault(ctx, bot, targetChat, lang) {
    const settings = await platformSettingsService.getAll();
    const maxVaults = Number(settings.maxVaultsPerBot || 5);
    const existingCount = await db.$count(botVaultChannels, eq(botVaultChannels.botId, bot.botId));

    const client = new BotApiClient(bot.token);
    const check = await verifyBotInChannel(client, bot.botId, targetChat);

    if (!check.ok) {
      const errKey = check.reason === 'no_post_perm' ? 'manager:vaults.no_post_perm' : 'manager:vaults.not_admin';
      await api.sendMessage({
        chat_id: ctx.chatId,
        ...richMessage()
          .quote(i18n.t(errKey, { username: bot.username, title: escapeHtml(check.title || '') }, lang), { raw: true })
          .build(),
      });
      return false;
    }

    const existing = await db
      .select()
      .from(botVaultChannels)
      .where(and(eq(botVaultChannels.botId, bot.botId), eq(botVaultChannels.chatId, check.resolvedId)))
      .get();

    if (!existing && existingCount >= maxVaults) {
      await api.sendMessage({
        chat_id: ctx.chatId,
        ...richMessage().quote(i18n.t('manager:vaults.limit_reached', { max: maxVaults }, lang)).build(),
      });
      return false;
    }

    // Always persist in independent user-owned vault library (`user_vaults`)
    const userVault = await upsertUserVault({
      ownerUserId: ctx.userId,
      chatId: check.resolvedId,
      title: check.title,
    });

    const order = existing ? existing.sortOrder + 1 : existingCount + 1;
    if (existing) {
      await db
        .update(botVaultChannels)
        .set({ title: check.title, isActive: true, userVaultId: userVault?.id || existing.userVaultId })
        .where(eq(botVaultChannels.id, existing.id))
        .run();
    } else {
      await db
        .insert(botVaultChannels)
        .values({
          botId: bot.botId,
          userVaultId: userVault?.id || null,
          chatId: check.resolvedId,
          title: check.title,
          isActive: true,
          sortOrder: existingCount,
        })
        .run();
    }

    await api.sendMessage({
      chat_id: ctx.chatId,
      ...richMessage()
        .text(i18n.t('manager:vaults.added_ok', { title: check.title, order }, lang))
        .build(),
    });
    return true;
  }

  async onCallback(callbackQuery, ctx) {
    const lang = ctx.lang || 'fa';
    const data = callbackQuery.data || '';
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    if (data === 'vault:add') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'ask_chat' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'vault:pick_library') {
      await ctx.navigation.updateState(ctx.chatId, { step: 'pick_library' });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'vault:cancel') {
      await ctx.navigation.updateState(ctx.chatId, { step: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('vault:attach:')) {
      const uvId = Number(data.split(':')[2]);
      const uv = await db
        .select()
        .from(userVaults)
        .where(and(eq(userVaults.id, uvId), eq(userVaults.ownerUserId, Number(ctx.userId))))
        .get();
      if (uv) {
        try {
          const ok = await this._attachVerifiedVault(ctx, bot, uv.chatId, lang);
          if (ok) {
            await ctx.navigation.updateState(ctx.chatId, { step: null });
            await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
          }
        } catch (err) {
          await api.sendMessage({
            chat_id: ctx.chatId,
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
      }
      return true;
    }
    if (data === 'vault:transfer_files') {
      const count = await transferFilesToBot(ctx.userId, bot.botId);
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:vaults.transferred_ok', { count }, lang),
        show_alert: true,
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'vault:check_all') {
      const vaults = await db
        .select()
        .from(botVaultChannels)
        .where(eq(botVaultChannels.botId, bot.botId))
        .all();
      const client = new BotApiClient(bot.token);
      let okCount = 0;
      let failCount = 0;
      for (const v of vaults) {
        try {
          const check = await verifyBotInChannel(client, bot.botId, v.chatId);
          if (check.ok) {
            okCount++;
            if (check.title !== v.title) {
              await db.update(botVaultChannels).set({ title: check.title }).where(eq(botVaultChannels.id, v.id)).run();
            }
          } else {
            failCount++;
          }
        } catch {
          failCount++;
        }
      }
      await api.answerCallbackQuery({
        callback_query_id: callbackQuery.id,
        text: i18n.t('manager:vaults.check_summary', { ok: okCount, fail: failCount }, lang),
        show_alert: true,
      });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('vault:toggle:')) {
      const id = Number(data.split(':')[2]);
      const row = await db
        .select()
        .from(botVaultChannels)
        .where(and(eq(botVaultChannels.id, id), eq(botVaultChannels.botId, bot.botId)))
        .get();
      if (row) {
        await db.update(botVaultChannels).set({ isActive: !row.isActive }).where(eq(botVaultChannels.id, id)).run();
      }
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data === 'vault:del_cancel') {
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('vault:del_ok:')) {
      const id = Number(data.split(':')[2]);
      await db
        .delete(botVaultChannels)
        .where(and(eq(botVaultChannels.id, id), eq(botVaultChannels.botId, bot.botId)))
        .run();
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('vault:del:')) {
      const id = Number(data.split(':')[2]);
      await ctx.navigation.updateState(ctx.chatId, { confirmDeleteId: id });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    return false;
  }

  async onMessage(message, ctx) {
    const lang = ctx.lang || 'fa';
    if (this.state.step !== 'ask_chat') return false;
    const bot = await this._loadBot(ctx);
    if (!bot) return false;

    const forwardedChatId = message.forward_origin?.chat?.id || message.forward_from_chat?.id;
    const rawTarget = forwardedChatId ? String(forwardedChatId) : (message.text || '').trim();
    if (!rawTarget) return false;

    try {
      const ok = await this._attachVerifiedVault(ctx, bot, rawTarget, lang);
      if (ok) {
        await ctx.navigation.updateState(ctx.chatId, { step: null });
        await ctx.navigation.rerender(ctx.chatId, ctx, { forceNewMessage: true });
      }
    } catch (err) {
      await api.sendMessage({
        chat_id: ctx.chatId,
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
}
