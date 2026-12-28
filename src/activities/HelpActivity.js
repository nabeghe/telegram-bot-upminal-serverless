import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage } from '../core/ui/RichMessage.js';

export class HelpActivity extends Activity {
  constructor() {
    super('help', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const msg = richMessage()
      .header('📖', i18n.t('manager:help.title', {}, lang))
      .quote(i18n.t('manager:help.body', {}, lang), { expandable: true })
      .build();

    return { ...msg, keyboard: [] };
  }
}
