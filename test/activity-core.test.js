import { describe, it, expect } from 'vitest';
import { Intent } from '../src/core/activity/Intent.js';
import { Activity } from '../src/core/activity/Activity.js';
import { ActivityRegistry } from '../src/core/activity/ActivityRegistry.js';

describe('Activity & Intent Core', () => {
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
});
