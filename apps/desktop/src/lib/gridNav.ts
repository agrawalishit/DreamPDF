/** How the page grid is laid out right now. */
export interface GridShape {
  count: number;
  columns: number;
  /** Whole rows on screen, for Page Up and Page Down. */
  rows: number;
}

/** Where a key takes the keyboard in the grid from page `i` (-1: nowhere yet); null if it isn't a moving key. */
export function nextInGrid(i: number, key: string, { count, columns, rows }: GridShape): number | null {
  if (count === 0) return null;
  const last = count - 1;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  const steps: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -columns,
    ArrowDown: columns,
    PageUp: -columns * Math.max(1, rows),
    PageDown: columns * Math.max(1, rows),
  };
  const by = steps[key];
  if (by === undefined) return null;
  // Nowhere yet: the first press lands on a page.
  if (i < 0) return by > 0 ? 0 : last;
  const to = i + by;
  if (to >= 0 && to <= last) return to;
  if (Math.abs(by) === 1) return i;
  const column = i % columns;
  if (to < 0) return key === 'ArrowUp' ? i : column;
  // Past the end: the last page of this column, or the very last page when its row stops short.
  const lastRow = Math.floor(last / columns);
  return Math.floor(i / columns) === lastRow ? i : Math.min(last, lastRow * columns + column);
}
