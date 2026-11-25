import { newId, onMarkup, quadsOf, type Annotation, type MarkupType } from '@dreampdf/engine';
import { useStore } from '../store';
import { toPdfPoint, type Viewport } from './geometry';

/** Marking selected text: from the browser's selection to highlight / underline / strike-out marks. */

type Pt = [number, number];
/** Corners as the text reads, in PDF user space. */
interface Piece {
  tl: Pt;
  tr: Pt;
  bl: Pt;
  br: Pt;
}

const measure = document.createElement('canvas').getContext('2d')!;

/** Where part of a text layer's span is on its page, whatever its angle. */
function pieceOf(span: HTMLElement, from: number, to: number, layer: HTMLElement, page: HTMLElement, vp: Viewport): Piece {
  const cs = getComputedStyle(span);
  const text = span.textContent ?? '';
  measure.font = `${cs.fontSize} ${cs.fontFamily}`;
  const x0 = measure.measureText(text.slice(0, from)).width;
  const x1 = measure.measureText(text.slice(0, to)).width;
  const h = parseFloat(cs.fontSize);
  // Span -> layer -> page as seen -> PDF. (Both transforms are about the top-left corner.)
  const inLayer = new DOMMatrix().translate(parseFloat(cs.left) || 0, parseFloat(cs.top) || 0).multiply(new DOMMatrix(cs.transform));
  const m = new DOMMatrix(getComputedStyle(layer).transform).multiply(inLayer);
  const scale = page.offsetWidth / vp.width;
  const at = (x: number, y: number): Pt => {
    const p = m.transformPoint({ x, y });
    return toPdfPoint(vp, p.x / scale, p.y / scale);
  };
  // Letters fill the box from a little below its top to a little above its bottom.
  return { tl: at(x0, h * 0.04), tr: at(x1, h * 0.04), bl: at(x0, h), br: at(x1, h) };
}

/** Pieces that carry on from each other along a line become one. */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    const a = out.at(-1);
    if (a) {
      const [dx, dy] = [a.br[0] - a.bl[0], a.br[1] - a.bl[1]];
      const len = Math.hypot(dx, dy) || 1;
      const [ux, uy] = [dx / len, dy / len];
      const ha = Math.hypot(a.tl[0] - a.bl[0], a.tl[1] - a.bl[1]);
      const hp = Math.hypot(p.tl[0] - p.bl[0], p.tl[1] - p.bl[1]);
      const along = (p.bl[0] - a.br[0]) * ux + (p.bl[1] - a.br[1]) * uy;
      const across = Math.abs((p.bl[1] - a.br[1]) * ux - (p.bl[0] - a.br[0]) * uy);
      if (across < ha * 0.3 && along > -ha * 0.4 && along < ha * 1.3 && Math.max(ha, hp) < Math.min(ha, hp) * 1.35) {
        out[out.length - 1] = { tl: a.tl, bl: a.bl, tr: p.tr, br: p.br };
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

/** The selected text on each page it touches, as mark points. */
export function selectedPoints(vpOf: (pageId: string) => Viewport | undefined): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return found;
  const range = sel.getRangeAt(0);
  const pieces = new Map<string, Piece[]>();
  const add = (node: Text) => {
    const span = node.parentElement;
    const layer = span?.closest<HTMLElement>('.page-text .textLayer');
    const page = layer?.closest<HTMLElement>('[data-reader-page]');
    const vp = page && vpOf(page.dataset.readerPage!);
    if (!span || !layer || !page || !vp) return;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    const part = node.data.slice(from, to);
    if (!part.trim()) return;
    const start = from + part.search(/\S/);
    const list = pieces.get(page.dataset.readerPage!) ?? [];
    list.push(pieceOf(span, start, from + part.trimEnd().length, layer, page, vp));
    pieces.set(page.dataset.readerPage!, list);
  };
  const root = range.commonAncestorContainer;
  if (root instanceof Text) add(root);
  else {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (range.intersectsNode(walk.currentNode)) add(walk.currentNode as Text);
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  for (const [id, list] of pieces) found.set(id, joined(list).flatMap((p) => [...p.tl, ...p.tr, ...p.bl, ...p.br].map(round)));
  return found;
}

/** Stretch the selection over whole words, as a highlighter pen is used. */
export function snapToWords() {
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  const range = sel.getRangeAt(0).cloneRange();
  const { startContainer: a, endContainer: b } = range;
  if (a instanceof Text) {
    let i = range.startOffset;
    if (i < a.length && /\S/.test(a.data[i]!)) while (i > 0 && /\S/.test(a.data[i - 1]!)) i--;
    range.setStart(a, i);
  }
  if (b instanceof Text) {
    let i = range.endOffset;
    if (i > 0 && /\S/.test(b.data[i - 1]!)) while (i < b.length && /\S/.test(b.data[i]!)) i++;
    range.setEnd(b, i);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Marks made or clicked together: one per page the text is on. Changes with `step` join its undo step. */
export interface MarkedText {
  marks: { pageId: string; id: string }[];
  step: string;
}

/** Mark the selected text, as one undo step. Marks of the same kind it covers are replaced. */
export function markSelection(type: MarkupType, vpOf: (pageId: string) => Viewport | undefined): MarkedText | null {
  const s = useStore.getState();
  const color = type === 'highlight' ? s.highlightColor : s.penColor;
  const found = selectedPoints(vpOf);
  const step = `markup-${newId('g')}`;
  const marks: MarkedText['marks'] = [];
  for (const [pageId, points] of found) {
    const covered = (a: Annotation) =>
      a.markup?.type === type && quadsOf(a.points).every((q) => onMarkup(points, (q.tl[0] + q.br[0]) / 2, (q.tl[1] + q.br[1]) / 2));
    const mark: Annotation = { id: newId('a'), kind: 'markup', color, width: 0, points, markup: { type } };
    s.setAnnotations(pageId, (list) => [...list.filter((a) => !covered(a)), mark], step);
    marks.push({ pageId, id: mark.id });
  }
  return marks.length ? { marks, step } : null;
}

// ---- the bar over selected text --------------------------------------------------

const BAR_KEY = 'dreampdf.selectionBar';
export const selectionBarOn = () => {
  try {
    return localStorage.getItem(BAR_KEY) !== '0';
  } catch {
    return true;
  }
};
export const setSelectionBar = (on: boolean) => {
  try {
    localStorage.setItem(BAR_KEY, on ? '1' : '0');
  } catch {
    /* storage unavailable */
  }
};
