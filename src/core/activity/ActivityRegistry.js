/**
 * Registry mapping activity slugs to factory functions.
 */
export class ActivityRegistry {
  constructor() {
    this._factories = new Map();
  }

  register(slug, factory) {
    this._factories.set(slug, factory);
  }

  has(slug) {
    return this._factories.has(slug);
  }

  create(slug) {
    const factory = this._factories.get(slug);
    return factory ? factory() : null;
  }

  list() {
    return Array.from(this._factories.keys());
  }
}

export const activityRegistry = new ActivityRegistry();
