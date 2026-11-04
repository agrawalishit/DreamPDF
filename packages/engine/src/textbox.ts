import fontkit, { type Font } from '@cantoo/fontkit';
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib';
import { ExportError } from './errors';
import type { TextAlign, TextContent, TextFont } from './types';

/**
 * Text boxes: text wraps at its chosen size, and only goes smaller once it has filled the
 * box. Layout lives here so the screen and the exported PDF wrap and size the text identically. Both
 * use the bundled fonts (`packages/engine/fonts`): the app loads their bytes and registers
 * them, which keeps the engine free of files and URLs.
 */

/** The fonts offered, in menu order. `family` is the CSS family the app loads them under. */
export const TEXT_FONTS: { id: TextFont; label: string; family: string }[] = [
  { id: 'inter', label: 'Inter', family: 'DP Inter' },
  { id: 'condensed', label: 'Roboto Condensed', family: 'DP Condensed' },
  { id: 'serif', label: 'Noto Serif', family: 'DP Serif' },
  { id: 'hand', label: 'Patrick Hand', family: 'DP Hand' },
  { id: 'mono', label: 'JetBrains Mono', family: 'DP Mono' },
];

/** Not offered: supplies the symbols a chosen font lacks (Ω, √, →...). */
const SYMBOLS = 'symbols';
export const SYMBOL_FAMILY = 'DP Symbols';
export type FontId = TextFont | typeof SYMBOLS;
export const FONT_IDS: FontId[] = [...TEXT_FONTS.map((f) => f.id), SYMBOLS];

/** Shown for characters no bundled font has, so the box and the PDF never disagree. */
const MISSING = '□';

export const TEXT_LINE_HEIGHT = 1.25;
export const TEXT_MIN_SIZE = 3;
export const TEXT_MAX_SIZE = 200;

/** Pure advance widths: kerning and ligatures off in the PDF and on screen alike. */
const SHAPING_OFF = { liga: false, clig: false, dlig: false, calt: false, kern: false };
/** The same for CSS. */
export const TEXT_CSS_FEATURES = '"liga" 0, "clig" 0, "dlig" 0, "calt" 0, "kern" 0';

interface LoadedFont {
  bytes: Uint8Array;
  face: Font;
  /** Advance width per character, in em. */
  widths: Map<string, number>;
}

const fonts = new Map<FontId, LoadedFont>();

export function registerTextFonts(files: Record<FontId, Uint8Array>): void {
  for (const id of FONT_IDS) {
    const face = fontkit.create(files[id]);
    if (!face || !('unitsPerEm' in face)) throw new ExportError(`The font "${id}" could not be read.`);
    fonts.set(id, { bytes: files[id], face, widths: new Map() });
  }
}

export const textFontsLoaded = () => fonts.size === FONT_IDS.length;

function loaded(id: FontId): LoadedFont {
  const f = fonts.get(id);
  if (!f) throw new ExportError('The fonts for text boxes are not loaded.');
  return f;
}

/** Embed a bundled font (subset to what's used) into a PDF. */
export function embedTextFont(doc: PDFDocument, id: FontId): Promise<PDFFont> {
  doc.registerFontkit(fontkit);
  return doc.embedFont(loaded(id).bytes, { subset: true, features: SHAPING_OFF });
}

function widthOf(f: LoadedFont, ch: string): number {
  let w = f.widths.get(ch);
  if (w === undefined) {
    w = (f.face.glyphForCodePoint(ch.codePointAt(0)!)?.advanceWidth ?? 0) / f.face.unitsPerEm;
    f.widths.set(ch, w);
  }
  return w;
}

interface Piece {
  ch: string;
  font: FontId;
  width: number;
}

const has = (f: LoadedFont, ch: string) => f.face.hasGlyphForCodePoint(ch.codePointAt(0)!);

function piecesOf(text: string, primary: TextFont): Piece[] {
  const main = loaded(primary);
  const sym = loaded(SYMBOLS);
  return [...text].map((c) => {
    if (has(main, c)) return { ch: c, font: primary, width: widthOf(main, c) };
    const ch = has(sym, c) ? c : MISSING;
    return { ch, font: SYMBOLS, width: widthOf(sym, ch) };
  });
}

interface Token {
  pieces: Piece[];
  width: number;
  space: boolean;
}

const tokenize = (paragraph: string, font: TextFont): Token[] =>
  [...paragraph.matchAll(/ +|[^ ]+/g)].map((m) => {
    const pieces = piecesOf(m[0], font);
    return { pieces, width: pieces.reduce((n, p) => n + p.width, 0), space: m[0][0] === ' ' };
  });

const paragraphsOf = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');

const trimEnd = (line: Piece[]) => {
  while (line.at(-1)?.ch === ' ') line.pop();
  return line;
};

/** Break paragraphs into lines no wider than `limit` (em). A word wider than that is split. */
function wrap(paragraphs: Token[][], limit: number): Piece[][] {
  const lines: Piece[][] = [];
  for (const tokens of paragraphs) {
    let line: Piece[] = [];
    let width = 0;
    const flush = () => {
      lines.push(trimEnd(line));
      line = [];
      width = 0;
    };
    for (const t of tokens) {
      if (!t.space && width + t.width > limit && line.some((p) => p.ch !== ' ')) flush();
      if (!t.space && t.width > limit) {
        for (const p of t.pieces) {
          if (width + p.width > limit && line.length) flush();
          line.push(p);
          width += p.width;
        }
        continue;
      }
      line.push(...t.pieces);
      width += t.width;
    }
    lines.push(trimEnd(line));
  }
  return lines;
}

/** Inner margin between the box edge and the text, in points. */
export const textPadding = (width: number, height: number) => Math.min(4, width / 8, height / 8);

export interface TextRun {
  font: FontId;
  text: string;
  /** Left edge in the box, in points. */
  x: number;
}

export interface TextLayout {
  /** Font size in points. */
  size: number;
  /** Baseline of each line from the box top, in points. */
  lines: { y: number; runs: TextRun[] }[];
}

type TextForLayout = Pick<TextContent, 'text' | 'font' | 'align' | 'size'>;

/** Text in a box of `width` x `height` points, at its chosen size or the largest below it that fits. */
export function layoutTextBox(c: TextForLayout, width: number, height: number): TextLayout {
  const pad = textPadding(width, height);
  const innerW = Math.max(1, width - 2 * pad);
  const innerH = Math.max(1, height - 2 * pad);
  const paragraphs = paragraphsOf(c.text).map((p) => tokenize(p, c.font));
  const longest = Math.max(0, ...paragraphs.flat().filter((t) => !t.space).map((t) => t.width));

  const fits = (size: number) =>
    longest * size <= innerW && wrap(paragraphs, innerW / size).length * TEXT_LINE_HEIGHT * size <= innerH;

  const wanted = Math.min(TEXT_MAX_SIZE, Math.max(TEXT_MIN_SIZE, c.size));
  let size = TEXT_MIN_SIZE;
  if (fits(wanted)) size = wanted;
  else if (fits(TEXT_MIN_SIZE)) {
    let lo = TEXT_MIN_SIZE;
    let hi = wanted;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    size = Math.floor(lo * 10) / 10;
  }

  const face = loaded(c.font).face;
  const ascent = face.ascent / face.unitsPerEm;
  const descent = -face.descent / face.unitsPerEm;
  const leading = (TEXT_LINE_HEIGHT - (ascent + descent)) / 2;

  const lines: TextLayout['lines'] = [];
  wrap(paragraphs, innerW / size).forEach((pieces, k) => {
    const top = pad + k * TEXT_LINE_HEIGHT * size;
    // Past the minimum size text can still overflow: the box stays, the rest is cut off.
    if (k > 0 && top + TEXT_LINE_HEIGHT * size > height) return;
    const lineWidth = pieces.reduce((n, p) => n + p.width, 0) * size;
    let x = alignedX(c.align, pad, innerW, lineWidth);
    const runs: TextRun[] = [];
    for (const p of pieces) {
      const last = runs.at(-1);
      if (last?.font === p.font) last.text += p.ch;
      else runs.push({ font: p.font, text: p.ch, x });
      x += p.width * size;
    }
    lines.push({ y: top + (leading + ascent) * size, runs });
  });
  return { size, lines };
}

/** The padding of a box too tall for its height to matter. */
const widePadding = (width: number) => Math.min(4, width / 8);

/**
 * The smallest size of box, no smaller than `width` x `height`, that shows `c` at its chosen
 * size. A little spare height keeps rounded coordinates from tipping it over the edge.
 */
export function textBoxSizeFor(c: TextForLayout, width: number, height = 0): { width: number; height: number } {
  const size = Math.min(TEXT_MAX_SIZE, Math.max(TEXT_MIN_SIZE, c.size));
  const paragraphs = paragraphsOf(c.text).map((p) => tokenize(p, c.font));
  const longest = Math.max(0, ...paragraphs.flat().filter((t) => !t.space).map((t) => t.width));
  const w = Math.max(width, Math.ceil(longest * size + 2 * widePadding(width) + 0.5));
  const lines = wrap(paragraphs, (w - 2 * widePadding(w)) / size).length;
  return { width: w, height: Math.max(height, Math.ceil(lines * TEXT_LINE_HEIGHT * size + 2 * widePadding(w) + 0.5)) };
}

function alignedX(align: TextAlign, pad: number, innerW: number, lineWidth: number): number {
  if (align === 'center') return pad + (innerW - lineWidth) / 2;
  if (align === 'right') return pad + innerW - lineWidth;
  return pad;
}

/** A box's top-left corner, size in points and unit vectors along its top and left edges. */
export interface BoxFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
}

export function boxFrame(points: readonly number[]): BoxFrame {
  const [x = 0, y = 0, rx = 0, ry = 0, bx = 0, by = 0] = points;
  const width = Math.hypot(rx - x, ry - y);
  const height = Math.hypot(bx - x, by - y);
  return { x, y, width, height, ux: (rx - x) / (width || 1), uy: (ry - y) / (width || 1), vx: (bx - x) / (height || 1), vy: (by - y) / (height || 1) };
}
