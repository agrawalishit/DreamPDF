import { useSyncExternalStore } from 'react';
import { OEM, createWorker, type Worker } from 'tesseract.js';
import type { HiddenLine, Source } from '@dreampdf/engine';
import { getActiveDoc, useStore } from '../store';
import { release, renderPage } from './imaging';
import { getPage } from './thumbnails';

/**
 * Reads printed text on scanned pages and photos, by itself, in the background and offline.
 * The text goes under the page for selecting and copying, and invisibly into saved PDFs.
 * Pages that already hold text are left alone. Handwriting comes back as nonsense with low
 * confidence, so such pages are dropped rather than given wrong text.
 */

/** A page with at least this much real text isn't a scan. */
const HAS_TEXT_CHARS = 25;
const OCR_DPI = 300;
const OCR_MAX_PIXELS = 9_000_000;
/**
 * Text is kept line by line, not page by page: a page of neat notes with diagrams averages
 * about 51 (the diagrams read as junk) while its written lines score 75-89. Measured on
 * photos of notes: lines at 75+ with real words read correctly; formulas and drawings fall
 * below. Clean print scores 96, handwriting 29-39 (its lines rarely reach 75).
 */
const MIN_LINE_CONFIDENCE = 75;
/** A word this unsure is left out of its line. */
const MIN_WORD_CONFIDENCE = 60;
/** A page needs at least this many kept words to count as read. */
const MIN_WORDS = 4;
/** Rest between pages, so the app stays responsive. */
const PAUSE_MS = 120;
/** The worker holds a lot of memory, so it goes once there's nothing to do. */
const IDLE_MS = 30_000;

interface Job {
  source: Source;
  pageIndex: number;
}

const keyOf = (sourceId: string, pageIndex: number) => `${sourceId}:${pageIndex}`;

const results = new Map<string, HiddenLine[]>();
const queued = new Map<string, Job>();
const seen = new WeakSet<Source>();
const listeners = new Set<() => void>();
let version = 0;
let running = false;
let worker: Promise<Worker> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

const changed = () => {
  version++;
  listeners.forEach((l) => l());
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** What was read on a page, if anything. */
export const ocrLines = (sourceId: string, pageIndex: number) => results.get(keyOf(sourceId, pageIndex));

export function useOcrLines(sourceId: string | undefined, pageIndex: number) {
  return useSyncExternalStore(subscribe, () => (sourceId ? ocrLines(sourceId, pageIndex) : undefined));
}

/** How many pages are still to be looked at. */
export const useOcrPending = () => useSyncExternalStore(subscribe, () => queued.size);

function getWorker() {
  worker ??= createWorker('eng', OEM.LSTM_ONLY, {
    // All bundled: see scripts/copy-ocr-assets.mjs. Nothing is fetched from the internet.
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr',
    langPath: '/ocr',
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
  });
  return worker;
}

function stopWorkerSoon() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const w = worker;
    worker = null;
    void w?.then((x) => x.terminate());
  }, IDLE_MS);
}

async function needsReading(job: Job): Promise<boolean> {
  const page = await getPage(job.source, job.pageIndex);
  const text = await page.getTextContent();
  const chars = text.items.reduce((n, i) => n + ('str' in i ? i.str.trim().length : 0), 0);
  return chars < HAS_TEXT_CHARS;
}

/** Read one page. Returns its lines, in PDF user space, or nothing it can trust. */
export async function readPage(source: Source, pageIndex: number): Promise<{ lines: HiddenLine[]; confidence: number; words: number }> {
  const { canvas, scale } = await renderPage(source, pageIndex, OCR_DPI / 72, 0, OCR_MAX_PIXELS);
  try {
    const page = await getPage(source, pageIndex);
    const vp = page.getViewport({ scale });
    const w = await getWorker();
    const { data } = await w.recognize(canvas, {}, { blocks: true, text: false });
    const lines: HiddenLine[] = [];
    let weighted = 0;
    let chars = 0;
    let words = 0;
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          // Sure words with letters or digits in them (not "|", "—", "~~" from a page edge),
          // without short unsure bits stuck on either end.
          const kept = line.words.filter((x) => x.confidence >= MIN_WORD_CONFIDENCE && /[A-Za-z0-9]/.test(x.text));
          const junk = (x: (typeof kept)[number]) => x.text.length <= 2 && x.confidence < 90;
          while (kept.length && junk(kept[0]!)) kept.shift();
          while (kept.length && junk(kept.at(-1)!)) kept.pop();
          const text = kept.map((x) => x.text).join(' ');
          const letters = (text.match(/[A-Za-z]/g) ?? []).length;
          if (!text || line.confidence < MIN_LINE_CONFIDENCE || !/[A-Za-z]{3,}/.test(text) || letters < text.replace(/\s/g, '').length * 0.5) continue;
          words += kept.length;
          for (const x of kept) {
            weighted += x.confidence * x.text.length;
            chars += x.text.length;
          }
          const first = kept[0]!.bbox;
          const last = kept.at(-1)!.bbox;
          // The baseline's slope, along the line's real extent.
          const { x0, y0, x1, y1 } = line.baseline;
          const slope = x1 !== x0 ? (y1 - y0) / (x1 - x0) : 0;
          const atX = (x: number) => y0 + (x - x0) * slope;
          const [ax, ay] = vp.convertToPdfPoint(first.x0, atX(first.x0)) as [number, number];
          const [bx, by] = vp.convertToPdfPoint(last.x1, atX(last.x1)) as [number, number];
          lines.push({ text, x0: ax, y0: ay, x1: bx, y1: by, height: (line.bbox.y1 - line.bbox.y0) / scale });
        }
      }
    }
    return { lines, confidence: chars ? weighted / chars : 0, words };
  } finally {
    release(canvas);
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
  return best ?? queued.values().next().value;
}

async function run() {
  if (running) return;
  running = true;
  clearTimeout(idleTimer);
  let job: Job | undefined;
  while ((job = nextJob())) {
    const key = keyOf(job.source.id, job.pageIndex);
    try {
      if (await needsReading(job)) {
        const { lines, words } = await readPage(job.source, job.pageIndex);
        if (words >= MIN_WORDS) results.set(key, lines);
      }
    } catch {
      /* the file was closed or changed, or the page can't be read: it just has no text */
    }
    queued.delete(key);
    changed();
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

/** Watch for new or rebuilt files. Sources are replaced, never mutated, when they change. */
export function startOcr() {
  const scan = () => {
    let added = false;
    for (const source of useStore.getState().sources.values()) {
      if (seen.has(source) || source.kind !== 'pdf') continue;
      seen.add(source);
      addSource(source);
      added = true;
    }
    if (added) {
      changed();
      void run();
    }
  };
  scan();
  return useStore.subscribe((s, prev) => {
    if (s.sources !== prev.sources) scan();
  });
}
