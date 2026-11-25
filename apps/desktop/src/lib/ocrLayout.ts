/**
 * The order in which a page's lines are read. Works along the direction the text runs in, so
 * tilted, sideways and upside-down pages are no different. Pure: `scripts/ocr-bench` runs this
 * very file.
 */

export interface Placed {
  /** Baseline ends, y down. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  height: number;
  words: { text: string }[];
}

interface Item<T> {
  line: T;
  /** Along the text, start and end, and across it (downwards). */
  u0: number;
  u1: number;
  v: number;
  h: number;
  count: number;
}

interface Row<T> {
  items: Item<T>[];
  v: number;
  h: number;
}

const median = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;

/** Rows of lines that stand on the same level, top to bottom, each left to right. */
function rowsOf<T>(items: Item<T>[]): Row<T>[] {
  const rows: Row<T>[] = [];
  for (const it of [...items].sort((a, b) => a.v - b.v)) {
    const row = rows.at(-1);
    if (row && it.v - row.v < Math.min(it.h, row.h) * 0.6) {
      row.items.push(it);
      row.v += (it.v - row.v) / row.items.length;
      row.h = Math.max(row.h, it.h);
    } else rows.push({ items: [it], v: it.v, h: it.h });
  }
  for (const r of rows) r.items.sort((a, b) => a.u0 - b.u0);
  return rows;
}

const MIN_COLUMN_ROWS = 3;

/**
 * Two columns side by side, rather than a table? Text in columns runs on for several words a
 * line, or its lines don't stand level with the other side's. Cells are short and level.
 */
function areColumns<T>(rows: Row<T>[], at: number): boolean {
  const left: Item<T>[] = [];
  const right: Item<T>[] = [];
  let lrows = 0;
  let rrows = 0;
  let both = 0;
  for (const r of rows) {
    const l = r.items.filter((i) => i.u1 <= at);
    const rr = r.items.filter((i) => i.u0 >= at);
    left.push(...l);
    right.push(...rr);
    if (l.length) lrows++;
    if (rr.length) rrows++;
    if (l.length && rr.length) both++;
  }
  if (lrows < MIN_COLUMN_ROWS || rrows < MIN_COLUMN_ROWS) return false;
  const words = (side: Item<T>[]) => median(side.map((i) => i.count));
  if (words(left) >= 4 && words(right) >= 4) return true;
  return both < Math.min(lrows, rrows) * 0.5 && Math.max(words(left), words(right)) >= 2;
}

/** The longest run of rows that share an empty strip between two columns. */
function findColumns<T>(rows: Row<T>[]): { from: number; to: number; at: number } | null {
  let best: { from: number; to: number; at: number } | null = null;
  const size = median(rows.map((r) => r.h));
  for (let from = 0; from < rows.length; from++) {
    if (best && rows.length - 1 - from <= best.to - best.from) break;
    // Empty strips left after the rows so far, as [start, end].
    let strips: [number, number][] = [[-Infinity, Infinity]];
    for (let to = from; to < rows.length && strips.length; to++) {
      for (const it of rows[to]!.items) {
        strips = strips.flatMap(([a, b]): [number, number][] => {
          if (it.u1 <= a || it.u0 >= b) return [[a, b]];
          const out: [number, number][] = [];
          if (it.u0 - a >= size) out.push([a, it.u0]);
          if (b - it.u1 >= size) out.push([it.u1, b]);
          return out;
        });
      }
      if (to - from + 1 < MIN_COLUMN_ROWS || (best && to - from <= best.to - best.from)) continue;
      const run = rows.slice(from, to + 1);
      for (const [a, b] of strips) {
        if (a === -Infinity || b === Infinity) continue;
        const at = (a + b) / 2;
        if (areColumns(run, at)) best = { from, to, at };
      }
    }
  }
  return best;
}

function orderRows<T>(rows: Row<T>[]): Item<T>[] {
  const c = rows.length >= MIN_COLUMN_ROWS ? findColumns(rows) : null;
  if (!c) return rows.flatMap((r) => r.items);
  const inside = rows.slice(c.from, c.to + 1).flatMap((r) => r.items);
  return [
    ...orderRows(rows.slice(0, c.from)),
    ...orderRows(rowsOf(inside.filter((i) => i.u1 <= c.at))),
    ...orderRows(rowsOf(inside.filter((i) => i.u0 >= c.at))),
    ...orderRows(rows.slice(c.to + 1)),
  ];
}

/** Lines in reading order. */
export function readingOrder<T extends Placed>(lines: T[]): T[] {
  if (lines.length < 2) return lines;
  // The page's direction: that of most of its text.
  let dx = 0;
  let dy = 0;
  for (const l of lines) {
    dx += l.x1 - l.x0;
    dy += l.y1 - l.y0;
  }
  const len = Math.hypot(dx, dy);
  const ux = len ? dx / len : 1;
  const uy = len ? dy / len : 0;
  const items: Item<T>[] = lines.map((line) => ({
    line,
    u0: line.x0 * ux + line.y0 * uy,
    u1: line.x1 * ux + line.y1 * uy,
    // In the middle of the line, so a steeper one isn't thrown into another row.
    v: -((line.x0 + line.x1) / 2) * uy + ((line.y0 + line.y1) / 2) * ux,
    h: line.height,
    count: line.words.length,
  }));
  // Text running another way (up the side of a drawing) comes last.
  const along = (i: Item<T>) => i.u1 - i.u0 >= 0.7 * Math.hypot(i.line.x1 - i.line.x0, i.line.y1 - i.line.y0);
  return [...orderRows(rowsOf(items.filter(along))), ...items.filter((i) => !along(i))].map((i) => i.line);
}
