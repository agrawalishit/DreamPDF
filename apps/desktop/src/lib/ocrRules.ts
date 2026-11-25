/**
 * What to keep of what was read, and which part of the picture to read. Pure (no DOM, no
 * imports), so `scripts/ocr-bench` runs this very file in Node: measure any change here with it
 * (docs/ocr.md).
 */

export interface RatedLine {
  /** 0-100. */
  confidence: number;
  words: { text: string }[];
}

/**
 * A page whose characters average this is print or very neat writing: measured 98-100, bad
 * photos included. Ordinary handwriting is 85-96, notes full of drawings 65-90.
 */
const PRINT_PAGE_CONFIDENCE = 97;
const MIN_PRINT_LINE_CONFIDENCE = 70;
/** On any other page: lines read right score 85-100, drawings and show-through 25-85. */
const MIN_LINE_CONFIDENCE = 85;
/** A few characters are easily imagined in a drawing, so they need to be surer. */
const SHORT = 3;
const MIN_SHORT_CONFIDENCE = 95;
/** A page needs at least this many kept words to count as read. */
export const MIN_WORDS = 4;

const charsOf = (l: RatedLine) => l.words.reduce((n, w) => n + w.text.length, 0);

/** How sure the engine is of a page, over its characters. */
export function pageConfidence(lines: RatedLine[]): number {
  let weighted = 0;
  let chars = 0;
  for (const l of lines) {
    const n = charsOf(l);
    weighted += l.confidence * n;
    chars += n;
  }
  return chars ? weighted / chars : 0;
}

export const isPrint = (confidence: number) => confidence >= PRINT_PAGE_CONFIDENCE;

export function keepLine(line: RatedLine, print: boolean): boolean {
  const text = line.words.map((w) => w.text).join('');
  // A lone dash or colon is usually a speck or part of a rule.
  if (!/[\p{L}\p{N}]/u.test(text)) return print && line.confidence >= MIN_SHORT_CONFIDENCE;
  if (print) return line.confidence >= MIN_PRINT_LINE_CONFIDENCE;
  return line.confidence >= (charsOf(line) <= SHORT ? MIN_SHORT_CONFIDENCE : MIN_LINE_CONFIDENCE);
}

/**
 * The page without its white border, in pixels, or null to use all of it (`px` is RGBA, one
 * pixel per entry). An image opened in DreamPDF sits on a white page; without the border, more
 * of the line finder's limited resolution goes to the text.
 */
export function borderBox(px: Uint32Array, w: number, h: number): { left: number; top: number; width: number; height: number } | null {
  const white = (i: number) => {
    const v = px[i]!;
    return (v & 255) > 244 && ((v >> 8) & 255) > 244 && ((v >> 16) & 255) > 244;
  };
  const rowWhite = (y: number) => {
    for (let i = y * w, end = i + w; i < end; i++) if (!white(i)) return false;
    return true;
  };
  let y0 = 0;
  while (y0 < h && rowWhite(y0)) y0++;
  if (y0 === h) return null;
  let y1 = h - 1;
  while (rowWhite(y1)) y1--;
  const colWhite = (x: number) => {
    for (let y = y0; y <= y1; y++) if (!white(y * w + x)) return false;
    return true;
  };
  let x0 = 0;
  while (colWhite(x0)) x0++;
  let x1 = w - 1;
  while (colWhite(x1)) x1--;
  const pad = 12;
  const left = Math.max(0, x0 - pad);
  const top = Math.max(0, y0 - pad);
  const width = Math.min(w, x1 + 1 + pad) - left;
  const height = Math.min(h, y1 + 1 + pad) - top;
  return width >= w && height >= h ? null : { left, top, width, height };
}
