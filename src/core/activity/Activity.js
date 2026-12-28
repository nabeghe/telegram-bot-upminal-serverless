import { i18n } from '../i18n/I18n.js';
import { richMessage } from '../ui/RichMessage.js';

/**
 * Base Android-like Activity / Scene for the Manager Bot.
 */
export class Activity {
  constructor(slug, options = {}) {
    this.slug = slug;
    this.showDefaultNav = options.showDefaultNav ?? true;
    this.state = {};
  }

  setState(partial = {}) {
    this.state = { ...this.state, ...partial };
  }

  async onCreate(intent, _ctx) {
    this.state = { ...(intent.params || {}) };
  }

  async onStart(_ctx) {}
  async onResume(_ctx) {}
  async onPause(_ctx) {}
  async onDestroy(_ctx) {}

  /**
   * Handle incoming text/media messages while this activity is active.
   * @returns {Promise<boolean>} true if consumed
   */
  async onMessage(_message, _ctx) {
    return false;
  }

  /**
   * Handle inline keyboard callbacks while this activity is active.
   * @returns {Promise<boolean>} true if consumed
   */
  async onCallback(_callbackQuery, _ctx) {
    return false;
  }

  /**
   * Render Rich Message + Inline/Reply Keyboard.
   * @returns {Promise<{ text: string, parse_mode?: string, link_preview_options?: object, keyboard?: Array<Array<object>>, replyMarkup?: object }>}
   */
  async render(ctx) {
    const lang = ctx.lang || 'fa';
    const msg = richMessage().header('📱', this.slug).build();
    return {
      ...msg,
      keyboard: this.showDefaultNav ? this.getNavButtons(ctx) : [],
      lang,
    };
  }

  getNavButtons(ctx) {
    const lang = ctx.lang || 'fa';
    return [
      [
        { text: i18n.t('core:nav.back', {}, lang), callback_data: 'nav:back' },
        { text: i18n.t('core:nav.home', {}, lang), callback_data: 'nav:home' },
      ],
    ];
  }
}
