import { create } from 'zustand';
import type { Source } from '@dreampdf/engine';
import { useStore, type Doc } from '../store';
import { ocrLines } from './ocr';
import { getPage } from './thumbnails';

/**
 * Search in a document: the PDF's own text, or what OCR read from a scan. Positions are kept
 * in the page's PDF user space, so highlights follow zoom and rotation like marks do.
 */

/** A run of text along one baseline (a pdf.js text item, or an OCR line). */
export interface Run {
  text: string;
  /** Baseline start, unit direction, length along it, and text height, in PDF points. */
  ox: number;
  oy: number;
  dx: number;
  dy: number;
  len: number;
  size: number;
}

interface PageIndex {
  runs: Run[];
  /** Normalised page text (lower case, single spaces) and, per character, its run and place. */
  text: string;
  at: { run: number; i: number }[];
}

/** A match: four corners per piece (one per run it covers), in PDF user space. */
export interface Hit {
  page: number;
  pageId: string;
  quads: number[][];
}

/** With what OCR had read when it was made: later results make it out of date. */
const cache = new Map<string, { index: Promise<PageIndex>; read: unknown }>();

const fold = (s: string) => s.toLocaleLowerCase();

function indexRuns(runs: Run[], breaks: boolean[]): PageIndex {
  let text = '';
  const at: PageIndex['at'] = [];
  const space = () => {
    if (text && !text.endsWith(' ')) {
      text += ' ';
      at.push({ run: -1, i: -1 });
    }
  };
  runs.forEach((r, k) => {
    const prev = runs[k - 1];
    if (prev) {
      if (breaks[k - 1]) space();
      else {
        // A gap along the line, or a new line, separates words even without a space character.
        const ex = prev.ox + prev.dx * prev.len;
        const ey = prev.oy + prev.dy * prev.len;
        const along = (r.ox - ex) * prev.dx + (r.oy - ey) * prev.dy;
        const across = Math.abs((r.ox - ex) * -prev.dy + (r.oy - ey) * prev.dx);
        if (across > prev.size * 0.5 || along > prev.size * 0.2) space();
      }
    }
    for (let i = 0; i < r.text.length; i++) {
      const ch = r.text[i]!;
      if (/\s/.test(ch)) space();
      else {
        const f = fold(ch);
        for (const c of f) {
          text += c;
          at.push({ run: k, i });
        }
      }
    }
  });
  return { runs, text, at };
}

async function buildIndex(source: Source, pageIndex: number): Promise<PageIndex> {
  const page = await getPage(source, pageIndex);
  const content = await page.getTextContent();
  const runs: Run[] = [];
  const breaks: boolean[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str) continue;
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = item.transform as number[];
    const scale = Math.hypot(a, b) || 1;
    runs.push({ text: item.str, ox: e, oy: f, dx: a / scale, dy: b / scale, len: item.width || scale * item.str.length * 0.5, size: Math.hypot(c, d) || item.height || 10 });
    breaks.push(!!item.hasEOL);
  }
  if (runs.length) breaks[breaks.length - 1] = true;
  // What was read from a scan, word by word.
  for (const l of ocrLines(source.id, pageIndex) ?? []) {
    const len = Math.hypot(l.x1 - l.x0, l.y1 - l.y0) || 1;
    const [dx, dy] = [(l.x1 - l.x0) / len, (l.y1 - l.y0) / len];
    for (const w of l.words ?? [{ text: l.text, from: 0, to: 1 }]) {
      runs.push({ text: w.text, ox: l.x0 + dx * len * w.from, oy: l.y0 + dy * len * w.from, dx, dy, len: len * (w.to - w.from), size: l.height });
      breaks.push(true);
    }
  }
  return indexRuns(runs, breaks);
}

/** A page's searchable text (cached; OCR results replace the empty index of a scan). */
function pageIndexOf(source: Source, pageIndex: number): Promise<PageIndex> {
  const key = `${source.id}:${pageIndex}`;
  const hit = cache.get(key);
  return hit && hit.read === ocrLines(source.id, pageIndex) ? hit.index : rebuild(key, source, pageIndex);
}

/** A page's text runs, in PDF user space (shared with search's cache). */
export const textRuns = (source: Source, pageIndex: number): Promise<Run[]> => pageIndexOf(source, pageIndex).then((ix) => ix.runs);

function rebuild(key: string, source: Source, pageIndex: number) {
  const index = buildIndex(source, pageIndex);
  cache.set(key, { index, read: ocrLines(source.id, pageIndex) });
  index.catch(() => cache.delete(key));
  return index;
}

const measure = document.createElement('canvas').getContext('2d')!;
measure.font = '100px sans-serif';

/** Where character `i` of a run starts, along its baseline (proportional to a plain font's widths). */
function offset(run: Run, i: number) {
  const whole = measure.measureText(run.text).width || 1;
  return (measure.measureText(run.text.slice(0, i)).width / whole) * run.len;
}

function quadsFor(ix: PageIndex, start: number, end: number): number[][] {
  const quads: number[][] = [];
  let k = start;
  while (k < end) {
    const first = ix.at[k]!;
    if (first.run < 0) {
      k++;
      continue;
    }
    let last = first;
    while (k + 1 < end && ix.at[k + 1]!.run === first.run) last = ix.at[++k]!;
    k++;
    const r = ix.runs[first.run]!;
    const t0 = offset(r, first.i);
    const t1 = offset(r, last.i + 1);
    // From a little below the baseline to the top of the letters.
    const ux = -r.dy;
    const uy = r.dx;
    const lo = -0.25 * r.size;
    const hi = 0.9 * r.size;
    const p = (t: number, u: number) => [r.ox + r.dx * t + ux * u, r.oy + r.dy * t + uy * u];
    const q = [...p(t0, lo), ...p(t1, lo), ...p(t1, hi), ...p(t0, hi)];
    // The next piece of the same line (the PDF split the words) joins this box.
    const prev = quads.at(-1);
    if (prev) {
      const along = (q[0]! - prev[2]!) * r.dx + (q[1]! - prev[3]!) * r.dy;
      const across = Math.abs((q[0]! - prev[2]!) * ux + (q[1]! - prev[3]!) * uy);
      if (across < r.size * 0.3 && along > -r.size * 0.3 && along < r.size * 1.2) {
        prev.splice(2, 4, q[2]!, q[3]!, q[4]!, q[5]!);
        continue;
      }
    }
    quads.push(q);
  }
  return quads;
}

// ---- the search itself ----------------------------------------------------------

interface SearchState {
  docId: string | null;
  query: string;
  hits: Hit[];
  /** Index of the match in focus, or -1. */
  current: number;
  /** Pages searched so far, of `total`. */
  done: number;
  total: number;
}

export const useSearch = create<SearchState>()(() => ({ docId: null, query: '', hits: [], current: -1, done: 0, total: 0 }));

let run = 0;

const sameHit = (a: Hit, b: Hit) => a.pageId === b.pageId && Math.hypot(a.quads[0]![0]! - b.quads[0]![0]!, a.quads[0]![1]! - b.quads[0]![1]!) < 1;

/** Look again after the file changed or a scan was read, staying on the match in focus. */
export async function refreshSearch(doc: Doc, onFirst: (i: number) => void) {
  const before = useSearch.getState();
  if (!before.query || before.docId !== doc.id) return;
  // Still looking, or nothing found yet: start over, so the first match is shown.
  if (before.done < before.total || !before.hits.length) return search(doc, before.query, doc.readIndex, onFirst);
  const id = ++run;
  const hits: Hit[] = [];
  const q = fold(before.query.trim().replace(/\s+/g, ' '));
  const sources = useStore.getState().sources;
  for (const [p, ref] of doc.pages.entries()) {
    const source = sources.get(ref.sourceId);
    const ix = source && (await pageIndexOf(source, ref.pageIndex).catch(() => null));
    if (id !== run) return;
    if (ix) hits.push(...hitsIn(ix, q, p, ref.id));
  }
  const focus = useSearch.getState().hits[useSearch.getState().current];
  const same = focus ? hits.findIndex((h) => sameHit(h, focus)) : -1;
  useSearch.setState({ hits, current: same >= 0 ? same : hits.length ? Math.min(Math.max(0, before.current), hits.length - 1) : -1 });
}

function hitsIn(ix: PageIndex, q: string, page: number, pageId: string): Hit[] {
  const out: Hit[] = [];
  for (let k = ix.text.indexOf(q); k >= 0; k = ix.text.indexOf(q, k + q.length)) out.push({ page, pageId, quads: quadsFor(ix, k, k + q.length) });
  return out;
}

/** Search a document, filling `useSearch` page by page; `onFirst` gets the first match at or after `from`. */
export async function search(doc: Doc, query: string, from: number, onFirst: (i: number) => void) {
  const id = ++run;
  const q = fold(query.trim().replace(/\s+/g, ' '));
  useSearch.setState({ docId: doc.id, query, hits: [], current: -1, done: 0, total: q ? doc.pages.length : 0 });
  if (!q) return;
  const sources = useStore.getState().sources;
  const hits: Hit[] = [];
  let picked = false;
  let lastPush = performance.now();
  for (let p = 0; p < doc.pages.length; p++) {
    const ref = doc.pages[p]!;
    const source = sources.get(ref.sourceId);
    if (!source) continue;
    let ix: PageIndex;
    try {
      ix = await pageIndexOf(source, ref.pageIndex);
    } catch {
      continue;
    }
    if (id !== run) return;
    hits.push(...hitsIn(ix, q, p, ref.id));
    const last = p === doc.pages.length - 1;
    // Show the first match from the reading page on as soon as it's known.
    let current = useSearch.getState().current;
    if (!picked) {
      const i = hits.findIndex((h) => h.page >= from);
      if (i >= 0 || last) {
        const pick = i >= 0 ? i : hits.length ? 0 : -1;
        if (pick >= 0) {
          picked = true;
          current = pick;
        }
      }
    }
    if (last || performance.now() - lastPush > 120 || current !== useSearch.getState().current) {
      lastPush = performance.now();
      useSearch.setState({ hits: [...hits], done: p + 1, current });
      if (picked && current >= 0 && useSearch.getState().current === current && !firstShown.has(id)) {
        firstShown.add(id);
        onFirst(current);
      }
    }
  }
}

const firstShown = new Set<number>();

export function clearSearch() {
  run++;
  useSearch.setState({ docId: null, query: '', hits: [], current: -1, done: 0, total: 0 });
}
