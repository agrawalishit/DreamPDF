import { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { newId, onMarkup, type Annotation, type MarkupType } from '@dreampdf/engine';
import { toPdfPoint } from '../lib/geometry';
import { comboOf, keyLabel, matches, type ShortcutId } from '../lib/shortcuts';
import { project } from '../lib/snap';
import { markSelection, selectionBarOn, snapToWords, type MarkedText } from '../lib/textMarkup';
import { HIGHLIGHT_COLORS, INK_COLORS, useActiveDoc, useStore } from '../store';
import { CopyIcon, TrashIcon } from './icons';
import { pageUnder, readerApi } from './ReadView';
import { IconButton, cx } from './ui';
import { tip } from './parts/tip';

/**
 * Highlight, underline and strike out text: a small bar over text that was just selected, and
 * one over marked text that was clicked. The highlighter tool marks what it selects at once.
 */

/** Over selected text, or over marks (just made from a selection, whose `text` can still be copied, or clicked). */
type Shown = { mode: 'selection' } | ({ mode: 'mark'; text?: string } & MarkedText);

const KEYS: [ShortcutId, MarkupType][] = [
  ['highlightText', 'highlight'],
  ['underlineText', 'underline'],
  ['strikeText', 'strike'],
];
const LABEL: Record<MarkupType, string> = { highlight: 'Highlight', underline: 'Underline', strike: 'Strike out' };
const KEY: Record<MarkupType, ShortcutId> = { highlight: 'highlightText', underline: 'underlineText', strike: 'strikeText' };

const vpOf = (pageId: string) => readerApi.pageContext?.(pageId)?.vp;

/** Is text on a page selected? */
function hasSelection() {
  const sel = document.getSelection();
  return !!sel && !sel.isCollapsed && !!sel.anchorNode?.parentElement?.closest('.page-text') && !!sel.toString().trim();
}

/** Where the selection or a mark is on screen. */
function boundsOf(shown: Shown, marks: { pageId: string; mark: Annotation }[]): DOMRect | null {
  if (shown.mode === 'selection') {
    const sel = document.getSelection();
    if (!sel?.rangeCount) return null;
    const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    const [x0, y0] = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top))];
    return new DOMRect(x0, y0, Math.max(...rects.map((r) => r.right)) - x0, Math.max(...rects.map((r) => r.bottom)) - y0);
  }
  const pts: [number, number][] = [];
  for (const { pageId, mark } of marks) {
    const ctx = readerApi.pageContext?.(pageId);
    if (!ctx) continue;
    for (let i = 0; i + 1 < mark.points.length; i += 2) pts.push(ctx.toClient(...project(ctx.vp, mark.points[i]!, mark.points[i + 1]!)));
  }
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return new DOMRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** The marked text at a spot on screen. */
function markAt(x: number, y: number): { pageId: string; id: string } | null {
  const ctx = pageUnder(x, y);
  const s = useStore.getState();
  if (!ctx || ctx.docId !== s.activeId) return null;
  const [vx, vy] = ctx.toVisible({ clientX: x, clientY: y });
  if (vx < 0 || vy < 0 || vx > ctx.vp.width || vy > ctx.vp.height) return null;
  const [px, py] = toPdfPoint(ctx.vp, vx, vy);
  const marks = s.docs.find((d) => d.id === s.activeId)?.pages.find((p) => p.id === ctx.pageId)?.annotations ?? [];
  const hit = [...marks].reverse().find((a) => a.kind === 'markup' && onMarkup(a.points, px, py));
  return hit ? { pageId: ctx.pageId, id: hit.id } : null;
}

export function TextMarkup() {
  const doc = useActiveDoc();
  const dialog = useStore((s) => s.dialog);
  const tool = useStore((s) => s.tool);
  const [shown, setShown] = useState<Shown | null>(null);
  const [, follow] = useReducer((n: number) => n + 1, 0);
  const bar = useRef<HTMLDivElement>(null);
  const reading = doc?.view === 'read' && !dialog;

  useEffect(() => setShown(null), [doc?.id, reading, tool]);

  useEffect(() => {
    if (!reading) return;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (bar.current?.contains(e.target as Node)) return;
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      setShown(null);
    };
    const onUp = (e: PointerEvent) => {
      const from = down;
      down = null;
      if (!from || e.button !== 0) return;
      const inReader = e.target instanceof Element || e.target === document;
      // After the browser, and the double-click trim, have settled the selection.
      setTimeout(() => {
        const { tool, markSel } = useStore.getState();
        if (hasSelection()) {
          if (tool === 'highlighter') {
            snapToWords();
            if (markSelection('highlight', vpOf)) document.getSelection()?.removeAllRanges();
          } else if (tool === 'pointer' && selectionBarOn()) setShown({ mode: 'selection' });
          return;
        }
        // A click on marked text: its own options.
        if (tool !== 'pointer' || markSel || !inReader || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el?.closest('[data-reader-page]') || el.closest('[data-mark-ui]')) return;
        const hit = markAt(e.clientX, e.clientY);
        if (hit) setShown({ mode: 'mark', marks: [hit], step: `markup-${newId('g')}` });
      });
    };
    const onSelection = () => {
      if (!hasSelection()) setShown((s) => (s?.mode === 'selection' ? null : s));
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [reading]);

  const marks =
    shown?.mode === 'mark'
      ? shown.marks.flatMap(({ pageId, id }) => {
          const mark = doc?.pages.find((p) => p.id === pageId)?.annotations?.find((a) => a.id === id);
          return mark ? [{ pageId, mark }] : [];
        })
      : [];
  const mark = marks[0]?.mark;

  const change = (update: (a: Annotation) => Annotation) => {
    if (shown?.mode !== 'mark') return;
    for (const { pageId, id } of shown.marks) useStore.getState().setAnnotations(pageId, (list) => list.map((a) => (a.id === id ? update(a) : a)), shown.step);
  };
  const remove = () => {
    if (shown?.mode !== 'mark') return;
    const step = `markup-${newId('g')}`;
    for (const { pageId, id } of shown.marks) useStore.getState().setAnnotations(pageId, (list) => list.filter((a) => a.id !== id), step);
    setShown(null);
  };
  /** Mark the selection. The bar stays, now for the marks, so other colours can be tried. */
  const apply = (type: MarkupType, color?: string) => {
    if (color) useStore.setState(type === 'highlight' ? { highlightColor: color } : { penColor: color });
    const text = document.getSelection()?.toString();
    const made = markSelection(type, vpOf);
    const stay = shown?.mode === 'selection';
    if (made) document.getSelection()?.removeAllRanges();
    setShown(made && stay ? { mode: 'mark', text, ...made } : null);
  };

  useEffect(() => {
    if (!reading) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const t = e.target as HTMLElement | null;
      if (s.dialog || s.busy || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) return;
      const c = comboOf(e);
      const key = KEYS.find(([id]) => matches(c, id));
      if (key && hasSelection()) {
        e.preventDefault();
        apply(key[1]);
      } else if (shown && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (shown.mode === 'selection') document.getSelection()?.removeAllRanges();
        setShown(null);
      } else if (shown?.mode === 'mark' && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        e.stopPropagation();
        remove();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Stay with the text while the page scrolls or zooms.
  useEffect(() => {
    if (!shown) return;
    document.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    const t = window.setInterval(follow, 250);
    return () => {
      document.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.clearInterval(t);
    };
  }, [shown]);

  if (!shown || !reading || (shown.mode === 'mark' && !mark)) return null;
  const at = boundsOf(shown, marks);
  const frame = readerApi.scroller?.()?.getBoundingClientRect();
  if (!at || !frame || at.bottom < frame.top || at.top > frame.bottom) return null;
  // Above the text when there's room, so it never covers what was just selected.
  const height = 46;
  const above = at.top - height - 8 >= frame.top;
  const below = Math.min(at.bottom + 8, frame.bottom - height - 8);
  // Placed by its left edge, at its widest: the colours stay under the pointer when buttons are added.
  const width = Math.min(370, frame.width - 16);
  const x = Math.min(frame.right - width - 8, Math.max(frame.left + 8, at.left + at.width / 2 - width / 2));

  const type = mark?.markup?.type ?? 'highlight';
  const colors = type === 'highlight' ? HIGHLIGHT_COLORS : INK_COLORS;
  const current = mark?.color ?? useStore.getState().highlightColor;
  const copy = () => {
    const text = (shown.mode === 'mark' ? shown.text : document.getSelection()?.toString()) ?? '';
    void navigator.clipboard.writeText(text).catch(() => useStore.getState().toast('error', "The text couldn't be copied."));
    setShown(null);
  };

  return createPortal(
    <div
      ref={bar}
      data-mark-ui
      role="toolbar"
      aria-label={shown.mode === 'mark' ? 'Marked text' : 'Selected text'}
      className="fixed z-40"
      style={{ left: x, top: above ? at.top - height - 8 : below }}
      // Keep the selection (and the focus) while pressing buttons.
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="anim-menu rounded-xl border border-line bg-elevated p-1 shadow-xl shadow-black/25">
        <div className="flex items-center gap-0.5">
          {(shown.mode === 'selection' || shown.text) && (
            <>
              <IconButton label={shown.mode === 'selection' ? 'Copy (Ctrl+C)' : 'Copy text'} onClick={copy}>
                <CopyIcon width={16} height={16} />
              </IconButton>
              <span className="mx-1 h-5 w-px bg-line-strong" />
            </>
          )}
          <div className="flex items-center gap-1.5 px-1" role="radiogroup" aria-label="Colour">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === current}
                aria-label={shown.mode === 'mark' ? `Colour ${c}` : `Highlight ${c}`}
                {...tip(shown.mode === 'mark' ? 'Change colour' : `Highlight (${keyLabel('highlightText')})`)}
                onClick={() => {
                  if (shown.mode === 'selection') return apply('highlight', c);
                  useStore.setState(type === 'highlight' ? { highlightColor: c } : { penColor: c });
                  change((a) => ({ ...a, color: c }));
                }}
                className={cx(
                  'h-5 w-5 rounded-full ring-offset-2 ring-offset-elevated transition-[box-shadow,transform] duration-fast hover:scale-115',
                  c === current ? 'ring-2 ring-accent-500' : 'ring-1 ring-black/15',
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          <span className="mx-1 h-5 w-px bg-line-strong" />
          {(['highlight', 'underline', 'strike'] as const).map((t) => (
            <IconButton
              key={t}
              label={shown.mode === 'mark' ? LABEL[t] : `${LABEL[t]} (${keyLabel(KEY[t])})`}
              pressed={shown.mode === 'mark' && t === type}
              onClick={() => {
                if (shown.mode === 'selection') return apply(t);
                const s = useStore.getState();
                // A highlight's pale colour would hardly show as a line, and the other way round.
                if ((t === 'highlight') !== (type === 'highlight')) change((a) => ({ ...a, color: t === 'highlight' ? s.highlightColor : s.penColor, markup: { ...a.markup!, type: t, opacity: undefined } }));
                else change((a) => ({ ...a, markup: { ...a.markup!, type: t } }));
              }}
            >
              <span
                className={cx(
                  'text-[15px] leading-none font-semibold',
                  t === 'underline' && 'underline decoration-2 underline-offset-2',
                  t === 'strike' && 'line-through decoration-2',
                )}
              >
                {t === 'highlight' ? <span className="rounded-sm bg-yellow-300 px-1 text-black">A</span> : t === 'underline' ? 'U' : 'S'}
              </span>
            </IconButton>
          ))}
          {shown.mode === 'mark' && (
            <>
              <span className="mx-1 h-5 w-px bg-line-strong" />
              <IconButton label="Remove (Delete)" className="hover:text-bad" onClick={remove}>
                <TrashIcon width={16} height={16} />
              </IconButton>
            </>
          )}
        </div>
        {mark?.markup?.note && <p className="max-w-[20rem] border-t border-line px-2 pt-1.5 pb-1 text-xs whitespace-pre-wrap text-ink-muted">{mark.markup.note}</p>}
      </div>
    </div>,
    document.body,
  );
}
