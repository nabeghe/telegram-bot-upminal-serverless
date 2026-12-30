import { Activity } from '../core/activity/Activity.js';
import { i18n } from '../core/i18n/I18n.js';
import { richMessage, inlineKeyboard } from '../core/ui/RichMessage.js';
import { adminManager } from '../core/auth/AdminManager.js';

export class AdminLaunchActivity extends Activity {
  constructor() {
    super('admin_launch', { showDefaultNav: true });
  }

  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const isAdmin = await adminManager.isAdmin(ctx.userId);
    if (!isAdmin) {
      return {
        ...richMessage().quote(i18n.t('core:errors.unauthorized', {}, lang)).build(),
        keyboard: [],
      };
    }

    const miniAppUrl = String(process.env.MINIAPP_URL || '').trim();
    let validMiniAppUrl = false;
    try {
      const parsed = new URL(miniAppUrl);
      validMiniAppUrl = parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch {}
    if (!validMiniAppUrl) {
      return {
        ...richMessage()
          .header('🛡', i18n.t('admin:title', {}, lang))
          .quote(i18n.t('admin:miniapp_missing', {}, lang), { raw: true })
          .build(),
        keyboard: [],
      };
    }

    const msg = richMessage()
      .header('🛡', i18n.t('admin:title', {}, lang))
      .quote(i18n.t('admin:desc', {}, lang))
      .build();

    const kb = inlineKeyboard()
      .webApp(i18n.t('admin:btn_open_miniapp', {}, lang), miniAppUrl, { style: 'primary' })
      .row();

    return { ...msg, keyboard: kb.buildRows() };
  }
}
