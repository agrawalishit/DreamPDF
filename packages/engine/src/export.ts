import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage,
} from '@cantoo/pdf-lib';
import {
  HIGHLIGHTER_OPACITY,
  type Annotation,
  type ExportOptions,
  type ImageFit,
  type NumberFont,
  type NumberPosition,
  type NumberStyle,
  type PageNumberOptions,
  type PageRef,
  type Source,
} from './types';

/** A4 in points. */
const A4: [number, number] = [595.28, 841.89];
const IMAGE_MARGIN = 24;

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

export async function loadPdf(bytes: Uint8Array, name = 'file'): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/encrypt/i.test(msg)) {
      throw new ExportError(`"${name}" is password-protected. Unlock it first.`);
    }
    throw new ExportError(`"${name}" could not be read as a PDF (${msg}).`);
  }
}

/** Page count of a PDF (used when loading a source). */
export async function countPdfPages(bytes: Uint8Array, name?: string): Promise<number> {
  return (await loadPdf(bytes, name)).getPageCount();
}

/** Build a new PDF from an ordered list of page refs. Sources are never modified. */
export async function exportPdf(
  sources: ReadonlyMap<string, Source>,
  pages: readonly PageRef[],
  options: ExportOptions = {},
): Promise<Uint8Array> {
  if (pages.length === 0) throw new ExportError('There are no pages to export.');

  const out = await PDFDocument.create();
  const loaded = new Map<string, PDFDocument>();
  const getSource = (id: string): Source => {
    const s = sources.get(id);
    if (!s) throw new ExportError(`Missing source "${id}".`);
    return s;
  };
  const getPdf = async (s: Source) => {
    let doc = loaded.get(s.id);
    if (!doc) {
      doc = await loadPdf(s.bytes, s.name);
      loaded.set(s.id, doc);
    }
    return doc;
  };

  // Copy each source's needed pages in ONE call so shared resources (fonts, images)
  // are copied once, not once per page. A page used twice gets a fresh copy.
  const pool = new Map<string, PDFPage[]>(); // `${sourceId}:${pageIndex}` -> unused copies
  const wanted = new Map<string, Set<number>>();
  for (const ref of pages) {
    if (getSource(ref.sourceId).kind !== 'pdf') continue;
    if (!wanted.has(ref.sourceId)) wanted.set(ref.sourceId, new Set());
    wanted.get(ref.sourceId)!.add(ref.pageIndex);
  }
  for (const [sourceId, indices] of wanted) {
    const s = getSource(sourceId);
    const doc = await getPdf(s);
    const sorted = [...indices].sort((a, b) => a - b);
    for (const i of sorted) {
      if (i < 0 || i >= doc.getPageCount()) {
        throw new ExportError(`Page ${i + 1} does not exist in "${s.name}".`);
      }
    }
    const copies = await out.copyPages(doc, sorted);
    sorted.forEach((idx, k) => pool.set(`${sourceId}:${idx}`, [copies[k] as PDFPage]));
  }

  for (const ref of pages) {
    const s = getSource(ref.sourceId);
    let page: PDFPage;
    if (s.kind === 'pdf') {
      const unused = pool.get(`${s.id}:${ref.pageIndex}`)!;
      if (unused.length > 0) {
        page = unused.pop()!;
      } else {
        const [copy] = await out.copyPages(await getPdf(s), [ref.pageIndex]);
        page = copy as PDFPage;
      }
      out.addPage(page);
    } else {
      page = await addImagePage(out, s, options.imageFit ?? 'a4');
    }
    if (ref.rotation !== 0) {
      page.setRotation(degrees((page.getRotation().angle + ref.rotation) % 360));
    }
    ref.annotations?.forEach((a) => drawAnnotation(page, a));
  }

  if (options.pageNumbers) await stampPageNumbers(out, options.pageNumbers);

  return out.save();
}

function hexToRgb(hex: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return rgb(0, 0, 0);
  return rgb(parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255);
}

/** Draw a mark in page user space (y up). drawSvgPath flips y, so feed it -y. */
function drawAnnotation(page: PDFPage, a: Annotation): void {
  const pts = a.points;
  if (pts.length < 2) return;
  // A single tap leaves one point; draw it as a dot.
  const p = pts.length === 2 ? [pts[0]!, pts[1]!, pts[0]! + 0.01, pts[1]!] : pts;
  let d = `M ${p[0]} ${-p[1]!}`;
  for (let i = 2; i < p.length; i += 2) d += ` L ${p[i]} ${-p[i + 1]!}`;
  const highlighter = a.kind === 'highlighter';
  page.drawSvgPath(d, {
    x: 0,
    y: 0,
    borderColor: hexToRgb(a.color),
    borderWidth: a.width,
    borderOpacity: highlighter ? HIGHLIGHTER_OPACITY : 1,
    borderLineCap: LineCapStyle.Round,
    blendMode: highlighter ? BlendMode.Multiply : undefined,
  });
}

/** A one-page PDF containing the image (used to treat images like any other document). */
export async function imageToPdf(
  bytes: Uint8Array,
  mime: 'image/png' | 'image/jpeg',
  fit: ImageFit = 'a4',
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  await addImagePage(out, { id: 'img', kind: 'image', name: 'image', bytes, pageCount: 1, mime }, fit);
  return out.save();
}

async function addImagePage(out: PDFDocument, s: Source, fit: 'a4' | 'original'): Promise<PDFPage> {
  const img = s.mime === 'image/png' ? await out.embedPng(s.bytes) : await out.embedJpg(s.bytes);
  if (fit === 'original') {
    const page = out.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    return page;
  }
  // Fit inside A4 (portrait or landscape to match the image), keep aspect ratio, centred.
  const landscape = img.width > img.height;
  const [pw, ph] = landscape ? [A4[1], A4[0]] : A4;
  const scale = Math.min((pw - 2 * IMAGE_MARGIN) / img.width, (ph - 2 * IMAGE_MARGIN) / img.height, 1);
  const w = img.width * scale;
  const h = img.height * scale;
  const page = out.addPage([pw, ph]);
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  return page;
}

function toRoman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const table: [number, string][] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let out = '';
  for (const [v, s] of table) while (n >= v) (out += s), (n -= v);
  return out;
}

/** 1 → a, 26 → z, 27 → aa (spreadsheet-style). */
function toAlpha(n: number): string {
  if (n <= 0) return String(n);
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(97 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** One number in the chosen style, e.g. 4 → "iv" (roman) or "004" (pad 3). */
export function formatNumber(n: number, style: NumberStyle = 'decimal', pad = 0): string {
  switch (style) {
    case 'roman':
      return toRoman(n);
    case 'ROMAN':
      return toRoman(n).toUpperCase();
    case 'alpha':
      return toAlpha(n);
    case 'ALPHA':
      return toAlpha(n).toUpperCase();
    default:
      return n < 0 ? String(n) : String(n).padStart(pad, '0');
  }
}

export function formatPageNumber(
  format: string,
  n: number,
  total: number,
  opts: Pick<PageNumberOptions, 'style' | 'pad'> = {},
): string {
  return format
    .replaceAll('{n}', formatNumber(n, opts.style, opts.pad))
    .replaceAll('{total}', formatNumber(total, opts.style, opts.pad));
}

/** Text for output page `i` (0-based) of `count`, or null when that page is left unnumbered. */
export function pageNumberText(opts: PageNumberOptions, i: number, count: number): string | null {
  if (opts.skipFirst && i === 0) return null;
  return formatPageNumber(opts.format, opts.startAt + i, opts.startAt + count - 1, opts);
}

/** Where page `i`'s number goes; with `mirror`, left/right swap on even pages (book layout). */
export function pageNumberPosition(opts: PageNumberOptions, i: number): NumberPosition {
  if (!opts.mirror || i % 2 === 0) return opts.position;
  const [v, h] = opts.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
  if (h === 'center') return opts.position;
  return `${v}-${h === 'left' ? 'right' : 'left'}` as NumberPosition;
}

const FONTS: Record<NumberFont, [StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold],
};

async function stampPageNumbers(doc: PDFDocument, opts: PageNumberOptions): Promise<void> {
  const font = await doc.embedFont(FONTS[opts.font ?? 'sans'][opts.bold ? 1 : 0]);
  const color = hexToRgb(opts.color ?? '#000000');
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const text = pageNumberText(opts, i, pages.length);
    if (text) drawVisibleText(page, font, text, { ...opts, position: pageNumberPosition(opts, i) }, color);
  });
}

/**
 * Draw text at a position defined in *visible* space (as the user sees the page, after
 * its /Rotate), so numbers stay at the bottom/top even on rotated pages.
 */
function drawVisibleText(
  page: PDFPage,
  font: PDFFont,
  text: string,
  opts: PageNumberOptions,
  color: ReturnType<typeof rgb>,
): void {
  // The visible area is the crop box (unrotated), which needn't start at 0,0.
  const { x: X0, y: Y0, width: W, height: H } = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const vw = rot === 90 || rot === 270 ? H : W;
  const vh = rot === 90 || rot === 270 ? W : H;

  const tw = font.widthOfTextAtSize(text, opts.fontSize);
  const [vertical, horizontal] = opts.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
  const vx =
    horizontal === 'left' ? opts.margin : horizontal === 'right' ? vw - opts.margin - tw : (vw - tw) / 2;
  const vy = vertical === 'bottom' ? opts.margin : vh - opts.margin - opts.fontSize;

  // visible (vx, vy) -> unrotated page coordinates; the text is rotated to match
  let x = vx;
  let y = vy;
  if (rot === 90) [x, y] = [W - vy, vx];
  else if (rot === 180) [x, y] = [W - vx, H - vy];
  else if (rot === 270) [x, y] = [vy, H - vx];

  page.drawText(text, { x: X0 + x, y: Y0 + y, size: opts.fontSize, font, color, rotate: degrees(rot) });
}
