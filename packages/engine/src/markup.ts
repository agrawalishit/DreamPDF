import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFPage,
} from '@cantoo/pdf-lib';
import type { Annotation, MarkupType } from './types';
import { HIGHLIGHTER_OPACITY } from './types';
import { newId } from './workspace';

/**
 * Highlighted, underlined and struck-out text. Saved as the PDF's own annotations, so other
 * apps see them and they can be changed again later; read back as marks when a file is opened.
 *
 * A mark's `points` are four corners per piece of a line: top-left, top-right, bottom-left,
 * bottom-right, as the text reads (the order Acrobat writes).
 */

const N = (s: string) => PDFName.of(s);
const SUBTYPE: Record<MarkupType, string> = { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut' };
const TYPE = new Map(Object.entries(SUBTYPE).map(([type, sub]) => [sub, type as MarkupType]));
/** Hidden, no view, read-only, locked, locked contents: someone meant these to stay as they are. */
const HANDS_OFF = 2 | 32 | 64 | 128 | 512;

/** One piece of a line: corners as [x, y]. */
export interface Quad {
  tl: [number, number];
  tr: [number, number];
  bl: [number, number];
  br: [number, number];
}

export function quadsOf(points: readonly number[]): Quad[] {
  const out: Quad[] = [];
  for (let i = 0; i + 7 < points.length; i += 8) {
    const p = (k: number): [number, number] => [points[i + k]!, points[i + k + 1]!];
    out.push({ tl: p(0), tr: p(2), bl: p(4), br: p(6) });
  }
  return out;
}

/** The line drawn for an underline or strike-out on a piece, and how thick. */
export function markupLine(q: Quad, type: MarkupType): { from: [number, number]; to: [number, number]; width: number } {
  const up = type === 'strike' ? 0.45 : 0.08;
  const at = (b: [number, number], t: [number, number]): [number, number] => [b[0] + (t[0] - b[0]) * up, b[1] + (t[1] - b[1]) * up];
  return { from: at(q.bl, q.tl), to: at(q.br, q.tr), width: Math.max(0.6, Math.hypot(q.tl[0] - q.bl[0], q.tl[1] - q.bl[1]) * 0.07) };
}

/** Is a point on one of the pieces? */
export function onMarkup(points: readonly number[], x: number, y: number): boolean {
  return quadsOf(points).some(({ tl, tr, bl, br }) => {
    const corners = [tl, tr, br, bl];
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i]!;
      const [bx, by] = corners[(i + 1) % 4]!;
      const s = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
      if (s && sign && s !== sign) return false;
      sign ||= s;
    }
    return true;
  });
}

// ---- reading ------------------------------------------------------------------

const numbers = (a: PDFArray) => a.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0));

function hexOf(c: PDFArray | undefined): string {
  const v = c ? numbers(c) : [];
  const [r, g, b] =
    v.length === 1 ? [v[0]!, v[0]!, v[0]!]
    : v.length === 3 ? (v as [number, number, number])
    : v.length === 4 ? [0, 1, 2].map((i) => (1 - v[i]!) * (1 - v[3]!)) as [number, number, number]
    : [1, 0.92, 0.23];
  return '#' + [r, g, b].map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');
}

const textOf = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : undefined);

/** A page's text markup that can become marks (by place in its /Annots), and popups that belong to it. */
function importable(page: PDFPage): { marks: { index: number; ref: PDFRef; dict: PDFDict; type: MarkupType }[]; popups: number[] } {
  const annots = page.node.Annots();
  const marks: { index: number; ref: PDFRef; dict: PDFDict; type: MarkupType }[] = [];
  const popups: number[] = [];
  if (!annots) return { marks, popups };
  const dicts = annots.asArray().map((o) => {
    const d = page.doc.context.lookup(o);
    return d instanceof PDFDict ? d : null;
  });
  // Ones with replies stay as they are: a mark can't hold a conversation.
  const answered = new Set(dicts.map((d) => d?.get(N('IRT'))?.toString()));
  dicts.forEach((dict, index) => {
    const ref = annots.get(index);
    const sub = dict?.lookup(N('Subtype'));
    const type = sub instanceof PDFName ? TYPE.get(sub.decodeText()) : undefined;
    if (!dict || !type || !(ref instanceof PDFRef) || dict.has(N('IRT')) || answered.has(ref.toString())) return;
    const flags = dict.lookup(N('F'));
    if (flags instanceof PDFNumber && flags.asNumber() & HANDS_OFF) return;
    const quads = dict.lookup(N('QuadPoints'));
    if (!(quads instanceof PDFArray) || quads.size() < 8 || quads.size() % 8) return;
    marks.push({ index, ref, dict, type });
  });
  const mine = new Set(marks.map((m) => m.ref.toString()));
  dicts.forEach((d, index) => {
    if (d?.lookup(N('Subtype')) === N('Popup') && mine.has(d.get(N('Parent'))?.toString() ?? '')) popups.push(index);
  });
  return { marks, popups };
}

export interface PageMarkup {
  /** Marks by page index. */
  marks: Record<number, Annotation[]>;
  /** Their annotations as pdf.js names them, so they aren't drawn twice. */
  ids: string[];
}

/** Text markup already in a PDF, as marks. */
export function readMarkup(doc: PDFDocument): PageMarkup {
  const out: PageMarkup = { marks: {}, ids: [] };
  doc.getPages().forEach((page, i) => {
    let found;
    try {
      found = importable(page).marks;
    } catch {
      return; // a damaged page: its annotations stay as they are
    }
    for (const { ref, dict, type } of found) {
      const points: number[] = [];
      const raw = numbers(dict.lookup(N('QuadPoints')) as PDFArray);
      for (let k = 0; k < raw.length; k += 8) {
        const p = raw.slice(k, k + 8) as [number, number, number, number, number, number, number, number];
        // Some apps go round the corners instead of line by line.
        const round = (p[2] - p[0]) * (p[6] - p[4]) + (p[3] - p[1]) * (p[7] - p[5]) < 0;
        points.push(...(round ? [p[0], p[1], p[2], p[3], p[6], p[7], p[4], p[5]] : p));
      }
      const opacity = dict.lookup(N('CA'));
      const note = textOf(dict.lookup(N('Contents')));
      const author = textOf(dict.lookup(N('T')));
      (out.marks[i] ??= []).push({
        id: newId('a'),
        kind: 'markup',
        color: hexOf(dict.lookupMaybe(N('C'), PDFArray)),
        width: 0,
        points,
        markup: { type, opacity: opacity instanceof PDFNumber ? opacity.asNumber() : 1, ...(note && { note }), ...(author && { author }) },
      });
      out.ids.push(`${ref.objectNumber}R${ref.generationNumber || ''}`);
    }
  });
  return out;
}

/** Take the annotations that became marks off a page copied from `original` (same order of /Annots). */
export function stripMarkup(copy: PDFPage, original: PDFPage): void {
  const { marks, popups } = importable(original);
  const annots = copy.node.Annots();
  if (!annots || !marks.length) return;
  const ctx = copy.doc.context;
  for (const i of [...marks.map((m) => m.index), ...popups].sort((a, b) => b - a)) {
    const ref = annots.get(i);
    annots.remove(i);
    if (!(ref instanceof PDFRef)) continue;
    // Gone from the file too, not just from the page.
    const dict = ctx.lookup(ref);
    const ap = dict instanceof PDFDict ? dict.lookupMaybe(N('AP'), PDFDict)?.get(N('N')) : undefined;
    if (ap instanceof PDFRef && ctx.lookup(ap) instanceof PDFStream) ctx.delete(ap);
    ctx.delete(ref);
  }
  if (!annots.size()) copy.node.delete(N('Annots'));
}

// ---- writing ------------------------------------------------------------------

const n = (v: number) => Math.round(v * 1000) / 1000;

/** Add a mark to a page as an annotation that looks the same in every app. */
export function addMarkup(page: PDFPage, a: Annotation): void {
  const m = a.markup;
  const quads = quadsOf(a.points);
  if (!m || !quads.length) return;
  const ctx = page.doc.context;
  const rgb = [1, 3, 5].map((i) => n(parseInt(a.color.slice(i, i + 2), 16) / 255 || 0));
  const opacity = m.opacity ?? (m.type === 'highlight' ? HIGHLIGHTER_OPACITY : 1);
  let content = '/G gs\n';
  if (m.type === 'highlight') {
    content += `${rgb.join(' ')} rg\n`;
    for (const { tl, tr, bl, br } of quads) content += `${[tl, tr, br, bl].map(([x, y], i) => `${n(x)} ${n(y)} ${i ? 'l' : 'm'}`).join(' ')} h f\n`;
  } else {
    content += `${rgb.join(' ')} RG\n`;
    for (const q of quads) {
      const { from, to, width } = markupLine(q, m.type);
      content += `${n(width)} w ${n(from[0])} ${n(from[1])} m ${n(to[0])} ${n(to[1])} l S\n`;
    }
  }
  const xs = a.points.filter((_, i) => i % 2 === 0);
  const ys = a.points.filter((_, i) => i % 2 === 1);
  const rect = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1].map(n);
  const look = ctx.register(
    ctx.flateStream(content, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: rect,
      Resources: { ExtGState: { G: { Type: 'ExtGState', BM: m.type === 'highlight' ? 'Multiply' : 'Normal', ca: opacity, CA: opacity } } },
    }),
  );
  const annot = ctx.obj({
    Type: 'Annot',
    Subtype: SUBTYPE[m.type],
    Rect: rect,
    QuadPoints: a.points.map(n),
    C: rgb,
    CA: opacity,
    F: 4, // printed too
    AP: { N: look },
  });
  annot.set(N('NM'), PDFString.of(newId('dreampdf')));
  annot.set(N('P'), page.ref);
  annot.set(N('M'), PDFString.fromDate(new Date()));
  if (m.note) annot.set(N('Contents'), PDFHexString.fromText(m.note));
  if (m.author) annot.set(N('T'), PDFHexString.fromText(m.author));
  page.node.addAnnot(ctx.register(annot));
}
