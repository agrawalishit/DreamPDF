import { useEffect, useReducer, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { newId, type Annotation } from '@dreampdf/engine';
import { toPdfPoint } from '../../lib/geometry';
import { haptic } from '../../lib/haptics';
import { useStore } from '../../store';
import { readerApi, type PageContext } from '../ReadView';
import { CopyIcon } from '../icons';
import { cx } from '../ui';

/**
 * Text selection on a phone, done by DreamPDF itself.
 *
 * The browser's own long-press selection works poorly on a PDF's text layer (absolutely
 * placed, stretched spans with gaps): it grabbed text elsewhere on the page, handles
 * couldn't come back, and it was slow to start. Here a page's words are measured once
 * (in page points, so zooming doesn't matter), a hold picks the nearest word, and the
 * handles move word by word while following the finger.
 */

/** A word on the page, in visible page points (as the page looks, any rotation applied). */
interface Word {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Selection {
  pageId: string;
  words: Word[];
  /** First and last selected word (a <= b). */
  a: number;
  b: number;
}

interface TextSelState {
  sel: Selection | null;
  /** A handle (or the finger right after the hold) is moving. */
  dragging: boolean;
  set(sel: Selection | null): void;
}

export const useTextSel = create<TextSelState>()((set) => ({
  sel: null,
  dragging: false,
  set: (sel) => set({ sel }),
}));

export const clearTextSelection = () => useTextSel.setState({ sel: null, dragging: false });

const pageEl = (pageId: string) => document.querySelector<HTMLElement>(`[data-reader-page="${pageId}"]`);

/** Every word of a page's text layer, in reading order. */
function wordsOf(layer: Element, ctx: PageContext): Word[] {
  const out: Word[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const re = /\S+/g;
    for (let m = re.exec(node.data); m; m = re.exec(node.data)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width < 0.5 || r.height < 0.5) continue;
      const [x0, y0] = ctx.toVisible({ clientX: r.left, clientY: r.top });
      const [x1, y1] = ctx.toVisible({ clientX: r.right, clientY: r.bottom });
      out.push({ text: m[0], x0, y0, x1, y1 });
    }
  }
  return readingOrder(out);
}

/**
 * Words as they're read: lines top to bottom, words left to right. A PDF stores text in
 * whatever order it was written, often not this, and selecting "from here to there" by
 * that order picked up words from other lines.
 */
function readingOrder(words: Word[]): Word[] {
  const mid = (w: Word) => (w.y0 + w.y1) / 2;
  const lines: { y: number; h: number; words: Word[] }[] = [];
  for (const w of [...words].sort((p, q) => mid(p) - mid(q))) {
    const h = w.y1 - w.y0;
    const line = lines.at(-1);
    if (line && Math.abs(mid(w) - line.y) < Math.min(h, line.h) * 0.5) {
      line.words.push(w);
      line.y = (line.y * (line.words.length - 1) + mid(w)) / line.words.length;
    } else lines.push({ y: mid(w), h, words: [w] });
  }
  return lines.flatMap((l) => l.words.sort((p, q) => p.x0 - q.x0));
}

/** The word nearest a point, preferring the same line; with its distance in points. */
function nearest(words: Word[], x: number, y: number): [number, number] {
  let best = -1;
  let bestD = Infinity;
  words.forEach((w, i) => {
    const dx = x < w.x0 ? w.x0 - x : x > w.x1 ? x - w.x1 : 0;
    // From the middle of the line, not its box: boxes of neighbouring lines nearly touch,
    // and edge distances let a point beside one line pick the line above.
    const dy = Math.max(0, Math.abs(y - (w.y0 + w.y1) / 2) - (w.y1 - w.y0) * 0.25);
    // Staying on the finger's line matters most: past the end of a short line, the
    // selection runs to that line's end rather than jumping to a longer line nearby.
    const d = dx + dy * 8;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return [best, bestD];
}

const sameLine = (p: Word, q: Word) => Math.abs((p.y0 + p.y1) / 2 - (q.y0 + q.y1) / 2) < Math.min(p.y1 - p.y0, q.y1 - q.y0) * 0.6;

/** The selected words as lines (one box per line), in visible page points. */
export function selectedLines(sel: Selection) {
  const lines: { x0: number; x1: number; y0: number; y1: number }[] = [];
  let prev: Word | null = null;
  for (let i = sel.a; i <= sel.b; i++) {
    const w = sel.words[i]!;
    const line = lines.at(-1);
    if (line && prev && sameLine(prev, w) && w.x0 >= prev.x0) {
      line.x0 = Math.min(line.x0, w.x0);
      line.x1 = Math.max(line.x1, w.x1);
      line.y0 = Math.min(line.y0, w.y0);
      line.y1 = Math.max(line.y1, w.y1);
    } else lines.push({ x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1 });
    prev = w;
  }
  return lines;
}

/** The selected text: spaces between words, line breaks between lines. */
export function selectedText(sel: Selection): string {
  let s = '';
  for (let i = sel.a; i <= sel.b; i++) {
    const w = sel.words[i]!;
    const prev = sel.words[i - 1];
    if (i > sel.a && prev) {
      if (!sameLine(prev, w) || w.x0 < prev.x0) s += '\n';
      // Pieces of one word (the PDF split it) join without a space.
      else if (w.x0 - prev.x1 > (w.y1 - w.y0) * 0.12) s += ' ';
    }
    s += w.text;
  }
  return s;
}

/**
 * A hold at a spot: select the word there. Returns false when there's no text near, so
 * the hold can mean something else.
 */
export function startTextSelection(clientX: number, clientY: number): boolean {
  const ctx = readerApi.pageAt?.(clientX, clientY);
  if (!ctx) return false;
  const [x, y] = ctx.toVisible({ clientX, clientY });
  if (x < 0 || y < 0 || x > ctx.vp.width || y > ctx.vp.height) return false;
  const layer = pageEl(ctx.pageId)?.querySelector('.textLayer');
  if (!layer) return false;
  const words = wordsOf(layer, ctx);
  if (!words.length) return false;
  const zoom = useStore.getState().zoom;
  const [i, d] = nearest(words, x, y);
  // Within about a fingertip of a word.
  if (i < 0 || d * zoom > 28) return false;
  haptic.medium();
  useTextSel.setState({ sel: { pageId: ctx.pageId, words, a: i, b: i }, dragging: false });
  return true;
}

/** Move one end of the selection to the word nearest a point; the ends swap if they cross. */
function moveEnd(end: 'a' | 'b', x: number, y: number): 'a' | 'b' {
  const { sel } = useTextSel.getState();
  if (!sel) return end;
  const [i] = nearest(sel.words, x, y);
  if (i < 0) return end;
  let { a, b } = sel;
  let which = end;
  if (end === 'a') {
    if (i > b) [a, b, which] = [b, i, 'b'];
    else a = i;
  } else if (i < a) [a, b, which] = [i, a, 'a'];
  else b = i;
  if (a !== sel.a || b !== sel.b) {
    haptic.select();
    useTextSel.setState({ sel: { ...sel, a, b } });
  }
  return which;
}

/**
 * Right after the hold, moving the same finger stretches the selection (as on Android),
 * instead of scrolling. Call from the hold; it follows that pointer until it lifts.
 */
export function followFinger(pointerId: number) {
  let end: 'a' | 'b' = 'b';
  const ctx = () => {
    const sel = useTextSel.getState().sel;
    return sel ? readerApi.pageContext?.(sel.pageId) : null;
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    const c = ctx();
    if (!c) return;
    if (!useTextSel.getState().dragging) useTextSel.setState({ dragging: true });
    const [x, y] = c.toVisible(e);
    end = moveEnd(end, x, y);
  };
  const stopScroll = (e: TouchEvent) => e.preventDefault();
  const done = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', done);
    window.removeEventListener('pointercancel', done);
    window.removeEventListener('touchmove', stopScroll);
    useTextSel.setState({ dragging: false });
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', done);
  window.addEventListener('pointercancel', done);
  window.addEventListener('touchmove', stopScroll, { passive: false });
}

/** The selection drawn on its page: soft blue boxes per line, and two handles. */
export function TextSelectionLayer() {
  const sel = useTextSel((s) => s.sel);
  const zoom = useStore((s) => s.zoom);
  const doc = useStore((s) => s.docs.find((d) => d.id === s.activeId));
  const tool = useStore((s) => s.tool);
  // The page element can be re-created (zoom, scrolling far away): look it up each render.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!sel) return;
    const t = window.setInterval(rerender, 400);
    return () => window.clearInterval(t);
  }, [sel]);
  // Another file, another view, a drawing tool, or the page gone: the selection goes.
  useEffect(() => {
    if (sel && (!doc || doc.view !== 'read' || !doc.pages.some((p) => p.id === sel.pageId) || (tool !== 'pointer' && tool !== 'hand'))) clearTextSelection();
  }, [sel, doc, tool]);

  const [drag, setDrag] = useState<{ which: 'a' | 'b'; x: number; y: number } | null>(null);
  const grab = useRef<{ dx: number; dy: number; which: 'a' | 'b' } | null>(null);
  const host = sel ? pageEl(sel.pageId) : null;
  if (!sel || !host) return null;

  const lines = selectedLines(sel);
  const first = lines[0]!;
  const last = lines.at(-1)!;
  // Where each handle hangs: under the start of the first line and the end of the last.
  const anchor = { a: { x: first.x0, y: first.y1 }, b: { x: last.x1, y: last.y1 } };

  const down = (e: RPointerEvent, which: 'a' | 'b') => {
    e.stopPropagation();
    e.preventDefault();
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const ctx = readerApi.pageContext?.(sel.pageId);
    if (!ctx) return;
    const [x, y] = ctx.toVisible(e);
    grab.current = { dx: anchor[which].x - x, dy: anchor[which].y - y, which };
    setDrag({ which, x: anchor[which].x, y: anchor[which].y });
    useTextSel.setState({ dragging: true });
    haptic.light();
  };
  const move = (e: RPointerEvent) => {
    const g = grab.current;
    const ctx = readerApi.pageContext?.(sel.pageId);
    if (!g || !ctx) return;
    const [fx, fy] = ctx.toVisible(e);
    const x = fx + g.dx;
    const y = fy + g.dy;
    // Aim at the middle of the line the handle hangs under.
    const lineH = Math.max(4, (g.which === 'a' ? first.y1 - first.y0 : last.y1 - last.y0) || 10);
    g.which = moveEnd(g.which, x, y - lineH / 2);
    setDrag({ which: g.which, x, y });
  };
  const up = () => {
    grab.current = null;
    setDrag(null);
    useTextSel.setState({ dragging: false });
  };

  const handle = (which: 'a' | 'b') => {
    const live = drag?.which === which ? drag : null;
    const p = live ?? anchor[which];
    return (
      <div
        key={which}
        className="absolute z-40 touch-none"
        // A fingertip-sized grab area around the small visible handle.
        style={{ left: p.x * zoom + (which === 'a' ? -34 : -10), top: p.y * zoom - 6, width: 44, height: 44, transition: live ? 'none' : 'left 120ms, top 120ms' }}
        onPointerDown={(e) => down(e, which)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <span
          className={cx(
            'anim-pop absolute top-1.5 block h-[22px] w-[22px] bg-accent-500 shadow-md transition-transform duration-150 ease-out',
            which === 'a' ? 'right-2.5 rounded-full rounded-tr-none' : 'left-2.5 rounded-full rounded-tl-none',
            live && 'scale-125 shadow-lg ring-4 ring-accent-500/25',
          )}
          style={{ transformOrigin: which === 'a' ? 'top right' : 'top left' }}
        />
      </div>
    );
  };

  return createPortal(
    <>
      {lines.map((l, i) => (
        <div
          key={i}
          className="anim-fade pointer-events-none absolute z-30 rounded-[2px] bg-accent-500/30 mix-blend-multiply transition-[left,top,width,height] duration-100 dark:mix-blend-normal"
          style={{ left: l.x0 * zoom - 1, top: l.y0 * zoom, width: (l.x1 - l.x0) * zoom + 2, height: (l.y1 - l.y0) * zoom }}
        />
      ))}
      {handle('a')}
      {handle('b')}
    </>,
    host,
  );
}

// ---- what to do with it ------------------------------------------------------

type Markup = 'highlight' | 'underline' | 'strike';

/** Copy, select all, highlight, underline or strike out, from a bar over the selection. */
export function TextSelectionBar() {
  const sel = useTextSel((s) => s.sel);
  const dragging = useTextSel((s) => s.dragging);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // Follow the page while it scrolls.
  useEffect(() => {
    if (!sel) return;
    const on = () => rerender();
    document.addEventListener('scroll', on, true);
    return () => document.removeEventListener('scroll', on, true);
  }, [sel]);
  if (!sel || dragging) return null;
  const ctx = readerApi.pageContext?.(sel.pageId);
  if (!ctx) return null;
  const lines = selectedLines(sel);
  const [, top] = ctx.toClient(lines[0]!.x0, lines[0]!.y0);
  const [, bottom] = ctx.toClient(lines.at(-1)!.x1, lines.at(-1)!.y1);
  const [left] = ctx.toClient(Math.min(...lines.map((l) => l.x0)), 0);
  const [right] = ctx.toClient(Math.max(...lines.map((l) => l.x1)), 0);
  const half = 150;
  const x = Math.min(window.innerWidth - half - 8, Math.max(half + 8, (left + right) / 2));
  // Over the selection when there's room under the top bar, else under its handles.
  const y = top > 150 ? top - 60 : Math.min(bottom + 44, window.innerHeight - 150);
  if (bottom < 0 || top > window.innerHeight) return null;

  const copy = async () => {
    const text = selectedText(sel);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    // Android shows its own "Copied to clipboard"; a second message would only repeat it.
    haptic.success();
    clearTextSelection();
  };
  const selectAll = () => {
    haptic.select();
    useTextSel.setState({ sel: { ...sel, a: 0, b: sel.words.length - 1 } });
  };
  const mark = (kind: Markup) => {
    markLines(sel.pageId, selectedLines(sel), kind);
    haptic.light();
    clearTextSelection();
  };

  return createPortal(
    <div
      className="anim-pop fixed z-50 flex -translate-x-1/2 items-center gap-0.5 rounded-2xl border border-line bg-elevated p-1 text-[14px] text-ink shadow-2xl shadow-black/35"
      style={{ left: x, top: y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <BarText onClick={copy}>
        <CopyIcon width={17} height={17} /> Copy
      </BarText>
      <BarText onClick={selectAll}>Select all</BarText>
      <span className="mx-0.5 h-6 w-px bg-line" />
      <BarIcon label="Highlight" onClick={() => mark('highlight')}>
        <span className="rounded px-1 font-semibold text-ink" style={{ background: `${useStore.getState().highlightColor}99` }}>
          A
        </span>
      </BarIcon>
      <BarIcon label="Underline" onClick={() => mark('underline')}>
        <span className="font-semibold underline decoration-2 underline-offset-2">U</span>
      </BarIcon>
      <BarIcon label="Strike out" onClick={() => mark('strike')}>
        <span className="font-semibold line-through decoration-2">S</span>
      </BarIcon>
    </div>,
    document.body,
  );
}

function BarText({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button className="flex h-10 items-center gap-1.5 rounded-xl px-3 whitespace-nowrap active:bg-hover" onClick={onClick}>
      {children}
    </button>
  );
}

function BarIcon({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} className="grid h-10 w-10 place-items-center rounded-xl active:bg-hover" onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * Lines of text as marks, in one undo step: highlights are marker strokes, underlines and
 * strike-outs are lines, so they save, move and erase like any other mark.
 */
function markLines(pageId: string, lines: { x0: number; x1: number; y0: number; y1: number }[], kind: Markup) {
  const st = useStore.getState();
  const ctx = readerApi.pageContext?.(pageId);
  if (!ctx || !lines.length) return;
  const pdf = (x: number, y: number) => toPdfPoint(ctx.vp, x, y);
  const round = (v: number) => Math.round(v * 100) / 100;
  const marks: Annotation[] = lines.map((l) => {
    const h = l.y1 - l.y0;
    if (kind === 'highlight') {
      // Round ends, kept inside the words.
      const inset = Math.min(h * 0.35, (l.x1 - l.x0) / 2);
      const y = (l.y0 + l.y1) / 2;
      return { id: newId('a'), kind: 'highlighter', color: st.highlightColor, width: round(h), points: [...pdf(l.x0 + inset, y), ...pdf(l.x1 - inset, y)] };
    }
    const width = Math.max(0.75, h * 0.08);
    const y = kind === 'underline' ? l.y1 - h * 0.1 : l.y0 + h * 0.55;
    return { id: newId('a'), kind: 'line', color: st.penColor, width: round(width), points: [...pdf(l.x0, y), ...pdf(l.x1, y)] };
  });
  st.setAnnotations(pageId, (list) => [...list, ...marks], `markup-${newId('g')}`);
}
