import {
  BlendMode,
  LineCapStyle,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  StandardFonts,
  TextRenderingMode,
  beginText,
  degrees,
  endText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import {
  DEFAULT_IMAGE_MARGIN,
  HIDDEN_TEXT_TAG,
  HIGHLIGHTER_OPACITY,
  type Annotation,
  type ExportOptions,
  type HiddenLine,
  type ImageFit,
  type MarkImage,
  type NumberFont,
  type NumberPosition,
  type NumberStyle,
  type PageNumberOptions,
  type PageRef,
  type Source,
  type WatermarkOptions,
} from './types';
import { ExportError, PasswordError } from './errors';
import { addMarkup, readMarkup, stripMarkup, type PageMarkup } from './markup';
import { shapePath } from './shapes';
import { boxFrame, embedTextFont, fontText, layoutTextBox, layoutWatermark, type FontId } from './textbox';

/** A4 in points. */
const A4: [number, number] = [595.28, 841.89];

export async function loadPdf(bytes: Uint8Array, name = 'file'): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/encrypt/i.test(msg)) throw new PasswordError(name, false);
    throw new ExportError(`"${name}" could not be read as a PDF (${msg}).`);
  }
}

/** What a source needs to know about a PDF when it's loaded. */
export async function inspectPdf(bytes: Uint8Array, name?: string): Promise<{ pageCount: number; markup: PageMarkup }> {
  const doc = await loadPdf(bytes, name);
  return { pageCount: doc.getPageCount(), markup: readMarkup(doc) };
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
    sorted.forEach((idx, k) => {
      if (s.markup) stripMarkup(copies[k] as PDFPage, doc.getPage(idx));
      pool.set(`${sourceId}:${idx}`, [copies[k] as PDFPage]);
    });
  }

  const textFonts = new Map<FontId, Promise<PDFFont>>();
  const textFont = (id: FontId) => {
    if (!textFonts.has(id)) textFonts.set(id, embedTextFont(out, id));
    return textFonts.get(id)!;
  };

  // A picture pasted on several pages (or a duplicated page) is stored once.
  const markImages = new Map<Uint8Array, Promise<PDFImage>>();
  const markImage = (img: MarkImage) => {
    const bytes = img.baked ?? img.bytes;
    if (!markImages.has(bytes)) markImages.set(bytes, img.baked || img.mime === 'image/png' ? out.embedPng(bytes) : out.embedJpg(bytes));
    return markImages.get(bytes)!;
  };

  for (const ref of pages) {
    const s = getSource(ref.sourceId);
    let page: PDFPage;
    if (s.kind === 'pdf') {
      const unused = pool.get(`${s.id}:${ref.pageIndex}`)!;
      if (unused.length > 0) {
        page = unused.pop()!;
      } else {
        const from = await getPdf(s);
        const [copy] = await out.copyPages(from, [ref.pageIndex]);
        page = copy as PDFPage;
        if (s.markup) stripMarkup(page, from.getPage(ref.pageIndex));
      }
      out.addPage(page);
    } else {
      page = await addImagePage(out, s, options.imageFit ?? 'a4', options.imageMargin);
    }
    if (ref.rotation !== 0) {
      page.setRotation(degrees((page.getRotation().angle + ref.rotation) % 360));
    }
    for (const a of ref.annotations ?? []) {
      if (a.kind === 'text') await drawTextBox(page, a, textFont);
      else if (a.kind === 'image') await drawImageMark(page, a, markImage);
      else if (a.kind === 'shape') drawShape(page, a);
      else if (a.kind === 'markup') addMarkup(page, a);
      else drawAnnotation(page, a);
    }
    const hidden = options.hiddenText?.(ref.sourceId, ref.pageIndex);
    if (hidden?.length) await drawHiddenText(page, hidden, textFont);
  }

  if (options.pageNumbers) await stampPageNumbers(out, options.pageNumbers);
  if (options.watermark) for (const page of out.getPages()) await stampWatermark(page, options.watermark, textFont);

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

/** Draw a picture mark into its box. */
async function drawImageMark(page: PDFPage, a: Annotation, embed: (img: MarkImage) => Promise<PDFImage>): Promise<void> {
  if (!a.image) return;
  const f = boxFrame(a.points);
  // Like rectangles, images rotate about their lower-left corner.
  page.drawImage(await embed(a.image), {
    x: f.x + f.vx * f.height,
    y: f.y + f.vy * f.height,
    width: f.width,
    height: f.height,
    rotate: degrees((Math.atan2(f.uy, f.ux) * 180) / Math.PI),
    opacity: a.image.opacity,
  });
  drawOutline(page, a, a.image.radius * Math.min(f.width, f.height), a.image.opacity);
}

/**
 * Text that can't be seen but can be searched and copied, over the words it was read from. Each
 * line is one run of text at one size, and spacing puts each word where it was. (Stretching each
 * word over its place, or drawing words on their own, makes pdf.js take the words of a slanting
 * line for separate lines.)
 */
async function drawHiddenText(page: PDFPage, lines: HiddenLine[], font: (id: FontId) => Promise<PDFFont>): Promise<void> {
  const inter = await font('inter');
  const name = page.node.newFontDictionary(inter.name, inter.ref);
  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of(HIDDEN_TEXT_TAG)]), pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  for (const line of lines) {
    const [dx, dy] = [line.x1 - line.x0, line.y1 - line.y0];
    const length = Math.hypot(dx, dy);
    const words = (line.words?.length ? line.words : [{ text: line.text, from: 0, to: 1 }])
      .map((w) => ({ ...fontText(w.text, 'inter'), from: w.from * length, to: w.to * length }))
      .filter((w) => w.text.trim() && w.em > 0 && w.to > w.from);
    if (!words.length) continue;
    // The size that fills the line, or smaller so that words don't run into each other.
    const space = fontText(' ', 'inter').em;
    const fill = (words.at(-1)!.to - words[0]!.from) / words.reduce((n, w, i) => n + w.em + (i ? space : 0), 0);
    const fits = Math.min(...words.map((w, i) => (i < words.length - 1 ? (words[i + 1]!.from - w.from) / (w.em + space) : fill)));
    const size = words.length === 1 ? fill : Math.max(0.7 * fill, Math.min(fill, fits));
    const run = PDFArray.withContext(page.doc.context);
    words.forEach((w, i) => {
      const next = words[i + 1];
      run.push(inter.encodeText(next ? `${w.text} ` : w.text));
      // In thousandths of the size, backwards.
      if (next) run.push(PDFNumber.of(-((next.from - w.from) / size - w.em - space) * 1000));
    });
    const [cos, sin] = [dx / length, dy / length];
    const from = words[0]!.from;
    page.pushOperators(
      beginText(),
      setFontAndSize(name, size),
      setTextMatrix(cos, sin, -sin, cos, line.x0 + cos * from, line.y0 + sin * from),
      PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [run]),
      endText(),
    );
  }
  page.pushOperators(popGraphicsState(), PDFOperator.of(PDFOperatorNames.EndMarkedContent));
}

/** A shape, along the box's own axes. */
function drawShape(page: PDFPage, a: Annotation): void {
  const s = a.shape;
  if (!s) return;
  const f = boxFrame(a.points);
  const fill = s.fill && s.fillOpacity > 0 ? { color: hexToRgb(s.fill), opacity: s.fillOpacity } : null;
  const line = a.width > 0 ? { borderColor: hexToRgb(a.color), borderWidth: a.width } : null;
  if (!fill && !line) return;
  // drawSvgPath works y down from (x, y): exactly the box's own axes.
  page.drawSvgPath(shapePath(s.type, f.width, f.height), {
    x: f.x,
    y: f.y,
    rotate: degrees((Math.atan2(f.uy, f.ux) * 180) / Math.PI),
    ...fill,
    ...line,
  });
}

/** `c` of a Bézier quarter circle of radius 1. */
const CIRCLE = 0.5523;

/** A box's outline, along the inside of its edge. `radius` is the box's own corner radius. */
function drawOutline(page: PDFPage, a: Annotation, radius: number, opacity: number): void {
  if (!a.outline || a.outline.width <= 0) return;
  const f = boxFrame(a.points);
  const inset = Math.min(a.outline.width, f.width, f.height) / 2;
  const [x0, y0, x1, y1] = [inset, inset, f.width - inset, f.height - inset];
  const r = Math.min(Math.max(0, radius - inset), (x1 - x0) / 2, (y1 - y0) / 2);
  const k = r * (1 - CIRCLE);
  // drawSvgPath works y down from (x, y): exactly the box's own axes.
  const d = [
    `M ${x0 + r} ${y0} L ${x1 - r} ${y0}`,
    `C ${x1 - k} ${y0} ${x1} ${y0 + k} ${x1} ${y0 + r} L ${x1} ${y1 - r}`,
    `C ${x1} ${y1 - k} ${x1 - k} ${y1} ${x1 - r} ${y1} L ${x0 + r} ${y1}`,
    `C ${x0 + k} ${y1} ${x0} ${y1 - k} ${x0} ${y1 - r} L ${x0} ${y0 + r}`,
    `C ${x0} ${y0 + k} ${x0 + k} ${y0} ${x0 + r} ${y0} Z`,
  ].join(' ');
  page.drawSvgPath(d, {
    x: f.x,
    y: f.y,
    rotate: degrees((Math.atan2(f.uy, f.ux) * 180) / Math.PI),
    borderColor: hexToRgb(a.outline.color),
    borderWidth: a.outline.width,
    borderOpacity: opacity,
  });
}

/** Draw a text box: background, then its lines, along the box's own axes. */
async function drawTextBox(page: PDFPage, a: Annotation, font: (id: FontId) => Promise<PDFFont>): Promise<void> {
  const c = a.text;
  if (!c) return;
  const f = boxFrame(a.points);
  const at = (x: number, y: number) => ({ x: f.x + f.ux * x + f.vx * y, y: f.y + f.uy * x + f.vy * y });
  const rotate = degrees((Math.atan2(f.uy, f.ux) * 180) / Math.PI);
  if (c.bg && c.bgOpacity > 0) {
    // pdf-lib rotates a rectangle about its lower-left corner.
    page.drawRectangle({ ...at(0, f.height), width: f.width, height: f.height, rotate, color: hexToRgb(c.bg), opacity: c.bgOpacity });
  }
  drawOutline(page, a, 0, 1);
  const color = hexToRgb(a.color);
  const { size, lines } = layoutTextBox(c, f.width, f.height);
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.text.trim()) page.drawText(run.text, { ...at(run.x, line.y), size, font: await font(run.font), color, rotate });
    }
  }
}

/** A one-page PDF containing the image (used to treat images like any other document). */
export async function imageToPdf(
  bytes: Uint8Array,
  mime: 'image/png' | 'image/jpeg',
  fit: ImageFit = 'a4',
  margin = DEFAULT_IMAGE_MARGIN,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  await addImagePage(out, { id: 'img', kind: 'image', name: 'image', bytes, pageCount: 1, mime }, fit, margin);
  return out.save();
}

async function addImagePage(out: PDFDocument, s: Source, fit: ImageFit, margin = DEFAULT_IMAGE_MARGIN): Promise<PDFPage> {
  const img = s.mime === 'image/png' ? await out.embedPng(s.bytes) : await out.embedJpg(s.bytes);
  const { pw, ph, x, y, w, h } = imagePlacement(img.width, img.height, fit, margin);
  const page = out.addPage([pw, ph]);
  page.drawImage(img, { x, y, width: w, height: h });
  return page;
}

/** Page size and where the image goes on it. */
export function imagePlacement(iw: number, ih: number, fit: ImageFit, margin = DEFAULT_IMAGE_MARGIN) {
  if (fit === 'original') return { pw: iw, ph: ih, x: 0, y: 0, w: iw, h: ih };
  // Fill A4 up to the margin (portrait or landscape to match the image), keep aspect ratio, centred.
  const [pw, ph] = iw > ih ? [A4[1], A4[0]] : A4;
  const scale = Math.min((pw - 2 * margin) / iw, (ph - 2 * margin) / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { pw, ph, x: (pw - w) / 2, y: (ph - h) / 2, w, h };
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

/** The page as seen (after /Rotate): its size, and how points on it map to the page itself. */
function visibleSpace(page: PDFPage) {
  // The visible area is the crop box (unrotated), which needn't start at 0,0.
  const { x: X0, y: Y0, width: W, height: H } = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  return {
    rot,
    width: sideways ? H : W,
    height: sideways ? W : H,
    /** Visible (x, y up) -> unrotated page coordinates; text is rotated by `rot` to match. */
    toPage(vx: number, vy: number) {
      let x = vx;
      let y = vy;
      if (rot === 90) [x, y] = [W - vy, vx];
      else if (rot === 180) [x, y] = [W - vx, H - vy];
      else if (rot === 270) [x, y] = [vy, H - vx];
      return { x: X0 + x, y: Y0 + y };
    },
  };
}

/** The watermark across a page, drawn over everything. Placed in visible space, like numbers. */
async function stampWatermark(page: PDFPage, opts: WatermarkOptions, font: (id: FontId) => Promise<PDFFont>): Promise<void> {
  const space = visibleSpace(page);
  const layout = layoutWatermark(opts, space.width, space.height);
  if (!layout) return;
  const [cos, sin] = [Math.cos(layout.angle), Math.sin(layout.angle)];
  const rotate = degrees(space.rot + (layout.angle * 180) / Math.PI);
  for (const [cx, cy] of layout.centers) {
    for (const run of layout.runs) {
      if (!run.text.trim()) continue;
      const vx = cx + cos * run.x + sin * layout.baseline;
      const vy = space.height - cy + sin * run.x - cos * layout.baseline;
      page.drawText(run.text, { ...space.toPage(vx, vy), size: layout.size, font: await font(run.font), color: hexToRgb(opts.color), opacity: opts.opacity, rotate });
    }
  }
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
  const { rot, width: vw, height: vh, toPage } = visibleSpace(page);

  const tw = font.widthOfTextAtSize(text, opts.fontSize);
  const [vertical, horizontal] = opts.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
  const vx =
    horizontal === 'left' ? opts.margin : horizontal === 'right' ? vw - opts.margin - tw : (vw - tw) / 2;
  const vy = vertical === 'bottom' ? opts.margin : vh - opts.margin - opts.fontSize;

  page.drawText(text, { ...toPage(vx, vy), size: opts.fontSize, font, color, rotate: degrees(rot) });
}
