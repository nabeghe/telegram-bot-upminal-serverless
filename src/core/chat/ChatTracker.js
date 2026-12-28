import { db } from 'sdk';
import { eq } from 'sdk/db';
import { chats } from '../../../tgcloud/schema.js';
import { normalizeLang } from '../i18n/I18n.js';

const DEFAULT_LANG = normalizeLang(process.env.DEFAULT_LANG || 'fa', 'fa');

export class ChatTracker {
  /**
   * Upsert Manager Bot user/chat metadata on every incoming update.
   * Preserves user-chosen language preference once stored.
   */
  async trackUpdate(update) {
    let chat = null;
    let user = null;

    if (update.message) {
      chat = update.message.chat;
      user = update.message.from;
    } else if (update.callback_query) {
      chat = update.callback_query.message?.chat || { id: update.callback_query.from.id, type: 'private' };
      user = update.callback_query.from;
    } else if (update.my_chat_member) {
      chat = update.my_chat_member.chat;
      user = update.my_chat_member.from;
    } else if (update.managed_bot) {
      user = update.managed_bot.user;
      chat = user ? { id: user.id, type: 'private' } : null;
    }

    if (!chat || !chat.id) {
      return { chatId: 0, userId: 0, lang: DEFAULT_LANG, status: 'active', isBanned: false };
    }

    const chatId = Number(chat.id);
    const userId = Number(user?.id || chatId);
    const type = chat.type || 'private';
    const isPrivate = type === 'private';

    const username = isPrivate ? (user?.username || chat.username || null) : (chat.username || null);
    const firstName = isPrivate ? (user?.first_name || chat.first_name || null) : null;
    const lastName = isPrivate ? (user?.last_name || chat.last_name || null) : null;
    const title = isPrivate ? null : (chat.title || null);
    const detectedLang = isPrivate ? normalizeLang(user?.language_code, DEFAULT_LANG) : DEFAULT_LANG;

    const existing = await db.select().from(chats).where(eq(chats.chatId, chatId)).get();
    if (existing) {
      const lang = normalizeLang(existing.languageCode, detectedLang);
      const now = Date.now();
      const lastActive = existing.lastActiveAt ? new Date(existing.lastActiveAt).getTime() : 0;
      const changed =
        existing.username !== username ||
        existing.firstName !== firstName ||
        existing.lastName !== lastName ||
        existing.title !== title ||
        existing.status !== 'active';

      if (changed || now - lastActive > 60000) {
        await db
          .update(chats)
          .set({
            username,
            firstName,
            lastName,
            title,
            status: 'active',
            lastActiveAt: new Date(now),
            updatedAt: new Date(now),
          })
          .where(eq(chats.chatId, chatId))
          .run();
      }

      return {
        chatId,
        userId,
        lang,
        status: 'active',
        isBanned: Boolean(existing.isBanned),
      };
    }

    await db
      .insert(chats)
      .values({
        chatId,
        type,
        username,
        firstName,
        lastName,
        title,
        languageCode: detectedLang,
        status: 'active',
        isBanned: false,
        lastActiveAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: chats.chatId })
      .run();

    return {
      chatId,
      userId,
      lang: detectedLang,
      status: 'active',
      isBanned: false,
    };
  }

  async setLanguage(chatId, lang) {
    const norm = normalizeLang(lang, DEFAULT_LANG);
    await db
      .update(chats)
      .set({ languageCode: norm, updatedAt: new Date() })
      .where(eq(chats.chatId, Number(chatId)))
      .run();
    return norm;
  }

  async markBlocked(chatId, status = 'blocked') {
    await db
      .update(chats)
      .set({ status, updatedAt: new Date() })
      .where(eq(chats.chatId, Number(chatId)))
      .run();
  }

  async handleMyChatMember(payload) {
    const chat = payload?.chat;
    if (!chat?.id) return null;
    const newStatus = payload?.new_chat_member?.status;

    let botStatus = 'active';
    if (newStatus === 'kicked') botStatus = 'blocked';
    else if (newStatus === 'left') botStatus = 'left';

    const user = payload?.from;
    const isPrivate = chat.type === 'private';

    await db
      .insert(chats)
      .values({
        chatId: Number(chat.id),
        type: chat.type || 'private',
        username: isPrivate ? (user?.username || chat.username || null) : (chat.username || null),
        firstName: isPrivate ? (user?.first_name || chat.first_name || null) : null,
        lastName: isPrivate ? (user?.last_name || chat.last_name || null) : null,
        title: isPrivate ? null : (chat.title || null),
        status: botStatus,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: chats.chatId,
        set: {
          status: botStatus,
          updatedAt: new Date(),
        },
      })
      .run();

    return { chatId: Number(chat.id), status: botStatus };
  }
}

export const chatTracker = new ChatTracker();
