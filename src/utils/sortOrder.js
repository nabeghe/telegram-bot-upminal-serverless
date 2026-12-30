/**
 * Deterministic list reordering helper for tables with an integer `sortOrder` column.
 * Normalizes order to 0..n-1 so rows that previously shared `sortOrder = 0`
 * can always be moved cleanly up or down.
 *
 * @template {{ id: number, sortOrder?: number | null }} T
 * @param {T[]} rows - Rows already sorted by `(sortOrder ASC, id ASC)`.
 * @param {number} targetId - The ID of the row to move.
 * @param {'up' | 'down'} direction - Movement direction.
 * @returns {{ moved: boolean, ordered: T[], updates: Array<{ id: number, sortOrder: number }> }}
 */
export function computeReorderUpdates(rows, targetId, direction) {
  if (!Array.isArray(rows) || rows.length < 2) {
    return { moved: false, ordered: Array.isArray(rows) ? [...rows] : [], updates: [] };
  }

  const index = rows.findIndex((r) => Number(r.id) === Number(targetId));
  if (index === -1) {
    return { moved: false, ordered: [...rows], updates: [] };
  }

  const swapIndex = direction === 'up' ? index - 1 : direction === 'down' ? index + 1 : -1;
  if (swapIndex < 0 || swapIndex >= rows.length) {
    return { moved: false, ordered: [...rows], updates: [] };
  }

  const ordered = [...rows];
  const temp = ordered[index];
  ordered[index] = ordered[swapIndex];
  ordered[swapIndex] = temp;

  const updates = [];
  const normalized = ordered.map((row, idx) => {
    if (Number(row.sortOrder ?? 0) !== idx) {
      updates.push({ id: row.id, sortOrder: idx });
      return { ...row, sortOrder: idx };
    }
    return row;
  });

  return { moved: true, ordered: normalized, updates };
}

/**
 * Returns the next `sortOrder` value to append a new row to the end of an existing list.
 *
 * @param {Array<{ sortOrder?: number | null }>} rows
 * @returns {number}
 */
export function nextSortOrder(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  let max = -1;
  for (const row of rows) {
    const val = Number(row?.sortOrder ?? 0);
    if (Number.isFinite(val) && val > max) max = val;
  }
  return max + 1;
}
