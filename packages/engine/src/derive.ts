import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from '@cantoo/pdf-lib';
import { ExportError } from './errors';
import { imagePlacement, loadPdf } from './export';
import { stripMarkup } from './markup';
import type { ImageFit } from './types';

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
  /** The source's text markup is kept as marks: leave its annotations out. */
  withoutMarkup = false,
): Promise<Uint8Array> {
  if (items.length === 0) throw new ExportError('No pages to crop.');
  const src = await loadPdf(bytes, name);
  const out = await PDFDocument.create();
  const copies = await out.copyPages(
    src,
    items.map((i) => i.pageIndex),
  );
  copies.forEach((page, k) => {
    if (withoutMarkup) stripMarkup(page, src.getPage(items[k]!.pageIndex));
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

/**
 * Change how a one-image page (made by `imageToPdf`) is laid out, without touching the image:
 * only the page size and the drawing instruction change. Decoding a big PNG again takes
 * seconds; this takes milliseconds. Null if the PDF isn't a single-image page.
 */
export async function refitImagePdf(bytes: Uint8Array, fit: ImageFit, margin?: number): Promise<Uint8Array | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (doc.getPageCount() !== 1) return null;
  const page = doc.getPage(0);
  const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const entry = xobjects?.entries()[0];
  if (!entry || !(entry[1] instanceof PDFRef)) return null;
  const image = doc.context.lookup(entry[1]);
  if (!(image instanceof PDFStream)) return null;
  const iw = image.dict.lookup(PDFName.of('Width'));
  const ih = image.dict.lookup(PDFName.of('Height'));
  if (!(iw instanceof PDFNumber) || !(ih instanceof PDFNumber)) return null;
  const { pw, ph, x, y, w, h } = imagePlacement(iw.asNumber(), ih.asNumber(), fit, margin);
  page.node.set(PDFName.of('MediaBox'), doc.context.obj([0, 0, pw, ph]));
  page.node.delete(PDFName.of('CropBox'));
  const content = doc.context.contentStream([
    pushGraphicsState(),
    concatTransformationMatrix(w, 0, 0, h, x, y),
    drawObject(entry[0]),
    popGraphicsState(),
  ]);
  page.node.set(PDFName.of('Contents'), doc.context.register(content));
  return doc.save();
}

/** `count` blank pages of `width` x `height` points. */
export async function blankPdf(width: number, height: number, count = 1): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (let i = 0; i < count; i++) out.addPage([width, height]);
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
