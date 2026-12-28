/**
 * Android-like Intent passed when navigating between Activities.
 */
export class Intent {
  static FLAG_CLEAR_TOP = 1;
  static FLAG_REPLACE_CURRENT = 2;
  static FLAG_NEW_TASK = 4;

  constructor(targetSlug, params = {}, options = {}) {
    this.targetSlug = targetSlug;
    this.params = params || {};
    this.action = options.action || 'MAIN';
    this.callerSlug = options.callerSlug || '';
    this.flags = options.flags || 0;
  }
}
