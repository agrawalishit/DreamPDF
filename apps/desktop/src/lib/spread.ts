import { create } from 'zustand';
import { IS_PHONE } from './phone';

/**
 * How the reader lays pages out (PC): one page under the other, or two side by side, like an
 * open book. "book" leaves the first page alone (a cover), so even pages sit on the left.
 * Each file keeps its own, remembered by path. A phone always shows one page.
 */
export type Spread = 'single' | 'two' | 'book';

/** The pages of each row, in order: [[0], [1, 2], [3, 4]] for a book. */
export function rowsOf(count: number, spread: Spread): number[][] {
  const rows: number[][] = [];
  let i = 0;
  if (spread === 'book' && count > 0) rows.push([i++]);
  const per = spread === 'single' ? 1 : 2;
  while (i < count) {
    rows.push(Array.from({ length: Math.min(per, count - i) }, (_, k) => i + k));
    i += per;
  }
  return rows;
}

/** For each page, the index of its row. */
export function rowIndex(rows: number[][]): number[] {
  const of: number[] = [];
  rows.forEach((r, n) => r.forEach((i) => (of[i] = n)));
  return of;
}

/** The first page of the row a page is in: what the page box shows for a pair. */
export const rowStart = (rows: number[][], of: number[], i: number): number => rows[of[i] ?? 0]?.[0] ?? i;

/** The first page of the row `step` rows away from page `i` (held at the first and last row). */
export function stepRow(rows: number[][], of: number[], i: number, step: number): number {
  if (!rows.length) return 0;
  const n = Math.min(rows.length - 1, Math.max(0, (of[i] ?? 0) + step));
  return rows[n]![0]!;
}

/** A row's size in page points: widths side by side, the tallest height. */
export function rowSize(row: number[], sizes: { width: number; height: number }[]): { width: number; height: number } {
  let width = 0;
  let height = 0;
  for (const i of row) {
    const s = sizes[i];
    if (!s) continue;
    width += s.width;
    height = Math.max(height, s.height);
  }
  return { width, height };
}

/**
 * The zoom that fits rows into the room: by width the widest row, by page the row in view, whole.
 * `gap` is the screen space between pages of a row, which doesn't grow with the zoom.
 */
export function fitZoom(
  mode: 'width' | 'page',
  rows: number[][],
  sizes: { width: number; height: number }[],
  room: { width: number; height: number },
  gap: number,
  row = 0,
): number {
  const room1 = (r: number[]) => room.width - gap * Math.max(0, r.length - 1);
  if (mode === 'width') {
    let z = Infinity;
    for (const r of rows) {
      const w = rowSize(r, sizes).width;
      if (w > 0) z = Math.min(z, room1(r) / w);
    }
    return Number.isFinite(z) ? z : 1;
  }
  const r = rows[Math.min(Math.max(0, row), rows.length - 1)] ?? [];
  const size = rowSize(r, sizes);
  if (!size.width || !size.height) return 1;
  return Math.min(room1(r) / size.width, room.height / size.height);
}

/**
 * Which page a point on screen is over: the last row starting above it, then the page in that
 * row nearest it sideways. Rects are the pages' boxes on screen, in page order.
 */
export function pageNear(rects: ({ left: number; right: number; top: number } | null)[], rows: number[][], x: number, y: number): number {
  let row: number[] | undefined;
  for (const r of rows) {
    const top = Math.min(...r.map((i) => rects[i]?.top ?? Infinity));
    if (top <= y || !row) row = r;
    if (top > y) break;
  }
  let best = row?.[0] ?? 0;
  let bestGap = Infinity;
  for (const i of row ?? []) {
    const b = rects[i];
    if (!b) continue;
    const gap = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    if (gap < bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  return best;
}

// ---- remembered per file ------------------------------------------------------

const KEY = 'dreampdf.spreads';
const KEEP = 200;

function load(): Record<string, Spread> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

interface SpreadState {
  /** By file path (a file without one, by its document id, for this session only). */
  byKey: Record<string, Spread>;
}

export const useSpreads = create<SpreadState>()(() => ({ byKey: load() }));

const keyOf = (doc: { id: string; path?: string }) => doc.path ?? `doc:${doc.id}`;

/** How this file's pages are laid out. Always one page on a phone. */
export const spreadOf = (byKey: Record<string, Spread>, doc: { id: string; path?: string }): Spread =>
  IS_PHONE ? 'single' : (byKey[keyOf(doc)] ?? byKey[`doc:${doc.id}`] ?? 'single');

export function useSpread(doc: { id: string; path?: string }): Spread {
  return useSpreads((s) => spreadOf(s.byKey, doc));
}

export function setSpread(doc: { id: string; path?: string }, spread: Spread): void {
  const key = keyOf(doc);
  const byKey = { ...useSpreads.getState().byKey };
  delete byKey[key];
  delete byKey[`doc:${doc.id}`];
  // One page is the default: nothing to remember.
  if (spread !== 'single') byKey[key] = spread;
  useSpreads.setState({ byKey });
  // The newest choices are kept, unsaved documents never are.
  const kept = Object.entries(byKey).filter(([k]) => !k.startsWith('doc:')).slice(-KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* not remembered this time */
  }
}
