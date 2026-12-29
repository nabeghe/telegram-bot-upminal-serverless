import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { userSessions } from '../../../tgcloud/schema.js';
import { activityRegistry } from './ActivityRegistry.js';
import { Intent } from './Intent.js';

const MAX_STACK_DEPTH = 15;

/**
 * Android-like Back-Stack Navigation Manager for the Manager Bot.
 * Persists active activity, state, and back stack in `user_sessions`.
 */
export class NavigationManager {
  async getSession(chatId) {
    const row = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.chatId, chatId))
      .get();

    if (!row) {
      return {
        chatId,
        currentActivity: 'home',
        stack: [],
        state: {},
        lastMenuMessageId: null,
      };
    }

    return {
      chatId: row.chatId,
      currentActivity: row.currentActivity || 'home',
      stack: Array.isArray(row.stack) ? row.stack : [],
      state: row.state && typeof row.state === 'object' ? row.state : {},
      lastMenuMessageId: row.lastMenuMessageId || null,
    };
  }

  async saveSession(session) {
    const trimmedStack = Array.isArray(session.stack)
      ? session.stack.slice(-MAX_STACK_DEPTH)
      : [];

    await db
      .insert(userSessions)
      .values({
        chatId: session.chatId,
        currentActivity: session.currentActivity,
        stack: trimmedStack,
        state: session.state || {},
        lastMenuMessageId: session.lastMenuMessageId || null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userSessions.chatId,
        set: {
          currentActivity: session.currentActivity,
          stack: trimmedStack,
          state: session.state || {},
          lastMenuMessageId: session.lastMenuMessageId || null,
          updatedAt: new Date(),
        },
      })
      .run();
  }

  async getActiveActivity(chatId) {
    const session = await this.getSession(chatId);
    const activity = activityRegistry.create(session.currentActivity) || activityRegistry.create('home');
    if (!activity) return { session, activity: null };
    activity.setState(session.state || {});
    return { session, activity };
  }

  async updateState(chatId, newState) {
    const session = await this.getSession(chatId);
    session.state = { ...(session.state || {}), ...newState };
    await this.saveSession(session);
    return session;
  }

  /**
   * Launch an Activity by slug with optional params & Intent flags.
   */
  async navigate(chatId, slug, params = {}, ctx = {}, options = {}) {
    const session = await this.getSession(chatId);
    const flags = options.flags || 0;
    const callerSlug = session.currentActivity;

    // Pause current activity if present
    if (callerSlug && activityRegistry.has(callerSlug)) {
      const prev = activityRegistry.create(callerSlug);
      prev.setState(session.state || {});
      await prev.onPause(ctx);
    }

    let stack = [...session.stack];
    if (flags & Intent.FLAG_NEW_TASK) {
      stack = [];
    } else if (flags & Intent.FLAG_CLEAR_TOP) {
      const idx = stack.findIndex((item) => item.slug === slug);
      if (idx !== -1) {
        stack = stack.slice(0, idx);
      }
    } else if (!(flags & Intent.FLAG_REPLACE_CURRENT) && callerSlug && callerSlug !== slug) {
      stack.push({ slug: callerSlug, state: session.state || {} });
    }

    const activity = activityRegistry.create(slug);
    if (!activity) {
      throw new Error(`Activity not registered: ${slug}`);
    }

    const intent = new Intent(slug, params, { callerSlug, flags, action: options.action });
    await activity.onCreate(intent, ctx);
    await activity.onStart(ctx);

    const nextSession = {
      ...session,
      currentActivity: slug,
      stack,
      state: activity.state || {},
    };
    await this.saveSession(nextSession);

    return this.renderActivity(chatId, activity, nextSession, ctx, {
      editMessageId: options.editMessageId ?? (ctx.editMessageId || null),
      forceNewMessage: options.forceNewMessage ?? false,
      deletePreviousMenu: options.deletePreviousMenu ?? true,
    });
  }

  async goBack(chatId, ctx = {}) {
    const session = await this.getSession(chatId);
    const current = activityRegistry.create(session.currentActivity);
    if (current) {
      current.setState(session.state || {});
      await current.onDestroy(ctx);
    }

    const stack = [...session.stack];
    const previous = stack.pop();
    if (!previous) {
      return this.goHome(chatId, ctx);
    }

    const activity = activityRegistry.create(previous.slug) || activityRegistry.create('home');
    activity.setState(previous.state || {});
    await activity.onResume(ctx);

    const nextSession = {
      ...session,
      currentActivity: activity.slug,
      stack,
      state: activity.state || {},
    };
    await this.saveSession(nextSession);

    return this.renderActivity(chatId, activity, nextSession, ctx, {
      editMessageId: ctx.editMessageId || null,
    });
  }

  async goHome(chatId, ctx = {}, options = {}) {
    return this.navigate(chatId, 'home', {}, ctx, {
      flags: Intent.FLAG_NEW_TASK,
      editMessageId: options.editMessageId ?? ctx.editMessageId,
      forceNewMessage: options.forceNewMessage ?? false,
      deletePreviousMenu: options.deletePreviousMenu ?? true,
    });
  }

  async rerender(chatId, ctx = {}, options = {}) {
    const { session, activity } = await this.getActiveActivity(chatId);
    if (!activity) return null;
    return this.renderActivity(chatId, activity, session, ctx, {
      editMessageId: options.editMessageId ?? ctx.editMessageId ?? null,
      forceNewMessage: options.forceNewMessage ?? false,
      deletePreviousMenu: options.deletePreviousMenu ?? true,
    });
  }

  async _deletePreviousMenu(chatId, previousMenuMessageId, currentMessageId) {
    if (!previousMenuMessageId || previousMenuMessageId === currentMessageId) return;
    try {
      await api.deleteMessage({
        chat_id: chatId,
        message_id: previousMenuMessageId,
      });
    } catch {
      // Ignore if already deleted by user or older than Telegram's 48h delete window
    }
  }

  async renderActivity(chatId, activity, session, ctx = {}, options = {}) {
    const rendered = await activity.render(ctx);
    if (!rendered || !rendered.text) return null;

    let replyMarkup = rendered.replyMarkup;
    if (!replyMarkup) {
      const rows = Array.isArray(rendered.keyboard) ? [...rendered.keyboard] : [];
      if (activity.showDefaultNav) {
        rows.push(...activity.getNavButtons(ctx));
      }
      if (rows.length > 0) {
        replyMarkup = { inline_keyboard: rows };
      }
    }

    const isInlineMarkup = !replyMarkup || 'inline_keyboard' in replyMarkup;
    const targetEditId = !options.forceNewMessage && isInlineMarkup
      ? (options.editMessageId || null)
      : null;
    const previousMenuMessageId = session.lastMenuMessageId || null;
    const shouldDeletePrevious = options.deletePreviousMenu !== false;

    const basePayload = {
      chat_id: chatId,
      text: rendered.text,
      parse_mode: rendered.parse_mode || 'HTML',
      link_preview_options: rendered.link_preview_options || { is_disabled: true },
    };
    if (replyMarkup) {
      basePayload.reply_markup = replyMarkup;
    }

    if (targetEditId) {
      try {
        await api.editMessageText({
          ...basePayload,
          message_id: targetEditId,
        });
        if (session.lastMenuMessageId !== targetEditId) {
          session.lastMenuMessageId = targetEditId;
          await this.saveSession(session);
          if (shouldDeletePrevious) {
            await this._deletePreviousMenu(chatId, previousMenuMessageId, targetEditId);
          }
        }
        return targetEditId;
      } catch (err) {
        const desc = String(err?.description || '');
        if (desc.includes('message is not modified')) {
          if (session.lastMenuMessageId !== targetEditId) {
            session.lastMenuMessageId = targetEditId;
            await this.saveSession(session);
          }
          return targetEditId;
        }
        // Fallback to sending a fresh message if editing fails
      }
    }

    const sent = await api.sendMessage(basePayload);
    const newMessageId = sent?.message_id || null;

    if (newMessageId) {
      session.lastMenuMessageId = isInlineMarkup ? newMessageId : null;
      await this.saveSession(session);
    }

    if (shouldDeletePrevious) {
      await this._deletePreviousMenu(chatId, previousMenuMessageId, newMessageId);
    }

    return newMessageId;
  }
}

export const navigationManager = new NavigationManager();
