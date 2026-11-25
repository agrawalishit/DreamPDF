import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { wheelZoomFactor } from '../lib/wheelZoom';
import { keyHint } from '../lib/shortcuts';
import { createPortal } from 'react-dom';
import type { PageRef } from '@dreampdf/engine';
import { exportSelected, insertFiles, pickAndInsert } from '../actions';
import { readBrowserFiles } from '../lib/fileAccess';
import { gridPlaces } from '../lib/viewTransition';
import { getActiveDoc, useActiveDoc, useStore } from '../store';
import { addBlankPage } from '../pageTools';
import { BookIcon, CopyIcon, CropIcon, FilePlusIcon, ExtractIcon, FilesIcon, ImageDownIcon, PlusIcon, RotateLeftIcon, RotateRightIcon, SparklesIcon, TrashIcon } from './icons';
import { SPEED } from './parts/motion';
import { PageCard, Thumb } from './PageCard';
import { beginPageDrag, consumeDragClick, insertionIndexAt } from './pageDrag';
import { MenuList, cx, useDismiss } from './ui';
import { IS_PHONE, usePhone } from '../lib/phone';
import { haptic } from '../lib/haptics';

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
const NO_PAGES: PageRef[] = [];
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

interface Band {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  additive: boolean;
  base: Set<string>;
}

/**
 * FLIP: when the page order changes, slide every card from where it was to where it is
 * now, and fade new cards in. Switching documents or thumbnail size doesn't animate.
 */
function useReflowAnimation(grid: React.RefObject<HTMLDivElement | null>, pages: PageRef[], docId: string | undefined, size: number) {
  const prev = useRef<{ key: string; pos: Map<string, { x: number; y: number }> }>({ key: '', pos: new Map() });
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const key = `${docId}:${size}`;
    const animate = prev.current.key === key && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, { x: number; y: number }>();
    el.querySelectorAll<HTMLElement>('[data-page-id]').forEach((card) => {
      const id = card.dataset.pageId!;
      const pos = { x: card.offsetLeft, y: card.offsetTop };
      next.set(id, pos);
      if (!animate) return;
      const old = prev.current.pos.get(id);
      if (old && (old.x !== pos.x || old.y !== pos.y)) {
        card.animate([{ transform: `translate(${old.x - pos.x}px, ${old.y - pos.y}px)` }, { transform: 'none' }], {
          duration: SPEED.slow,
          easing: EASE,
        });
      } else if (!old) {
        card.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], {
          duration: SPEED.mid,
          easing: EASE,
        });
      }
    });
    prev.current = { key, pos: next };
  }, [grid, pages, docId, size]);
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

  useReflowAnimation(gridRef, pages, doc?.id, size);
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

  const onRotate = useCallback(
    (id: string, delta: 90 | -90) => {
      const sel = store().selected;
      store().rotate(sel.has(id) ? sel : new Set([id]), delta);
    },
    [store],
  );

  const onDelete = useCallback(
    (id: string) => {
      const sel = store().selected;
      store().remove(sel.has(id) ? sel : new Set([id]));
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
  const dragging = new Set(drag && drag.fromDocId === doc?.id ? drag.pageIds : []);
  const n = selected.size;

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
            onPointerDown={onCardPointerDown}
            onClick={onCardClick}
            onDoubleClick={openInReader}
            onContextMenu={onContextMenu}
            onRotate={onRotate}
            onDelete={onDelete}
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
                { label: 'Duplicate', icon: <CopyIcon width={16} height={16} />, shortcut: keyHint('duplicate'), onSelect: () => store().duplicate(store().selected) },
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
                { label: n > 1 ? `Delete ${n} pages` : 'Delete', icon: <TrashIcon width={16} height={16} />, shortcut: keyHint('delete'), danger: true, onSelect: () => store().remove(store().selected) },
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
