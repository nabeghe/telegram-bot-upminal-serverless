import { describe, it, expect, vi, beforeEach } from 'vitest';
import { api } from 'sdk';
import { Intent } from '../src/core/activity/Intent.js';
import { Activity } from '../src/core/activity/Activity.js';
import { ActivityRegistry } from '../src/core/activity/ActivityRegistry.js';
import { NavigationManager } from '../src/core/activity/NavigationManager.js';

describe('Activity & Intent Core', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('constructs Intents with params and flags', () => {
    const intent = new Intent('bot_detail', { botId: 99 }, {
      callerSlug: 'bot_list',
      flags: Intent.FLAG_CLEAR_TOP,
    });
    expect(intent.targetSlug).toBe('bot_detail');
    expect(intent.params).toEqual({ botId: 99 });
    expect(intent.callerSlug).toBe('bot_list');
    expect(intent.flags).toBe(Intent.FLAG_CLEAR_TOP);
  });

  it('registers and instantiates activities cleanly', async () => {
    const reg = new ActivityRegistry();
    reg.register('sample', () => new Activity('sample'));
    expect(reg.has('sample')).toBe(true);

    const act = reg.create('sample');
    await act.onCreate(new Intent('sample', { page: 2 }), {});
    expect(act.state).toEqual({ page: 2 });

    const rendered = await act.render({ lang: 'en' });
    expect(rendered.parse_mode).toBe('HTML');
    expect(rendered.keyboard[0]).toHaveLength(2);
  });

  it('deletes the previous menu message when sending a fresh menu', async () => {
    const nav = new NavigationManager();
    nav.saveSession = vi.fn(async () => {});
    api.sendMessage = vi.fn(async () => ({ message_id: 205 }));
    api.deleteMessage = vi.fn(async () => true);

    const act = new Activity('home');
    const session = {
      chatId: 123,
      currentActivity: 'home',
      stack: [],
      state: {},
      lastMenuMessageId: 199,
    };

    const msgId = await nav.renderActivity(123, act, session, { lang: 'fa' }, { forceNewMessage: true });

    expect(msgId).toBe(205);
    expect(session.lastMenuMessageId).toBe(205);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.deleteMessage).toHaveBeenCalledWith({ chat_id: 123, message_id: 199 });
  });

  it('ignores deleteMessage errors if previous menu is already gone or expired', async () => {
    const nav = new NavigationManager();
    nav.saveSession = vi.fn(async () => {});
    api.sendMessage = vi.fn(async () => ({ message_id: 210 }));
    api.deleteMessage = vi.fn(async () => {
      throw new Error('Bad Request: message to delete not found');
    });

    const act = new Activity('home');
    const session = {
      chatId: 123,
      currentActivity: 'home',
      stack: [],
      state: {},
      lastMenuMessageId: 150,
    };

    const msgId = await nav.renderActivity(123, act, session, { lang: 'fa' }, { forceNewMessage: true });

    expect(msgId).toBe(210);
    expect(session.lastMenuMessageId).toBe(210);
    expect(api.deleteMessage).toHaveBeenCalledWith({ chat_id: 123, message_id: 150 });
  });

  it('does not delete when editing the active menu in place, and deletes stale menu when editing another card', async () => {
    const nav = new NavigationManager();
    nav.saveSession = vi.fn(async () => {});
    api.editMessageText = vi.fn(async () => true);
    api.deleteMessage = vi.fn(async () => true);

    const act = new Activity('home');
    const session = {
      chatId: 123,
      currentActivity: 'home',
      stack: [],
      state: {},
      lastMenuMessageId: 300,
    };

    // Editing the same active menu -> no deleteMessage call
    await nav.renderActivity(123, act, session, { lang: 'fa' }, { editMessageId: 300 });
    expect(api.deleteMessage).not.toHaveBeenCalled();

    // Editing a different card (e.g. bot created notification) -> syncs lastMenuMessageId and deletes old menu 300
    await nav.renderActivity(123, act, session, { lang: 'fa' }, { editMessageId: 350 });
    expect(session.lastMenuMessageId).toBe(350);
    expect(api.deleteMessage).toHaveBeenCalledWith({ chat_id: 123, message_id: 300 });
  });
});
