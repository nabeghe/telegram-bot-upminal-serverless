import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';

const HELP_SECTIONS = [
  { id: 'start', icon: '🚀' },
  { id: 'vaults', icon: '🗄' },
  { id: 'uploads', icon: '📁' },
  { id: 'relay', icon: '🔀' },
  { id: 'access', icon: '📢' },
  { id: 'settings', icon: '⚙️' },
];

export class HelpActivity extends Activity {
  constructor() {
    super('help', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const sectionId = this.state.section || null;
    const secIndex = sectionId ? HELP_SECTIONS.findIndex((s) => s.id === sectionId) : -1;

    if (secIndex === -1) {
      const msg = richMessage()
        .header('📖', i18n.t('manager:help.title', {}, lang))
        .quote(i18n.t('manager:help.intro', {}, lang))
        .build();

      const kb = inlineKeyboard();
      for (let i = 0; i < HELP_SECTIONS.length; i += 2) {
        const first = HELP_SECTIONS[i];
        const second = HELP_SECTIONS[i + 1];
        kb.button(
          `${first.icon} ${i18n.t(`manager:help.sec_${first.id}_btn`, {}, lang)}`,
          `help:sec:${first.id}`,
        );
        if (second) {
          kb.button(
            `${second.icon} ${i18n.t(`manager:help.sec_${second.id}_btn`, {}, lang)}`,
            `help:sec:${second.id}`,
          );
        }
        kb.row();
      }

      return { ...msg, keyboard: kb.buildRows() };
    }

    const sec = HELP_SECTIONS[secIndex];
    const msg = richMessage()
      .header(sec.icon, i18n.t(`manager:help.sec_${sec.id}_title`, {}, lang))
      .quote(i18n.t(`manager:help.sec_${sec.id}_body`, {}, lang))
      .build();

    const kb = inlineKeyboard();
    if (secIndex > 0) {
      kb.button(i18n.t('core:nav.prev', {}, lang), `help:sec:${HELP_SECTIONS[secIndex - 1].id}`);
    }
    kb.button(i18n.t('manager:help.btn_index', {}, lang), 'help:index', { style: 'primary' });
    if (secIndex < HELP_SECTIONS.length - 1) {
      kb.button(i18n.t('core:nav.next', {}, lang), `help:sec:${HELP_SECTIONS[secIndex + 1].id}`);
    }
    kb.row();

    return { ...msg, keyboard: kb.buildRows() };
  }

  async onCallback(callbackQuery, ctx) {
    const data = callbackQuery.data || '';
    if (data === 'help:index') {
      await ctx.navigation.updateState(ctx.chatId, { section: null });
      await ctx.navigation.rerender(ctx.chatId, ctx);
      return true;
    }
    if (data.startsWith('help:sec:')) {
      const id = data.split(':')[2];
      if (HELP_SECTIONS.some((s) => s.id === id)) {
        await ctx.navigation.updateState(ctx.chatId, { section: id });
        await ctx.navigation.rerender(ctx.chatId, ctx);
        return true;
      }
    }
    return false;
  }
}
