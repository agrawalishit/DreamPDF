import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Source } from '@dreampdf/engine';
import type { PageInfo } from './geometry';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const docs = new Map<string, Promise<pdfjs.PDFDocumentProxy>>();
const urls = new Map<string, Promise<string>>(); // `${sourceId}:${page}:${width}` -> object URL
const rendered = new Map<string, { url: string; width: number }>(); // `${sourceId}:${page}` -> sharpest done
const infos = new Map<string, Promise<PageInfo>>();

/** Render widths are bucketed so the zoom slider doesn't trigger a re-render on every step. */
const BUCKET = 200;
export const renderWidthFor = (cssWidth: number) =>
  Math.ceil((cssWidth * Math.min(window.devicePixelRatio || 1, 2)) / BUCKET) * BUCKET;

// Small concurrency limit: rendering 500 pages at once would freeze the UI.
const MAX_CONCURRENT = 3;
let running = 0;
const queue: (() => void)[] = [];
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await task();
  } finally {
    running--;
    queue.shift()?.();
  }
}

/** A standalone pdf.js document (not cached); caller destroys it. */
export function openPdf(bytes: Uint8Array) {
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
}

/** Forget everything cached for a source whose bytes were replaced (e.g. new image fit). */
export function invalidateSource(id: string) {
  const drop = <T,>(m: Map<string, T>, revoke?: (v: T) => void) => {
    for (const [k, v] of m) if (k.startsWith(`${id}:`) || k === id) {
      revoke?.(v);
      m.delete(k);
    }
  };
  docs.get(id)?.then((d) => d.loadingTask.destroy()).catch(() => {});
  docs.delete(id);
  drop(urls, (p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {}));
  drop(infos);
  drop(rendered);
  metas.delete(id);
}

/** How pages of open files are drawn: their annotations, except ones that became marks. */
export const PAGE_ANNOTATIONS = pdfjs.AnnotationMode.ENABLE_STORAGE;

export function getDoc(source: Source) {
  let p = docs.get(source.id);
  if (!p) {
    // pdf.js transfers the buffer to its worker, so give it a copy.
    p = pdfjs.getDocument({ data: source.bytes.slice() }).promise.then((doc) => {
      // Text markup that became marks: pages are drawn without it (see `PAGE_ANNOTATIONS`).
      for (const id of source.markup?.ids ?? []) doc.annotationStorage.setValue(id, { noView: true, noPrint: true });
      return doc;
    });
    docs.set(source.id, p);
  }
  return p;
}

export async function getPage(source: Source, pageIndex: number) {
  return (await getDoc(source)).getPage(pageIndex + 1);
}

// ---- decoded pictures -----------------------------------------------------------
// pdf.js keeps a page's decoded pictures after drawing it, for good: tens of MB for every
// scanned page ever shown. They're only worth keeping while the page is on screen, where
// zooming draws it again.

const held = new Map<string, number>();

/** Keep a page's decoded pictures while it's on screen. Returns how to let go. */
export function holdPage(source: Source, pageIndex: number): () => void {
  const key = `${source.id}:${pageIndex}`;
  held.set(key, (held.get(key) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = held.get(key)! - 1;
    if (n > 0) held.set(key, n);
    else {
      held.delete(key);
      tidyPage(source, pageIndex);
    }
  };
}

/** Let go of a page's decoded pictures, unless it's on screen. */
export function tidyPage(source: Source, pageIndex: number) {
  if (held.has(`${source.id}:${pageIndex}`) || !docs.has(source.id)) return;
  getPage(source, pageIndex)
    // Someone may have started showing it meanwhile. (Mid-drawing, pdf.js waits for the end.)
    .then((page) => !held.has(`${source.id}:${pageIndex}`) && page.cleanup())
    .catch(() => undefined);
}

/** Page box + own rotation (cached). */
export function getPageInfo(source: Source, pageIndex: number): Promise<PageInfo> {
  const key = `${source.id}:${pageIndex}`;
  let p = infos.get(key);
  if (!p) {
    p = getPage(source, pageIndex).then((page) => ({ view: [...page.view], rotate: page.rotate }));
    infos.set(key, p);
  }
  return p;
}

/** The sharpest thumbnail already rendered for a page (no new work), e.g. as a placeholder. */
export function peekThumbnail(sourceId: string, pageIndex: number): string | undefined {
  return rendered.get(`${sourceId}:${pageIndex}`)?.url;
}

/** Object URL of a rendered page, at the page's own rotation. */
export function getThumbnail(source: Source, pageIndex: number, width: number): Promise<string> {
  const key = `${source.id}:${pageIndex}:${width}`;
  let p = urls.get(key);
  if (!p) {
    p = limited(() => renderPdfPage(source, pageIndex, width));
    p.then(
      (url) => {
        const k = `${source.id}:${pageIndex}`;
        if ((rendered.get(k)?.width ?? 0) < width) rendered.set(k, { url, width });
      },
      () => urls.delete(key), // allow retry
    );
    urls.set(key, p);
  }
  return p;
}

async function renderPdfPage(source: Source, pageIndex: number, width: number): Promise<string> {
  const page = await getPage(source, pageIndex);
  const base = page.getViewport({ scale: 1 }); // includes the page's own /Rotate
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport, annotationMode: PAGE_ANNOTATIONS }).promise;
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  canvas.width = canvas.height = 0; // free GPU memory promptly
  tidyPage(source, pageIndex);
  if (!blob) throw new Error('render failed');
  return URL.createObjectURL(blob);
}

export interface DocMeta {
  version?: string;
  title?: string;
  author?: string;
  producer?: string;
  creator?: string;
  created?: Date;
}

const metas = new Map<string, Promise<DocMeta>>();

/** PDF document info (title, author, producer, version...), cached per source. */
export function getDocMeta(source: Source): Promise<DocMeta> {
  let p = metas.get(source.id);
  if (!p) {
    p = getDoc(source)
      .then((d) => d.getMetadata())
      .then(({ info }) => {
        const i = info as Record<string, unknown>;
        const str = (k: string) => (typeof i[k] === 'string' && (i[k] as string).trim() ? (i[k] as string).trim() : undefined);
        return {
          version: str('PDFFormatVersion'),
          title: str('Title'),
          author: str('Author'),
          producer: str('Producer'),
          creator: str('Creator'),
          created: parsePdfDate(str('CreationDate')),
        };
      })
      .catch(() => ({}));
    metas.set(source.id, p);
  }
  return p;
}

/** "D:20240131120000+05'30'" → Date */
function parsePdfDate(s: string | undefined): Date | undefined {
  const m = s && /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00'] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se));
  return isNaN(date.getTime()) ? undefined : date;
}
