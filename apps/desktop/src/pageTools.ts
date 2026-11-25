import {
  blankPdf,
  transformPdfPages,
  cropPdfPages,
  encryptPdf,
  imagePagesPdf,
  newId,
  type Annotation,
  type Box,
  type LockOptions,
  type PageImage,
  type PageRef,
  type Source,
} from '@dreampdf/engine';
import { build, docFileName, run, save } from './actions';
import { confirmAction } from './lib/confirm';
import { fileAccess } from './lib/fileAccess';
import { formatBytes } from './lib/format';
import { toPdfPoint, totalRotation, viewport } from './lib/geometry';
import {
  applyH,
  enhanceCanvas,
  flatSize,
  nextFrame,
  release,
  renderPage,
  toBytes,
  warpQuad,
  type EnhanceOptions,
  type Pt,
} from './lib/imaging';
import { stripExtension } from './lib/sources';
import { getPageInfo, openPdf } from './lib/thumbnails';
import { readerApi } from './components/ReadView';
import { actionTargets, getActiveDoc, useStore, type Doc } from './store';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Pages a page tool starts on, in document order: the action targets (selection, else the
 * page in the preview panel); in the reader, the selection or the page being read; else the first page.
 */
export function toolPages(doc: Doc | undefined = getActiveDoc()): PageRef[] {
  if (!doc || doc.pages.length === 0) return [];
  const s = useStore.getState();
  if (doc.view === 'read') {
    // The pages selected in the reader's pages panel, else the page being read.
    const sel = doc.pages.filter((p) => s.selected.has(p.id));
    return sel.length ? sel : [doc.pages[doc.readIndex] ?? doc.pages[0]!];
  }
  const ids = actionTargets(s);
  const picked = doc.pages.filter((p) => ids.has(p.id));
  return picked.length ? picked : [doc.pages[0]!];
}

const sourceOf = (p: PageRef): Source => {
  const s = useStore.getState().sources.get(p.sourceId);
  if (!s) throw new Error('This page’s file is no longer loaded.');
  return s;
};

const mapMarks = (marks: Annotation[] | undefined, fn: (x: number, y: number) => [number, number]) =>
  marks?.map((a) => {
    const points: number[] = [];
    for (let i = 0; i < a.points.length; i += 2) points.push(...fn(a.points[i]!, a.points[i + 1]!));
    return { ...a, points };
  });

/** Busy text + error toast around a page tool. Returns false if it failed. */
async function busy(label: string, task: () => Promise<void>): Promise<boolean> {
  const s = useStore.getState();
  s.setBusy(label);
  try {
    await task();
    return true;
  } catch (e) {
    s.toast('error', errorText(e));
    return false;
  } finally {
    s.setBusy(null);
  }
}

// ---- blank page ------------------------------------------------------------------

const A4_PT: [number, number] = [595.28, 841.89];

/**
 * Insert a blank page at index `place`, or after the page being worked on (last selected, the
 * preview page or the page being read). It's the size of the page before it as you see it; A4
 * in an empty document.
 */
export async function addBlankPage(place?: number): Promise<void> {
  const doc = getActiveDoc();
  const s = useStore.getState();
  if (!doc) return;
  const ref = place === undefined ? toolPages(doc).at(-1) : doc.pages[Math.max(0, place - 1)];
  let [w, h] = A4_PT;
  if (ref) {
    const src = sourceOf(ref);
    const info = await getPageInfo(src, ref.pageIndex);
    const vp = viewport(info, totalRotation(info, ref.rotation));
    [w, h] = [vp.width, vp.height];
  }
  const source: Source = { id: newId('src'), kind: 'pdf', name: 'Blank page', bytes: await blankPdf(w, h), pageCount: 1 };
  s.registerSources([source]);
  const at = place ?? (ref ? doc.pages.indexOf(ref) + 1 : doc.pages.length);
  s.insert([{ id: newId(), sourceId: source.id, pageIndex: 0, rotation: 0 }], at);
  if (doc.view === 'read') requestAnimationFrame(() => (readerApi.goTo ? readerApi.goTo(at) : s.setReadIndex(at)));
}

// ---- crop (lossless) -----------------------------------------------------------

/** Crop rectangle as fractions of the visible page: [left, top, right, bottom]. */
export type CropRect = [number, number, number, number];

/** Crop pages to the same area of each visible page. Only the page boxes change. */
export async function applyCrop(pages: PageRef[], rect: CropRect): Promise<boolean> {
  return busy(`Cropping ${pages.length} page${pages.length === 1 ? '' : 's'}…`, async () => {
    const bySource = new Map<string, { page: PageRef; box: Box }[]>();
    for (const p of pages) {
      const src = sourceOf(p);
      const info = await getPageInfo(src, p.pageIndex);
      const vp = viewport(info, totalRotation(info, p.rotation));
      const [l, t, r, b] = rect;
      const [x1, y1] = toPdfPoint(vp, l * vp.width, t * vp.height);
      const [x2, y2] = toPdfPoint(vp, r * vp.width, b * vp.height);
      const box: Box = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
      if (!bySource.has(src.id)) bySource.set(src.id, []);
      bySource.get(src.id)!.push({ page: p, box });
    }
    const replacements = new Map<string, PageRef>();
    const derived: { source: Source; from: string }[] = [];
    for (const [id, items] of bySource) {
      const src = sourceOf(items[0]!.page);
      const bytes = await cropPdfPages(src.bytes, items.map((i) => ({ pageIndex: i.page.pageIndex, box: i.box })), src.name, !!src.markup);
      const source: Source = { id: newId('src'), kind: 'pdf', name: src.name, bytes, pageCount: items.length };
      derived.push({ source, from: id });
      // Same user space, so marks and rotation carry over unchanged.
      items.forEach((it, k) => replacements.set(it.page.id, { ...it.page, sourceId: source.id, pageIndex: k }));
    }
    useStore.getState().replacePages(replacements, derived);
  });
}

type Mat = [number, number, number, number, number, number];
/** m2 after m1 (PDF matrices [a b c d e f]). */
const then = (m1: Mat, m2: Mat): Mat => [
  m1[0] * m2[0] + m1[1] * m2[2],
  m1[0] * m2[1] + m1[1] * m2[3],
  m1[2] * m2[0] + m1[3] * m2[2],
  m1[2] * m2[1] + m1[3] * m2[3],
  m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
  m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
];
const at = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Turn pages by a small angle (`turn` degrees, clockwise as seen) and crop them to `rect` of
 * the turned page. Lossless: the page content is redrawn, not rasterised. The page's own
 * rotation is baked in; marks follow.
 */
export async function applyRotateCrop(pages: PageRef[], rect: CropRect, turn: number): Promise<boolean> {
  return busy(`Straightening ${pages.length} page${pages.length === 1 ? '' : 's'}…`, async () => {
    const bySource = new Map<string, { page: PageRef; matrix: Mat; width: number; height: number }[]>();
    for (const p of pages) {
      const src = sourceOf(p);
      const info = await getPageInfo(src, p.pageIndex);
      const vp = viewport(info, totalRotation(info, p.rotation));
      const W = vp.width;
      const H = vp.height;
      const t = (turn * Math.PI) / 180;
      const [cos, sin] = [Math.cos(t), Math.sin(t)];
      const [l, tp, r, b] = rect;
      const width = (r - l) * W;
      const height = (b - tp) * H;
      let m = vp.transform as Mat; // user space -> what you see (y down)
      m = then(m, [1, 0, 0, 1, -W / 2, -H / 2]);
      m = then(m, [cos, sin, -sin, cos, 0, 0]); // turn around the centre, clockwise on screen
      m = then(m, [1, 0, 0, 1, W / 2 - l * W, H / 2 - tp * H]); // into the crop area
      m = then(m, [1, 0, 0, -1, 0, height]); // y up for the new page
      if (!bySource.has(src.id)) bySource.set(src.id, []);
      bySource.get(src.id)!.push({ page: p, matrix: m, width, height });
    }
    const replacements = new Map<string, PageRef>();
    const derived: { source: Source; from: string }[] = [];
    for (const [id, items] of bySource) {
      const src = sourceOf(items[0]!.page);
      const bytes = await transformPdfPages(
        src.bytes,
        items.map((i) => ({ pageIndex: i.page.pageIndex, matrix: i.matrix, width: i.width, height: i.height })),
        src.name,
      );
      const source: Source = { id: newId('src'), kind: 'pdf', name: src.name, bytes, pageCount: items.length };
      derived.push({ source, from: id });
      items.forEach(({ page, matrix }, k) => {
        replacements.set(page.id, {
          ...page,
          sourceId: source.id,
          pageIndex: k,
          rotation: 0,
          annotations: mapMarks(page.annotations, (x, y) => at(matrix, x, y)),
        });
      });
    }
    useStore.getState().replacePages(replacements, derived);
  });
}

// ---- straighten (perspective) -----------------------------------------------------

/** Render quality for straightened pages. */
const STRAIGHTEN_DPI = 200;

/**
 * Flatten a four-cornered area of a page (corners TL, TR, BR, BL as fractions of the visible
 * page) into a rectangular page. The page becomes an image.
 */
export async function applyStraighten(page: PageRef, quad: Pt[]): Promise<boolean> {
  return busy('Straightening page…', async () => {
    await nextFrame();
    const src = sourceOf(page);
    const info = await getPageInfo(src, page.pageIndex);
    const { canvas, scale } = await renderPage(src, page.pageIndex, STRAIGHTEN_DPI / 72, page.rotation);
    const q = quad.map(([x, y]) => [x * canvas.width, y * canvas.height] as Pt);
    const { w, h } = flatSize(q);
    const { canvas: out, forward } = warpQuad(canvas, q, w, h);
    release(canvas);
    const bytes = await toBytes(out, 'image/jpeg', 0.92);
    const size = { width: out.width / scale, height: out.height / scale };
    release(out);
    const pdf = await imagePagesPdf([{ bytes, mime: 'image/jpeg', ...size }]);
    const source: Source = { id: newId('src'), kind: 'pdf', name: src.name, bytes: pdf, pageCount: 1 };

    // Marks follow the page: PDF space → rendered pixels → flattened pixels → new page space.
    const vp = viewport(info, totalRotation(info, page.rotation), scale);
    const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
    const annotations = mapMarks(page.annotations, (x, y) => {
      const [ox, oy] = applyH(forward, a * x + c * y + e, b * x + d * y + f);
      return [ox / scale, size.height - oy / scale];
    });
    useStore
      .getState()
      .replacePages(new Map([[page.id, { ...page, sourceId: source.id, pageIndex: 0, rotation: 0, annotations }]]), [
        { source, from: src.id },
      ]);
  });
}

// ---- enhance for print -------------------------------------------------------------

export async function applyEnhance(pages: PageRef[], opts: EnhanceOptions, dpi: number): Promise<boolean> {
  const s = useStore.getState();
  return busy('Enhancing…', async () => {
    const images: PageImage[] = [];
    const meta: { page: PageRef; height: number; transform: number[] }[] = [];
    for (const [i, p] of pages.entries()) {
      s.setBusy(`Enhancing page ${i + 1} of ${pages.length}…`);
      await nextFrame();
      const src = sourceOf(p);
      const info = await getPageInfo(src, p.pageIndex);
      // At the page's own rotation; the extra rotation stays on the page ref.
      const { canvas, scale } = await renderPage(src, p.pageIndex, dpi / 72);
      enhanceCanvas(canvas, opts, scale * 72);
      const bw = opts.mode === 'bw';
      const bytes = await toBytes(canvas, bw ? 'image/png' : 'image/jpeg', bw ? undefined : 0.9);
      const size = { width: canvas.width / scale, height: canvas.height / scale };
      release(canvas);
      images.push({ bytes, mime: bw ? 'image/png' : 'image/jpeg', ...size });
      meta.push({ page: p, height: size.height, transform: viewport(info, info.rotate).transform });
    }
    const pdf = await imagePagesPdf(images);
    const first = sourceOf(pages[0]!);
    const source: Source = { id: newId('src'), kind: 'pdf', name: first.name, bytes: pdf, pageCount: images.length };
    const replacements = new Map<string, PageRef>();
    meta.forEach(({ page, height, transform }, k) => {
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      const annotations = mapMarks(page.annotations, (x, y) => [a * x + c * y + e, height - (b * x + d * y + f)]);
      replacements.set(page.id, { ...page, sourceId: source.id, pageIndex: k, annotations });
    });
    s.replacePages(replacements, [{ source, from: first.id }]);
  });
}

// ---- PDF → images --------------------------------------------------------------

export interface ImageExport {
  /** 0-based page indices in the document. */
  indices: number[];
  format: 'png' | 'jpg';
  dpi: number;
  quality: number;
  baseName: string;
}

/** A page drawn as it would be exported, on a white canvas. */
async function renderExported(pdf: Awaited<ReturnType<typeof openPdf>>, index: number, dpi: number) {
  const page = await pdf.getPage(index + 1);
  const vp = page.getViewport({ scale: dpi / 72 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: vp }).promise;
  return canvas;
}

/** Sharp enough to print or paste into a document, small enough for the clipboard. */
const PAGE_IMAGE_DPI = 200;

/** One page of `doc` as a PNG, with numbers and marks. */
async function pagePng(doc: Doc, index: number): Promise<Blob> {
  const pdf = await openPdf(await build(doc.pages, doc));
  try {
    const canvas = await renderExported(pdf, index, PAGE_IMAGE_DPI);
    const bytes = await toBytes(canvas, 'image/png');
    release(canvas);
    return new Blob([bytes as BlobPart], { type: 'image/png' });
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** Put a page on the clipboard as a picture. */
export async function copyPageImage(doc: Doc, index: number): Promise<void> {
  const s = useStore.getState();
  // The promise goes straight in: the browser only allows this right after the click.
  const png = pagePng(doc, index);
  const ok = await busy('Copying page…', () => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]));
  if (ok) s.toast('success', `Page ${index + 1} copied as an image`);
}

/** Save one page as a PNG, straight to the save dialog. */
export function savePageImage(doc: Doc, index: number): Promise<boolean> {
  return savePagesAsImages(doc, { indices: [index], format: 'png', dpi: PAGE_IMAGE_DPI, quality: 0.9, baseName: stripExtension(doc.name) });
}

/** Save one page as its own PDF. */
export async function savePagePdf(doc: Doc, index: number): Promise<void> {
  const page = doc.pages[index];
  if (!page) return;
  await run(
    'Building PDF…',
    async () => fileAccess.saveFile({ name: `${stripExtension(doc.name)}_p${index + 1}.pdf`, bytes: await build([page], doc) }),
    (w) => `Saved page ${index + 1} to ${w}`,
  );
}

/** Save pages (as they'd be exported: numbers, marks, rotation) as image files. */
export async function savePagesAsImages(doc: Doc, opts: ImageExport): Promise<boolean> {
  const s = useStore.getState();
  const files: { name: string; bytes: Uint8Array }[] = [];
  const ok = await busy('Preparing images…', async () => {
    const pdf = await openPdf(await build(doc.pages, doc));
    try {
      for (const [k, i] of opts.indices.entries()) {
        s.setBusy(`Rendering page ${k + 1} of ${opts.indices.length}…`);
        await nextFrame();
        const canvas = await renderExported(pdf, i, opts.dpi);
        const jpg = opts.format === 'jpg';
        files.push({
          name: `${opts.baseName}_p${i + 1}.${opts.format}`,
          bytes: await toBytes(canvas, jpg ? 'image/jpeg' : 'image/png', jpg ? opts.quality : undefined),
        });
        release(canvas);
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
  });
  if (!ok || files.length === 0) return false;
  const label = opts.format === 'png' ? 'PNG image' : 'JPEG image';
  const where =
    files.length === 1
      ? await run(
          'Saving…',
          () => fileAccess.saveFile(files[0]!, { name: label, extensions: opts.format === 'png' ? ['png'] : ['jpg', 'jpeg'] }),
          (w) => `Saved ${w}`,
        )
      : await run(
          'Saving…',
          async () => (await fileAccess.saveMany(files))?.where ?? null,
          (w) => `Saved ${files.length} images to ${w}`,
        );
  return !!where;
}

// ---- passwords -----------------------------------------------------------------

/** File name without extension or an earlier " (locked)" / " (unlocked)". */
const baseOf = (doc: Doc) =>
  (doc.kind === 'file' || doc.path ? stripExtension(doc.name) : doc.name).replace(/ \((un)?locked\)$/i, '');

/** Save a locked copy; the open document is unchanged. */
export async function saveLockedCopy(doc: Doc, opts: LockOptions): Promise<boolean> {
  const where = await run(
    'Locking…',
    async () => fileAccess.saveFile({ name: `${baseOf(doc)} (locked).pdf`, bytes: await encryptPdf(await build(doc.pages, doc), opts) }),
    (w) => `Saved a password-protected copy to ${w}`,
  );
  return !!where;
}

/** Give the document a password and save it over its file (asks first). */
export async function lockOriginal(doc: Doc, opts: LockOptions): Promise<void> {
  const ok = await confirmAction(
    `Add the password to "${doc.name}"?\n\n${doc.path}\n\nThe file is replaced by the locked version. From now on DreamPDF keeps the password when you save it.`,
    'Lock file',
  );
  if (!ok) return;
  const s = useStore.getState();
  s.setProtection(doc.id, opts);
  s.confirmOverwrite(doc.id);
  await save();
}

/** Save a copy without the password; the open document keeps its password. */
export async function saveUnlockedCopy(doc: Doc): Promise<boolean> {
  const where = await run(
    'Saving…',
    async () => fileAccess.saveFile({ name: `${baseOf(doc)} (unlocked).pdf`, bytes: await build(doc.pages, doc) }),
    (w) => `Saved a copy without a password to ${w}`,
  );
  return !!where;
}

/** Remove the document's password and save over its file (asks first). */
export async function unlockOriginal(doc: Doc): Promise<void> {
  if (!(await confirmAction(`Remove the password from "${doc.name}"?\n\nAnyone will be able to open the file.`, 'Remove password'))) {
    return;
  }
  const s = useStore.getState();
  s.setProtection(doc.id, undefined);
  // The user just agreed to change the file.
  s.confirmOverwrite(doc.id);
  await save();
}

// ---- compress ------------------------------------------------------------------

export async function saveCompressed(doc: Doc, bytes: Uint8Array, before: number): Promise<boolean> {
  const where = await run(
    'Saving…',
    async () =>
      fileAccess.saveFile({
        name: docFileName(doc, ' (compressed)'),
        bytes: doc.protection ? await encryptPdf(bytes, doc.protection) : bytes,
      }),
    (w) => `Saved ${formatBytes(bytes.length)} (was ${formatBytes(before)}) to ${w}`,
  );
  return !!where;
}
