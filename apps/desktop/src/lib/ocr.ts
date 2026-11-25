import { useSyncExternalStore } from 'react';
import { OPS, type PDFPageProxy } from 'pdfjs-dist';
import { HIDDEN_TEXT_TAG, type HiddenLine, type Source } from '@dreampdf/engine';
import { getActiveDoc, useStore } from '../store';
import { ctx2d, release, renderPage } from './imaging';
import type { TextLine } from './ocrEngine';
import { readingOrder } from './ocrLayout';
import { MIN_WORDS, isPrint, keepLine, pageConfidence } from './ocrRules';
import type { OcrReply, OcrRequest } from './ocrWorker';
import { getPage, tidyPage } from './thumbnails';

/**
 * Reads the text on scanned pages and photos, by itself, in the background and offline. The
 * text goes under the page for selecting, copying and searching, and invisibly into saved PDFs.
 * Pages that already hold their text are left alone. The engine is `ocrEngine.ts`, what is kept
 * is decided in `ocrRules.ts`; findings and the benchmark are in docs/ocr.md.
 */

/** A page with less real text than this is a scan, whatever else is on it. */
const HAS_TEXT_CHARS = 25;
/** A scan may still hold a little real text: a scanner app's stamp, a footer, page numbers. */
const FEW_TEXT_CHARS = 400;
/** Such text covers little of the page's height, and the scan covers most of the page. */
const STAMP_SHARE = 0.2;
const SCAN_SHARE = 0.5;
const OCR_DPI = 300;
const OCR_MAX_PIXELS = 9_000_000;
/** Rest between pages, so the app stays responsive. */
const PAUSE_MS = 120;
/** The engine holds a lot of memory, so it goes once there's nothing to do (it's back in half a second). */
const IDLE_MS = 5_000;
/** Reading waits until the mouse, keyboard and scrolling have been still this long. */
const STILL_MS = 1_000;
/** A crashed worker never answers; a page takes seconds. */
const STUCK_MS = 180_000;

interface Job {
  source: Source;
  pageIndex: number;
}

const keyOf = (sourceId: string, pageIndex: number) => `${sourceId}:${pageIndex}`;

const results = new Map<string, HiddenLine[]>();
const queued = new Map<string, Job>();
const seen = new WeakSet<Source>();
const listeners = new Set<() => void>();
let running = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

const changed = () => listeners.forEach((l) => l());

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** What was read on a page, if anything. */
export const ocrLines = (sourceId: string, pageIndex: number) => results.get(keyOf(sourceId, pageIndex));

export function useOcrLines(sourceId: string | undefined, pageIndex: number) {
  return useSyncExternalStore(subscribe, () => (sourceId ? ocrLines(sourceId, pageIndex) : undefined));
}

/** Pages of the open documents that are still to be looked at. */
function waiting(): Job[] {
  const keys = new Set<string>();
  for (const d of useStore.getState().docs) for (const p of d.pages) keys.add(keyOf(p.sourceId, p.pageIndex));
  return [...keys].flatMap((k) => queued.get(k) ?? []);
}

/** How many pages are still to be looked at. */
export const useOcrPending = () => useSyncExternalStore(subscribe, () => waiting().length);

// ---- the engine ---------------------------------------------------------------

let worker: Worker | null = null;
let nextId = 1;
/** Off once the engine has failed with threads: then it goes on with one. */
let threads = true;
/** Threads have worked, so a later failure isn't theirs. */
let threadsProven = false;

/** Throw the worker away, so the next page starts a fresh one. */
function dropWorker() {
  worker?.terminate();
  worker = null;
}

/** Read a picture's pixels. A worker that dies or never answers is an error. */
function readPixels(pixels: ArrayBuffer, width: number, height: number): Promise<TextLine[]> {
  worker ??= new Worker(new URL('./ocrWorker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    const onMessage = ({ data }: MessageEvent<OcrReply>) => {
      if (data.id !== id) return;
      done();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.lines);
    };
    const onError = (e: ErrorEvent) => {
      done();
      reject(new Error(e.message || 'the OCR worker failed'));
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error('OCR took too long'));
    }, STUCK_MS);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ id, pixels, width, height, small: /Android/i.test(navigator.userAgent), threads } satisfies OcrRequest, [pixels]);
  });
}

function stopWorkerSoon() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(dropWorker, IDLE_MS);
}

// ---- which pages --------------------------------------------------------------

/** Where a page's real text is, as [bottom, top] in PDF user space. */
interface RealText {
  chars: number;
  /** DreamPDF's own hidden text, from an earlier save. */
  ours: boolean;
  /** Boxes: left, bottom, right, top. */
  boxes: [number, number, number, number][];
}

async function realText(page: PDFPageProxy): Promise<RealText> {
  const text = await page.getTextContent({ includeMarkedContent: true });
  const out: RealText = { chars: 0, ours: false, boxes: [] };
  for (const i of text.items) {
    if (!('str' in i)) {
      if ((i as { tag?: string }).tag === HIDDEN_TEXT_TAG) out.ours = true;
      continue;
    }
    const n = i.str.trim().length;
    if (!n) continue;
    out.chars += n;
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = i.transform as number[];
    const s = Math.hypot(a, b) || 1;
    const x1 = e + (a / s) * i.width;
    const y1 = f + (b / s) * i.width;
    out.boxes.push([Math.min(e, x1, e + c, x1 + c), Math.min(f, y1, f + d, y1 + d), Math.max(e, x1, e + c, x1 + c), Math.max(f, y1, f + d, y1 + d)]);
  }
  return out;
}

/** How much of the page pictures cover (some scanners cut a page into strips). */
async function pictureShare(page: PDFPageProxy): Promise<number> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const area = Math.abs((page.view[2]! - page.view[0]!) * (page.view[3]! - page.view[1]!)) || 1;
  let m = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  let total = 0;
  const mul = (n: number[]) => {
    const [a, b, c, d, e, f] = m as [number, number, number, number, number, number];
    const [g, h, i, j, k, l] = n as [number, number, number, number, number, number];
    m = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  };
  fnArray.forEach((fn, k) => {
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      stack.push(m);
      const matrix = fn === OPS.paintFormXObjectBegin ? (argsArray[k] as unknown[])?.[0] : null;
      if (Array.isArray(matrix) || ArrayBuffer.isView(matrix)) mul(Array.from(matrix as ArrayLike<number>));
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.transform) mul(Array.from(argsArray[k] as ArrayLike<number>));
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      // An image fills the unit square.
      total += Math.abs(m[0]! * m[3]! - m[1]! * m[2]!) / area;
    }
  });
  return total;
}

/** Does a page need reading? Its real text comes along, so it isn't read twice. */
async function look(job: Job): Promise<RealText | null> {
  const page = await getPage(job.source, job.pageIndex);
  const real = await realText(page);
  if (real.ours) return null;
  if (real.chars < HAS_TEXT_CHARS) return real;
  if (real.chars >= FEW_TEXT_CHARS) return null;
  // A stamp or footer on a scan: little of the page's height has text on it...
  const height = Math.abs(page.view[3]! - page.view[1]!) || 1;
  const bands = [...real.boxes].sort((a, b) => a[1] - b[1]);
  let covered = 0;
  let top = -Infinity;
  for (const [, y0, , y1] of bands) {
    covered += Math.max(0, y1 - Math.max(y0, top));
    top = Math.max(top, y1);
  }
  if (covered / height > STAMP_SHARE) return null;
  // ...and a picture covers most of it.
  return (await pictureShare(page)) >= SCAN_SHARE ? real : null;
}

// ---- reading a page -----------------------------------------------------------

/** Read one page. Returns what it can trust, in PDF user space, in reading order. */
export async function readPage(source: Source, pageIndex: number, real?: RealText): Promise<{ lines: HiddenLine[]; confidence: number; words: number }> {
  const { canvas, scale } = await renderPage(source, pageIndex, OCR_DPI / 72, 0, OCR_MAX_PIXELS);
  const { width, height } = canvas;
  // Copying the pixels out takes a moment on the main thread: not in the middle of a scroll.
  await still();
  const pixels = ctx2d(canvas).getImageData(0, 0, width, height).data.buffer;
  release(canvas);
  tidyPage(source, pageIndex);
  const page = await getPage(source, pageIndex);
  const vp = page.getViewport({ scale });
  const toPdf = (x: number, y: number) => vp.convertToPdfPoint(x, y) as [number, number];
  const spare = threads && !threadsProven ? pixels.slice(0) : null;
  const read = await readPixels(pixels, width, height).catch((e: unknown) => {
    if (!spare) throw e;
    console.warn('OCR with threads:', e);
    threads = false;
    dropWorker();
    return readPixels(spare, width, height);
  });
  threadsProven ||= threads;
  const confidence = pageConfidence(read);
  const print = isPrint(confidence);
  const lines: HiddenLine[] = [];
  let words = 0;
  for (const line of readingOrder(read.filter((l) => keepLine(l, print)))) {
    const [x0, y0] = toPdf(line.x0, line.y0);
    const [x1, y1] = toPdf(line.x1, line.y1);
    // Text the page already holds as real text (a stamp, page number) isn't added again.
    const [mx, my] = toPdf((line.x0 + line.x1) / 2, (line.y0 + line.y1) / 2);
    if (real?.boxes.some(([a, b, c, d]) => mx >= a - 2 && mx <= c + 2 && my >= b - 3 && my <= d + 3)) continue;
    const len = Math.hypot(line.x1 - line.x0, line.y1 - line.y0) || 1;
    const share = (x: number, y: number) => ((x - line.x0) * (line.x1 - line.x0) + (y - line.y0) * (line.y1 - line.y0)) / (len * len);
    words += line.words.length;
    lines.push({
      text: line.words.map((w) => w.text).join(' '),
      x0,
      y0,
      x1,
      y1,
      height: line.height / scale,
      words: line.words.map((w) => ({ text: w.text, from: share(w.x0, w.y0), to: share(w.x1, w.y1) })),
    });
  }
  return { lines, confidence, words };
}

// ---- the queue ----------------------------------------------------------------

let lastInput = 0;

/** The app is being used right now: reading waits, so it never costs smoothness. */
function watchInput() {
  const on = (e: Event) => {
    // Moving the mouse about is nothing; dragging is.
    if (e.type === 'pointermove' && !(e as PointerEvent).buttons) return;
    lastInput = performance.now();
  };
  for (const type of ['wheel', 'scroll', 'pointerdown', 'pointermove', 'keydown', 'touchmove'])
    window.addEventListener(type, on, { capture: true, passive: true });
}

/** Once the app hasn't been used for a moment. */
async function still() {
  for (;;) {
    const wait = STILL_MS - (performance.now() - lastInput);
    if (wait <= 0 || lastInput === 0) return;
    await new Promise((r) => setTimeout(r, wait + 20));
  }
}

/** The next page: near what's being read in the active document first. */
function nextJob(): Job | undefined {
  const doc = getActiveDoc();
  let best: Job | undefined;
  let bestGap = Infinity;
  doc?.pages.forEach((p, i) => {
    const job = queued.get(keyOf(p.sourceId, p.pageIndex));
    const gap = Math.abs(i - doc.readIndex);
    if (job && gap < bestGap) {
      best = job;
      bestGap = gap;
    }
  });
  return best ?? waiting()[0];
}

async function run() {
  if (running) return;
  running = true;
  clearTimeout(idleTimer);
  let job: Job | undefined;
  for (;;) {
    await still();
    if (!(job = nextJob())) break;
    const key = keyOf(job.source.id, job.pageIndex);
    let lines: HiddenLine[] | null = null;
    try {
      const real = await look(job);
      if (real) {
        const read = await readPage(job.source, job.pageIndex, real);
        if (read.words >= MIN_WORDS) lines = read.lines;
      }
    } catch (e) {
      // The file was closed or changed, or the worker failed. The page just has no text, but a
      // failed worker must not be reused, or nothing would be read until DreamPDF restarts.
      console.warn('OCR:', e);
      dropWorker();
    }
    // Unless the file was rebuilt meanwhile: then it's queued again, and this is out of date.
    if (queued.get(key) === job) {
      queued.delete(key);
      if (lines) results.set(key, lines);
      changed();
    }
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
  running = false;
  if (worker) stopWorkerSoon();
}

function addSource(source: Source) {
  for (let i = 0; i < source.pageCount; i++) {
    results.delete(keyOf(source.id, i));
    queued.set(keyOf(source.id, i), { source, pageIndex: i });
  }
}

/**
 * Watch for new or rebuilt files. Sources are replaced, never mutated, when they change. Only
 * pages of open documents are read: closing a file stops it, and undoing a page back resumes.
 */
export function startOcr() {
  const scan = () => {
    for (const source of useStore.getState().sources.values()) {
      if (seen.has(source) || source.kind !== 'pdf') continue;
      seen.add(source);
      addSource(source);
    }
    changed();
    void run();
  };
  watchInput();
  scan();
  return useStore.subscribe((s, prev) => {
    const pages = s.docs !== prev.docs && (s.docs.length !== prev.docs.length || s.docs.some((d, i) => d.pages !== prev.docs[i]?.pages));
    if (s.sources !== prev.sources || pages) scan();
  });
}
