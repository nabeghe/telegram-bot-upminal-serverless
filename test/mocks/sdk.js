import { vi } from 'vitest';

export class EndpointError extends Error {
  constructor(description, parameters = {}) {
    super(description);
    this.name = 'EndpointError';
    this.description = description;
    this.parameters = parameters;
  }
}

export class BotApiError extends Error {
  constructor(description, code = 400, parameters = {}) {
    super(description);
    this.name = 'BotApiError';
    this.code = code;
    this.description = description;
    this.parameters = parameters;
  }
}

export class TaskError extends Error {}

export const db = {
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  $count: vi.fn(async () => 0),
  get: vi.fn(async () => null),
  all: vi.fn(async () => []),
  run: vi.fn(async () => ({ rowsAffected: 0 })),
};

export const api = new Proxy(
  {},
  {
    get(target, prop) {
      if (!(prop in target)) {
        target[prop] = vi.fn(async () => ({ ok: true, method: String(prop) }));
      }
      return target[prop];
    },
  },
);

export const fetch = vi.fn(async () => ({
  ok: true,
  status: 200,
  json: async () => ({ ok: true, result: {} }),
}));

export const kv = {
  get: vi.fn(async () => null),
  set: vi.fn(async () => true),
  add: vi.fn(async () => true),
  delete: vi.fn(async () => true),
};

export const cache = {
  get: vi.fn(async () => null),
  set: vi.fn(async () => true),
  add: vi.fn(async () => true),
  delete: vi.fn(async () => true),
};

export const tasks = {
  enqueue: vi.fn(async () => undefined),
};
