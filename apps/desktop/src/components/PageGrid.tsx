import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { wheelZoomFactor } from '../lib/wheelZoom';
import { nextInGrid } from '../lib/gridNav';
import { removePages } from '../lib/pageActions';
import { copyPages, pastePages } from '../lib/pageClipboard';
import { comboOf, isFree, isTyping, keyHint, pressesControl } from '../lib/shortcuts';
import { createPortal } from 'react-dom';
import type { PageRef } from '@dreampdf/engine';
import { exportSelected, insertFiles, pickAndInsert } from '../actions';
import { readBrowserFiles } from '../lib/fileAccess';
import { gridPlaces } from '../lib/viewTransition';
import { getActiveDoc, useActiveDoc, useStore } from '../store';
import { addBlankPage } from '../pageTools';
import { BookIcon, ClipboardIcon, CopyIcon, CropIcon, DuplicateIcon, FilePlusIcon, ExtractIcon, FilesIcon, ImageDownIcon, PlusIcon, RotateLeftIcon, RotateRightIcon, ScissorsIcon, SparklesIcon, TrashIcon } from './icons';
import { gridMotion } from './gridMotion';
import { EASE_OUT, SPEED, reducedMotion } from './parts/motion';
import { PageCard, Thumb } from './PageCard';
import { beginPageDrag, consumeDragClick, insertionIndexAt } from './pageDrag';
import { MenuList, cx, useDismiss } from './ui';
import { IS_PHONE, usePhone } from '../lib/phone';
import { haptic } from '../lib/haptics';

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
const NO_PAGES: PageRef[] = [];

interface Band {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  additive: boolean;
  base: Set<string>;
}

/** Where a card looks to be right now, if it is still on its way. */
const moving = new WeakMap<HTMLElement, Animation>();
function offsetNow(card: HTMLElement): { x: number; y: number } {
  const a = moving.get(card);
  if (a?.playState !== 'running') return { x: 0, y: 0 };
  const m = new DOMMatrix(getComputedStyle(card).transform);
  a.cancel();
  return { x: m.m41, y: m.m42 };
}

/** A page that was just removed fades where it was, while the others close the gap. */
function fadeAway(grid: HTMLElement, card: HTMLElement, at: { x: number; y: number }, size: number) {
  card.removeAttribute('data-page-id');
  card.inert = true;
  card.setAttribute('aria-hidden', 'true');
  Object.assign(card.style, { position: 'absolute', left: `${at.x}px`, top: `${at.y}px`, width: `${size + 12}px`, pointerEvents: 'none' });
  grid.append(card);
  card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.92)' }], { duration: SPEED.fast, easing: EASE_OUT, fill: 'forwards' });
  setTimeout(() => card.remove(), SPEED.fast);
}

/**
 * When the page order changes, cards slide from where they were to where they are now (dropped
 * ones from the pointer), new ones fade in and removed ones fade out. Only cards near the screen
 * move. Switching documents or thumbnail size, a held key and reduced motion change at once.
 */
function useReflowAnimation(grid: React.RefObject<HTMLDivElement | null>, scroller: React.RefObject<HTMLDivElement | null>, pages: PageRef[], docId: string | undefined, size: number) {
  const prev = useRef<{ key: string; cards: Map<string, { x: number; y: number; el: HTMLElement }> }>({ key: '', cards: new Map() });
  useLayoutEffect(() => {
    const el = grid.current;
    const view = scroller.current;
    if (!el || !view) return;
    const key = `${docId}:${size}`;
    const dropped = gridMotion.dropped;
    gridMotion.dropped = null;
    const animate = prev.current.key === key && !gridMotion.instant && !reducedMotion();
    const [top, bottom] = [view.scrollTop - 400, view.scrollTop + view.clientHeight + 400];
    const inView = (p: { y: number }) => p.y > top && p.y < bottom;
    const was = prev.current.cards;
    const next = new Map<string, { x: number; y: number; el: HTMLElement }>();
    // Read everything first, then move: 500 cards are laid out once, not 500 times.
    el.querySelectorAll<HTMLElement>('[data-page-id]').forEach((card) => next.set(card.dataset.pageId!, { x: card.offsetLeft, y: card.offsetTop, el: card }));
    prev.current = { key, cards: next };
    if (!animate) return;
    const box = el.getBoundingClientRect();
    for (const [id, now] of next) {
      const old = was.get(id);
      if (!inView(now) && !(old && inView(old))) continue;
      const card = now.el;
      const land = dropped?.ids.has(id) && dropped;
      if (land) {
        // From under the pointer, where its picture was let go.
        const from = { x: land.x - box.left - now.x - size / 2, y: land.y - box.top - now.y - size / 2 };
        moving.set(card, card.animate([{ transform: `translate(${from.x}px, ${from.y}px) scale(0.96)`, zIndex: 20 }, { transform: 'none', zIndex: 20 }], { duration: SPEED.slow, easing: EASE_OUT }));
      } else if (!old) {
        card.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: SPEED.mid, easing: EASE_OUT });
      } else if (old.x !== now.x || old.y !== now.y) {
        const d = offsetNow(card);
        moving.set(card, card.animate([{ transform: `translate(${old.x - now.x + d.x}px, ${old.y - now.y + d.y}px)` }, { transform: 'none' }], { duration: SPEED.slow, easing: EASE_OUT }));
      }
    }
    for (const [id, old] of was) if (!next.has(id) && inView(old) && !old.el.isConnected) fadeAway(el, old.el, old, size);
  }, [grid, scroller, pages, docId, size]);
}

/** Does this control use the arrow keys itself? */
const ownsArrows = (t: EventTarget | null) =>
  t instanceof Element && !t.closest('[data-page-grid]') && (t.matches('input, select, :focus-visible:not(body)') || !!t.closest('[role="menu"], [role="listbox"], [role="radiogroup"]'));

/**
 * The keyboard in the grid: arrows, Home, End and Page Up/Down move between pages as they are
 * laid out, Shift selects on the way, Ctrl only moves and Space then adds the page or takes it
 * out, Enter reads. The focused page (an outline) is the browser's focus, so moving draws nothing again.
 */
function useGridKeys(grid: React.RefObject<HTMLDivElement | null>, scroller: React.RefObject<HTMLDivElement | null>, docId: string | undefined, read: (id: string) => void) {
  /** Where the keyboard was, for when that page is gone. */
  const at = useRef(-1);
  useEffect(() => {
    at.current = -1;
    if (IS_PHONE) return;
    const focusedId = () => (document.activeElement?.closest('[data-page-grid]') ? (document.activeElement as HTMLElement).dataset?.pageId : undefined);
    const focusPage = (i: number) => {
      const card = grid.current?.querySelectorAll<HTMLElement>('[data-page-id]')[i];
      if (!card) return;
      at.current = i;
      card.focus({ preventScroll: true });
      // At once: a held arrow mustn't wait for a scroll to finish.
      card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const doc = getActiveDoc();
      if (!doc || doc.id !== docId || s.dialog || s.busy || s.drag || e.defaultPrevented || e.altKey || isTyping(e.target) || pressesControl(e)) return;
      const c = comboOf(e);
      const el = grid.current;
      const view = scroller.current;
      if (!c || !el || !view || ownsArrows(e.target)) return;
      const pages = doc.pages;
      const id = focusedId();
      // Where the keyboard is: the focused page, else the last one clicked, else the previewed one.
      const from = id ?? (s.selected.size ? (s.anchor ?? [...s.selected].at(-1)) : (s.previewOpen && s.previewId) || undefined);
      const i = pages.findIndex((p) => p.id === from);
      if (c === 'Enter' && i >= 0 && isFree(c, 'pages')) {
        e.preventDefault();
        return read(pages[i]!.id);
      }
      if ((c === 'Space' || c === 'Ctrl+Space') && isFree(c, 'pages')) {
        e.preventDefault();
        if (i >= 0 && !e.repeat) s.select(pages[i]!.id, 'toggle');
        return;
      }
      if (!isFree(c, 'pages')) return;
      const card = el.querySelector<HTMLElement>('[data-page-id]');
      if (!card) return;
      const columns = getComputedStyle(el).gridTemplateColumns.split(' ').length;
      const start = i >= 0 ? i : at.current >= 0 ? Math.min(at.current, pages.length - 1) : -1;
      const to = nextInGrid(start, e.key, { count: pages.length, columns, rows: Math.floor(view.clientHeight / (card.offsetHeight + 8)) });
      if (to === null) return;
      e.preventDefault();
      const target = pages[to]!.id;
      if (e.shiftKey) {
        if (!s.anchor && start >= 0) s.select(pages[start]!.id, 'single');
        useStore.getState().select(target, 'range');
      } else if (!e.ctrlKey && !e.metaKey) s.select(target, 'single');
      focusPage(to);
    };
    const onFocus = () => {
      const id = focusedId();
      const i = id ? (getActiveDoc()?.pages.findIndex((p) => p.id === id) ?? -1) : -1;
      if (i >= 0) at.current = i;
    };
    const el = grid.current;
    el?.addEventListener('focusin', onFocus);
    window.addEventListener('keydown', onKey);
    return () => {
      el?.removeEventListener('focusin', onFocus);
      window.removeEventListener('keydown', onKey);
    };
  }, [grid, scroller, docId, read]);

  // Deleting the focused page leaves the keyboard at the one that takes its place.
  const pages = useActiveDoc()?.pages;
  const before = useRef<{ docId?: string; pages?: PageRef[] }>({});
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { docId, pages };
    if (IS_PHONE || was.docId !== docId || !was.pages || !pages || at.current < 0 || document.activeElement !== document.body) return;
    const gone = was.pages[at.current];
    if (!gone || pages.some((p) => p.id === gone.id) || !pages.length) return;
    // The first page after it that is still there, else the last one.
    const after = was.pages.slice(at.current).find((p) => pages.some((q) => q.id === p.id));
    at.current = after ? pages.findIndex((p) => p.id === after.id) : pages.length - 1;
    grid.current?.querySelectorAll<HTMLElement>('[data-page-id]')[at.current]?.focus({ preventScroll: true });
  }, [grid, docId, pages]);
}

/**
 * Ctrl + mouse wheel (or a touchpad pinch) resizes the thumbnails, keeping the page under the pointer
 * under the pointer (same feel as zooming in the reader).
 */
function useCtrlWheelThumbZoom(scrollerRef: React.RefObject<HTMLDivElement | null>) {
  const anchor = useRef<{ id: string; fx: number; fy: number; x: number; y: number } | null>(null);
  const size = useStore((s) => s.thumbSize);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const card = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-page-id]');
      if (card) {
        const r = card.getBoundingClientRect();
        anchor.current = { id: card.dataset.pageId!, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, x: e.clientX, y: e.clientY };
      } else anchor.current = null;
      const s = useStore.getState();
      s.setThumbSize(s.thumbSize * wheelZoomFactor(e));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollerRef]);
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scrollerRef.current;
    anchor.current = null;
    if (!a || !el) return;
    const card = el.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(a.id)}"]`);
    if (!card) return;
    const r = card.getBoundingClientRect();
    el.scrollTop += r.top + a.fy * r.height - a.y;
  }, [size, scrollerRef]);
}

export function PageGrid() {
  const doc = useActiveDoc();
  const pages = doc?.pages ?? NO_PAGES;
  const sources = useStore((s) => s.sources);
  const colors = useStore((s) => s.colors);
  const selected = useStore((s) => s.selected);
  const anchor = useStore((s) => s.anchor);
  const size = useStore((s) => s.thumbSize);
  const drag = useStore((s) => s.drag);
  const fileDropAt = useStore((s) => s.fileDropAt);
  const revealId = useStore((s) => s.revealId);
  const glowId = useStore((s) => s.glowId);
  const store = useStore.getState;

  const [htmlFileDrop, setHtmlFileDrop] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuRef = useDismiss(menu !== null, closeMenu);
  const [band, setBand] = useState<Band | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useReflowAnimation(gridRef, scrollerRef, pages, doc?.id, size);
  useCtrlWheelThumbZoom(scrollerRef);

  // Come back to where this document's grid was left (before the view transition measures it).
  const docId = doc?.id;
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !docId) return;
    el.scrollTop = gridPlaces.get(docId) ?? 0;
    const onScroll = () => gridPlaces.set(docId, el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [docId]);

  // The glow fades by itself (CSS); forget it afterwards so it doesn't replay.
  useEffect(() => {
    if (!glowId) return;
    const t = setTimeout(() => store().setGlowId(null), 2200);
    return () => clearTimeout(t);
  }, [glowId, store]);

  // Bring just-inserted pages into view.
  useEffect(() => {
    if (!revealId) return;
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-page-id="${revealId}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    store().setRevealId(null);
  }, [revealId, pages, store]);

  // ---- selection --------------------------------------------------------
  const openInReaderRef = useRef<(id: string) => void>(() => {});
  const onCardClick = useCallback(
    (e: MouseEvent, id: string) => {
      e.stopPropagation();
      if (consumeDragClick()) return;
      if (IS_PHONE) {
        // A tap opens the page; in Select mode it picks it.
        if (usePhone.getState().selecting) {
          haptic.select();
          store().select(id, 'toggle');
        } else openInReaderRef.current(id);
        return;
      }
      const mode = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single';
      store().select(id, mode);
    },
    [store],
  );

  const openInReader = useCallback(
    (id: string) => store().setView('read', Math.max(0, getActiveDoc()?.pages.findIndex((p) => p.id === id) ?? 0)),
    [store],
  );
  openInReaderRef.current = openInReader;
  useGridKeys(gridRef, scrollerRef, docId, openInReader);

  const onContextMenu = useCallback(
    (e: MouseEvent, id: string) => {
      e.preventDefault();
      e.stopPropagation();
      // On a phone, holding a page picks it up instead.
      if (IS_PHONE) return;
      if (!store().selected.has(id)) store().select(id, 'single');
      setMenu({ x: e.clientX, y: e.clientY });
    },
    [store],
  );

  const onCardPointerDown = useCallback((e: PointerEvent, id: string) => beginPageDrag(e, id), []);

  // ---- rubber-band selection on empty space ----------------------------
  const onBackgroundPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-page-id]')) return;
    // A finger scrolls the grid.
    if (e.pointerType === 'touch') return;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!additive) store().clearSelection();
    setBand({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, additive, base: new Set(store().selected) });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onBackgroundPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!band) return;
    const next = { ...band, x1: e.clientX, y1: e.clientY };
    setBand(next);
    const [l, r] = [Math.min(next.x0, next.x1), Math.max(next.x0, next.x1)];
    const [t, b] = [Math.min(next.y0, next.y1), Math.max(next.y0, next.y1)];
    if (r - l < 4 && b - t < 4) return;
    const hit = new Set(band.additive ? band.base : []);
    gridRef.current?.querySelectorAll<HTMLElement>('[data-page-id]').forEach((el) => {
      const rc = el.getBoundingClientRect();
      if (rc.right > l && rc.left < r && rc.bottom > t && rc.top < b) hit.add(el.dataset.pageId!);
    });
    useStore.setState({ selected: hit });
  };

  const endBand = () => setBand(null);

  // ---- browser-only: dropping files between pages (the desktop app uses native drop events) --
  const onHtmlDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return;
    const at = insertionIndexAt(e.clientX, e.clientY);
    if (at === null || !(e.target as HTMLElement).closest('[data-page-id]')) return setHtmlFileDrop(null);
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setHtmlFileDrop(at);
  };

  const onHtmlDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(e) || htmlFileDrop === null) return;
    e.preventDefault();
    e.stopPropagation();
    const at = htmlFileDrop;
    setHtmlFileDrop(null);
    await insertFiles(await readBrowserFiles([...e.dataTransfer.files]), at);
  };

  // ---- context menu -----------------------------------------------------
  const insertAround = (side: 'before' | 'after') => {
    const sel = store().selected;
    const list = getActiveDoc()?.pages ?? [];
    const idxs = list.flatMap((p, i) => (sel.has(p.id) ? [i] : []));
    if (idxs.length === 0) return;
    pickAndInsert(side === 'before' ? Math.min(...idxs) : Math.max(...idxs) + 1);
  };

  // Insertion line: from an in-app page drag, or files dragged in from Explorer.
  const insertAt = drag ? drag.insertAt : (fileDropAt ?? htmlFileDrop);
  const dropSideFor = (i: number): 'before' | 'after' | null => {
    if (insertAt === null || insertAt === undefined) return null;
    if (insertAt === i) return 'before';
    if (insertAt === pages.length && i === pages.length - 1) return 'after';
    return null;
  };
  // Tab stops once in the grid: on the last page clicked or moved to.
  const focusable = pages.some((p) => p.id === anchor) ? anchor : pages[0]?.id;
  const dragging = new Set(drag && drag.fromDocId === doc?.id ? drag.pageIds : []);
  const n = selected.size;
  const held = useStore((s) => s.pageClipboard?.pages.length ?? 0);

  return (
    <div
      ref={scrollerRef}
      data-page-scroller
      // A held page must not start selecting text or the phone's image menu.
      className={cx('relative h-full overflow-y-auto', IS_PHONE && 'select-none [-webkit-touch-callout:none]')}
      onPointerDown={onBackgroundPointerDown}
      onPointerMove={onBackgroundPointerMove}
      onPointerUp={endBand}
      onPointerCancel={endBand}
      onDragOver={onHtmlDragOver}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setHtmlFileDrop(null)}
      onDrop={onHtmlDrop}
    >
      {/* Fixed-width columns, centred as a block: rows stay left-aligned, no empty band on the right. */}
      <div
        key={doc?.id}
        ref={gridRef}
        data-page-grid
        className="anim-fade relative grid content-start justify-center gap-2 p-5 pb-28"
        style={{ gridTemplateColumns: `repeat(auto-fill, ${size + 12}px)` }}
      >
        {pages.map((p, i) => (
          <PageCard
            key={p.id}
            page={p}
            index={i}
            source={sources.get(p.sourceId)}
            color={doc?.kind === 'merge' ? (colors[p.sourceId] ?? '#999') : null}
            size={size}
            selected={selected.has(p.id)}
            ghosted={dragging.has(p.id)}
            dropSide={dropSideFor(i)}
            numbers={doc?.numbers}
            count={pages.length}
            glow={p.id === glowId}
            focusable={p.id === focusable}
            onPointerDown={onCardPointerDown}
            onClick={onCardClick}
            onDoubleClick={openInReader}
            onContextMenu={onContextMenu}
          />
        ))}
        {pages.length === 0 && (
          <p className="col-span-full w-full py-16 text-center text-[13px] text-ink-faint">
            No pages. Use <strong className="font-medium text-ink-muted">Insert</strong> or drop files here.
          </p>
        )}
      </div>

      {band && (
        <div
          className="pointer-events-none fixed z-20 rounded-sm border border-accent-500 bg-accent-500/10"
          style={{
            left: Math.min(band.x0, band.x1),
            top: Math.min(band.y0, band.y1),
            width: Math.abs(band.x1 - band.x0),
            height: Math.abs(band.y1 - band.y0),
          }}
        />
      )}

      {/* Rendered outside the grid so the grid's pointer handling can't swallow menu clicks. */}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-50"
            style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.max(8, Math.min(menu.y, window.innerHeight - 500)) }}
            onContextMenu={(e) => e.preventDefault()}
            // React bubbles portal events through the component tree: without this the grid's
            // rubber-band handler clears the selection and captures the pointer, eating the click.
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <MenuList
              onClose={closeMenu}
              items={[
                {
                  label: 'Open in reader',
                  icon: <BookIcon width={16} height={16} />,
                  shortcut: keyHint('toggleView'),
                  onSelect: () => {
                    const first = getActiveDoc()?.pages.find((p) => store().selected.has(p.id));
                    if (first) openInReader(first.id);
                  },
                },
                'sep',
                { label: 'Rotate left', icon: <RotateLeftIcon width={16} height={16} />, shortcut: keyHint('rotateLeft'), onSelect: () => store().rotate(store().selected, -90) },
                { label: 'Rotate right', icon: <RotateRightIcon width={16} height={16} />, shortcut: keyHint('rotateRight'), onSelect: () => store().rotate(store().selected, 90) },
                'sep',
                { label: 'Cut', icon: <ScissorsIcon width={16} height={16} />, shortcut: 'Ctrl+X', onSelect: () => copyPages(store().selected, true) },
                { label: 'Copy', icon: <CopyIcon width={16} height={16} />, shortcut: 'Ctrl+C', onSelect: () => copyPages(store().selected) },
                {
                  label: held > 1 ? `Paste ${held} pages after` : 'Paste page after',
                  icon: <ClipboardIcon width={16} height={16} />,
                  disabled: !held,
                  why: 'Copy or cut pages first',
                  onSelect: pastePages,
                },
                { label: 'Duplicate', icon: <DuplicateIcon width={16} height={16} />, shortcut: keyHint('duplicate'), onSelect: () => store().duplicate(store().selected) },
                'sep',
                { label: n > 1 ? `Extract ${n} pages to new PDF` : 'Extract to new PDF', icon: <ExtractIcon width={16} height={16} />, shortcut: keyHint('exportSelected'), onSelect: exportSelected },
                { label: 'Insert files before…', icon: <PlusIcon width={16} height={16} />, onSelect: () => insertAround('before') },
                { label: 'Insert files after…', icon: <PlusIcon width={16} height={16} />, onSelect: () => insertAround('after') },
                { label: 'Insert pages from open files…', icon: <FilesIcon width={16} height={16} />, onSelect: () => store().setDialog('insert') },
                { label: 'Add blank page after', icon: <FilePlusIcon width={16} height={16} />, onSelect: () => addBlankPage() },
                'sep',
                { label: 'Crop & straighten…', icon: <CropIcon width={16} height={16} />, onSelect: () => store().setDialog('crop') },
                { label: 'Enhance for print…', icon: <SparklesIcon width={16} height={16} />, onSelect: () => store().setDialog('enhance') },
                { label: n > 1 ? `Save ${n} pages as images…` : 'Save as image…', icon: <ImageDownIcon width={16} height={16} />, onSelect: () => store().setDialog('toImages') },
                'sep',
                { label: n > 1 ? `Delete ${n} pages` : 'Delete', icon: <TrashIcon width={16} height={16} />, shortcut: keyHint('delete'), danger: true, onSelect: () => removePages(store().selected) },
              ]}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}

/** Floating preview of the pages being dragged; follows the pointer anywhere in the window. */
export function DragGhost() {
  const drag = useStore((s) => s.drag);
  const docs = useStore((s) => s.docs);
  const sources = useStore((s) => s.sources);
  if (!drag) return null;
  const from = docs.find((d) => d.id === drag.fromDocId);
  const first = from?.pages.find((p) => p.id === drag.pageIds[0]);
  if (!first) return null;
  const count = drag.pageIds.length;
  const target = drag.overDocId ? docs.find((d) => d.id === drag.overDocId) : null;
  return createPortal(
    <div className="pointer-events-none fixed top-0 left-0 z-[60]" style={{
        transform: IS_PHONE
          ? // Centred over the finger, kept on screen.
            `translate(${Math.min(window.innerWidth - 132, Math.max(8, drag.x - 60))}px, ${drag.y - 80}px) scale(1.05)`
          : `translate(${drag.x + 14}px, ${drag.y + 10}px)`,
      }}
    >
      <div className="anim-in relative rotate-[-3deg] rounded-lg bg-elevated p-1.5 shadow-2xl shadow-black/40 ring-2 ring-accent-500">
        {count > 1 && <div className="absolute inset-0 translate-x-1.5 translate-y-1.5 -rotate-[4deg] rounded-lg bg-elevated ring-1 ring-line" />}
        <Thumb source={sources.get(first.sourceId)} page={first} size={IS_PHONE ? 108 : 96} className="relative" />
        {count > 1 && (
          <span className="absolute -top-2 -right-2 grid h-6 min-w-6 place-items-center rounded-full bg-accent-600 px-1.5 text-xs font-semibold text-white shadow">
            {count}
          </span>
        )}
      </div>
      {target && target.id !== drag.fromDocId && (
        <div className="anim-fade mt-2 rounded-md bg-accent-600 px-2 py-1 text-xs font-medium text-white shadow">Copy to {target.name}</div>
      )}
    </div>,
    document.body,
  );
}
