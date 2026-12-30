import { describe, it, expect } from 'vitest';
import { computeReorderUpdates, nextSortOrder } from '../src/utils/sortOrder.js';

describe('sortOrder utilities', () => {
  it('moves an item up and normalizes legacy all-zero sortOrder values', () => {
    const rows = [
      { id: 10, sortOrder: 0 },
      { id: 20, sortOrder: 0 },
      { id: 30, sortOrder: 0 },
    ];
    const res = computeReorderUpdates(rows, 20, 'up');
    expect(res.moved).toBe(true);
    expect(res.ordered.map((r) => [r.id, r.sortOrder])).toEqual([
      [20, 0],
      [10, 1],
      [30, 2],
    ]);
    expect(res.updates).toEqual([
      { id: 10, sortOrder: 1 },
      { id: 30, sortOrder: 2 },
    ]);
  });

  it('moves an item down and swaps sortOrder cleanly', () => {
    const rows = [
      { id: 1, sortOrder: 0 },
      { id: 2, sortOrder: 1 },
      { id: 3, sortOrder: 2 },
    ];
    const res = computeReorderUpdates(rows, 1, 'down');
    expect(res.moved).toBe(true);
    expect(res.ordered.map((r) => [r.id, r.sortOrder])).toEqual([
      [2, 0],
      [1, 1],
      [3, 2],
    ]);
    expect(res.updates).toEqual([
      { id: 2, sortOrder: 0 },
      { id: 1, sortOrder: 1 },
    ]);
  });

  it('returns moved=false at boundaries or for unknown ids', () => {
    const rows = [
      { id: 1, sortOrder: 0 },
      { id: 2, sortOrder: 1 },
    ];
    expect(computeReorderUpdates(rows, 1, 'up').moved).toBe(false);
    expect(computeReorderUpdates(rows, 2, 'down').moved).toBe(false);
    expect(computeReorderUpdates(rows, 999, 'up').moved).toBe(false);
    expect(computeReorderUpdates([{ id: 1, sortOrder: 0 }], 1, 'up').moved).toBe(false);
  });

  it('computes nextSortOrder to append at the end', () => {
    expect(nextSortOrder([])).toBe(0);
    expect(nextSortOrder([{ sortOrder: 0 }, { sortOrder: 0 }])).toBe(1);
    expect(nextSortOrder([{ sortOrder: 2 }, { sortOrder: 7 }, { sortOrder: 4 }])).toBe(8);
  });
});
