import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, rgb } from '@cantoo/pdf-lib';
import { ExportError } from './errors';
import { loadPdf } from './export';

/** A rectangle in a page's PDF user space: [x1, y1, x2, y2] (points, y up). */
export type Box = [number, number, number, number];

/**
 * One new PDF holding the given pages of `bytes`, each with its crop box set to `box`.
 * Lossless: content, user space and /Rotate are unchanged (so marks on the page still line
 * up), only the visible area shrinks.
 */
export async function cropPdfPages(
  bytes: Uint8Array,
  items: readonly { pageIndex: number; box: Box }[],
  name = 'file',
): Promise<Uint8Array> {
  if (items.length === 0) throw new ExportError('No pages to crop.');
  const src = await loadPdf(bytes, name);
  const out = await PDFDocument.create();
  const copies = await out.copyPages(
    src,
    items.map((i) => i.pageIndex),
  );
  copies.forEach((page, k) => {
    const [x1, y1, x2, y2] = items[k]!.box;
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    if (w < 1 || h < 1) throw new ExportError('The crop area is too small.');
    page.setCropBox(x, y, w, h);
    // Printers and some viewers look at the trim box; keep it inside the new crop.
    page.setTrimBox(x, y, w, h);
    out.addPage(page);
  });
  return out.save();
}

/**
 * One new PDF holding the given pages of `bytes`, each redrawn onto a new `width` x `height`
 * page through `matrix` (source user space → new page, [a b c d e f]). Only the source's
 * crop box is shown. Lossless: the page content is embedded as is, so text stays text.
 * Used for crop with a small rotation (deskew).
 */
export async function transformPdfPages(
  bytes: Uint8Array,
  items: readonly { pageIndex: number; matrix: number[]; width: number; height: number }[],
  name = 'file',
): Promise<Uint8Array> {
  if (items.length === 0) throw new ExportError('No pages to change.');
  const src = await loadPdf(bytes, name);
  const out = await PDFDocument.create();
  for (const it of items) {
    if (it.width < 1 || it.height < 1) throw new ExportError('The crop area is too small.');
    const page = src.getPage(it.pageIndex);
    const c = page.getCropBox();
    const embedded = await out.embedPage(
      page,
      { left: c.x, bottom: c.y, right: c.x + c.width, top: c.y + c.height },
      [1, 0, 0, 1, 0, 0],
    );
    const target = out.addPage([it.width, it.height]);
    // Paper is white where the turned page doesn't reach.
    target.drawRectangle({ x: 0, y: 0, width: it.width, height: it.height, color: rgb(1, 1, 1) });
    const xobject = target.node.newXObject('DreamPage', embedded.ref);
    const [a, b, cc, d, e, f] = it.matrix as [number, number, number, number, number, number];
    target.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, cc, d, e, f), drawObject(xobject), popGraphicsState());
  }
  return out.save();
}

/** `count` blank pages of `width` x `height` points. */
export async function blankPdf(width: number, height: number, count = 1): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (let i = 0; i < count; i++) out.addPage([width, height]);
  return out.save();
}

/** One picture on a sheet, placed by its top-left corner (points from the sheet's top-left). */
export interface SheetItem {
  image: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' };
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Sheets of pictures (e.g. passport photos): each page lists where its pictures go.
 * `border` draws a thin cutting line (points) around each picture.
 */
export async function photoSheetPdf(
  pages: readonly { width: number; height: number; items: readonly SheetItem[] }[],
  border = 0,
): Promise<Uint8Array> {
  if (pages.length === 0) throw new ExportError('Nothing to place.');
  const out = await PDFDocument.create();
  const cache = new Map<Uint8Array, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  for (const sheet of pages) {
    const page = out.addPage([sheet.width, sheet.height]);
    for (const it of sheet.items) {
      let img = cache.get(it.image.bytes);
      if (!img) {
        img = it.image.mime === 'image/png' ? await out.embedPng(it.image.bytes) : await out.embedJpg(it.image.bytes);
        cache.set(it.image.bytes, img);
      }
      const y = sheet.height - it.y - it.h;
      page.drawImage(img, { x: it.x, y, width: it.w, height: it.h });
      if (border > 0) {
        page.drawRectangle({ x: it.x, y, width: it.w, height: it.h, borderColor: rgb(0.35, 0.35, 0.35), borderWidth: border });
      }
    }
  }
  return out.save();
}

/** A page made from an image: `width` x `height` points, the image filling it. */
export interface PageImage {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

/** One new PDF with a page per image, each page exactly the given size. */
export async function imagePagesPdf(images: readonly PageImage[]): Promise<Uint8Array> {
  if (images.length === 0) throw new ExportError('No pages to create.');
  const out = await PDFDocument.create();
  for (const im of images) {
    const img = im.mime === 'image/png' ? await out.embedPng(im.bytes) : await out.embedJpg(im.bytes);
    const page = out.addPage([im.width, im.height]);
    page.drawImage(img, { x: 0, y: 0, width: im.width, height: im.height });
  }
  return out.save();
}
