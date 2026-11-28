import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { pickAndOpen } from '../actions';
import { formatBytes } from '../lib/format';
import { SIDEBAR_MAX, SIDEBAR_MIN, useStore, type Doc } from '../store';
import { closeDoc, menuSpot, onTabKey, tabBarItems, tabMenuItems, tabStop, useMenuAt, useSideTabs, useTabDrag, useTabInfo } from './fileTabs';
import { FileIcon, LockIcon, MergeIcon, MoreIcon, PinIcon, PlusIcon, XIcon } from './icons';
import { Menu } from './parts/Menu';
import { EASE_OUT, SPEED } from './parts/motion';
import { Thumb } from './PageCard';
import { Button, IconButton, MiddleTruncate, cx } from './ui';
import { tip } from './parts/tip';
import { useSlide } from './parts/useSlide';
import { useLeave } from './parts/useLeave';
import { useListMotion } from './parts/listMotion';

/** Dragging the edge narrower than this hides the panel. */
const HIDE_AT = 40;
/** Narrower than this (and wider than HIDE_AT), only the pictures show. */
const NARROW_AT = 140;
/** The pictures-only width. */
const NARROW = 64;
/** Space between this panel and the next one (part of the panel's width). */
const GAP = 8;

function DocTab({ doc, active: isActive, stop, narrow }: { doc: Doc; active: boolean; stop: boolean; narrow: boolean }) {
  const { active, side, dropTarget, first, source, color, size, link, pinned } = useTabInfo(doc, isActive);
  const menu = useMenuAt();
  const n = doc.pages.length;
  // Drag a tab to reorder (after a few pixels, so clicks still just open it).
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: doc.id,
    transition: { duration: SPEED.mid, easing: EASE_OUT },
  });
  // Closing it: it fades where it was while the others close the gap (useListMotion).
  const box = useRef<HTMLLIElement | null>(null);
  useLeave(box, 'fade');
  const facts = `${n} page${n === 1 ? '' : 's'}${size !== undefined ? ` · ${formatBytes(size)}` : ''}${doc.dirty ? ' · unsaved changes' : ''}`;

  const look = cx(
    'group relative flex cursor-default items-center rounded-lg outline-none transition-[background-color,box-shadow] duration-mid focus-visible:ring-2 focus-visible:ring-accent-500',
    isDragging && 'bg-elevated shadow-xl shadow-black/25 ring-1 ring-accent-500',
    !isDragging &&
      (dropTarget
        ? 'bg-accent-500/15 ring-2 ring-accent-500'
        : active
          ? 'bg-accent-500/14 ring-1 ring-accent-500/40 dark:bg-accent-400/14'
          : 'hover:bg-hover'),
  );

  const picture = (
    <span className="relative grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-tile">
      {first ? <Thumb source={source} page={first} size={44} /> : <FileIcon className="size-icon-md text-ink-faint" />}
      {doc.kind === 'merge' && (
        <span className="absolute right-0 bottom-0 grid h-4 w-4 place-items-center rounded-tl-[4px] bg-accent-600 text-white">
          <MergeIcon width={10} height={10} />
        </span>
      )}
    </span>
  );

  return (
    <li ref={(n) => { setNodeRef(n); box.current = n; }} style={{ transform: CSS.Transform.toString(transform), transition }} className={cx('relative', isDragging && 'z-10')}>
      <div
        role="tab"
        data-tab
        tabIndex={stop ? 0 : -1}
        data-doc-id={doc.id}
        aria-selected={active}
        aria-label={narrow ? doc.name : undefined}
        {...listeners}
        className={cx(look, narrow ? 'mx-auto w-12 justify-center py-1.5' : 'gap-2.5 py-1.5 pr-2 pl-2.5')}
        onClick={() => useStore.getState().activate(doc.id)}
        onKeyDown={(e) => onTabKey(e, doc, 'y', () => menu.open({ ...menuSpot(e.currentTarget), keyboard: true }))}
        onAuxClick={(e) => e.button === 1 && closeDoc(doc)}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          menu.open({ x: e.clientX, y: e.clientY });
        }}
        {...tip(narrow ? doc.name : (doc.path ?? doc.name), { more: narrow ? facts : undefined, side: narrow ? 'right' : undefined })}
      >
        {/* Colour of the file (merge documents show it per page) */}
        <span
          className={cx('absolute top-2 bottom-2 left-0 w-[3px] rounded-full transition-opacity duration-slow', !active && 'opacity-70')}
          style={{ background: doc.kind === 'merge' ? 'var(--color-accent-500)' : (color ?? 'transparent') }}
        />
        {picture}
        {narrow ? (
          <>
            {doc.dirty && <span role="img" aria-label="Unsaved changes" className="absolute top-1 right-0.5 size-2.5 rounded-full bg-status ring-2 ring-panel" />}
            {side && (
              <span className="absolute bottom-1 left-1 rounded bg-accent-600 px-0.5 text-xs leading-4 font-medium text-white" aria-label={`In split screen, on the ${side}`}>
                {side === 'left' ? 'L' : 'R'}
              </span>
            )}
          </>
        ) : (
          <>
            {/* Full width for the name; it only makes room for the buttons while hovered. */}
            <span className="min-w-0 flex-1 leading-tight transition-[padding] duration-fast group-focus-within:pr-14 group-hover:pr-14">
              <span className={cx('flex items-center gap-1 text-[13px] text-ink', active && 'font-semibold')}>
                <MiddleTruncate text={doc.name} title={doc.path ?? doc.name} />
                {side && (
                  <span {...tip(`In split screen, on the ${side}`)} className="shrink-0 rounded bg-accent-500/14 px-1 text-xs font-medium text-accent-600 dark:text-accent-300">
                    {side === 'left' ? 'L' : 'R'}
                  </span>
                )}
                {doc.protection && <LockIcon width={14} height={14} className="shrink-0 text-tool-secure" aria-label="Password-protected" />}
                {pinned && <PinIcon fill="currentColor" className="size-icon-sm shrink-0 text-status" aria-label="Pinned to Home" />}
              </span>
              <span className="mt-0.5 flex items-center gap-1 overflow-hidden text-xs whitespace-nowrap text-ink-faint">
                {n} page{n === 1 ? '' : 's'}
                {size !== undefined && (
                  <>
                    <span aria-hidden>·</span>
                    {formatBytes(size)}
                  </>
                )}
                {doc.dirty && (
                  <>
                    <span aria-hidden>·</span>
                    <span className="text-status">edited</span>
                  </>
                )}
              </span>
            </span>
            <span className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity duration-fast group-focus-within:opacity-100 group-hover:opacity-100">
              <IconButton
                label="More"
                tabIndex={-1}
                className="h-6 w-6"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  menu.open(menuSpot(e.currentTarget));
                }}
              >
                <MoreIcon width={14} height={14} />
              </IconButton>
              <IconButton
                label="Close"
                shortcut="closeFile"
                tabIndex={-1}
                className="h-6 w-6"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  closeDoc(doc);
                }}
              >
                <XIcon width={14} height={14} />
              </IconButton>
            </span>
          </>
        )}
      </div>
      {menu.at && <Menu at={menu.at} items={tabMenuItems(doc, { link, pinned })} onClose={menu.close} label={doc.name} focusFirst={menu.at.keyboard} />}
    </li>
  );
}

/**
 * Open documents, one tab each. Resizable: narrower, only the pictures show (names on hover);
 * dragged fully left, it hides.
 */
export function Sidebar() {
  const docs = useStore((s) => s.docs);
  const activeId = useStore((s) => s.activeId);
  const atHome = useStore((s) => s.place === 'home');
  const open = useStore((s) => s.sidebarOpen);
  const width = useStore((s) => s.sidebarWidth);
  const narrowSaved = useSideTabs((s) => s.narrow);
  const { setSidebarWidth, setSidebarOpen } = useStore.getState();
  const bar = useMenuAt();
  // Width while resizing. Kept in a ref too: pointer events can outpace re-renders.
  const [live, setLiveState] = useState<number | null>(null);
  const liveRef = useRef<number | null>(null);
  const setLive = (w: number | null) => {
    liveRef.current = w;
    setLiveState(w);
  };
  const startRef = useRef<{ x: number; w: number } | null>(null);
  // A drag that hid the panel already showed it gone: nothing left to slide.
  const dragHid = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const leaving = useSlide(content, open, 'left', dragHid.current);
  useLayoutEffect(() => {
    dragHid.current = false;
  });
  // The width it had, for sliding out after its room is gone.
  const lastShown = useRef(width);
  const files = docs.filter((d) => d.kind === 'file');
  const merges = docs.filter((d) => d.kind === 'merge');
  const ordered = [...files, ...merges];
  const drag = useTabDrag('y');
  const tabList = useRef<HTMLDivElement>(null);
  useListMotion(tabList, ordered.map((d) => d.id), 'data-doc-id', 'y');

  const onHandleDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = narrowSaved ? NARROW : width;
    startRef.current = { x: e.clientX, w: from };
    e.currentTarget.setPointerCapture(e.pointerId);
    setLive(from);
    document.body.style.cursor = 'col-resize';
  };
  const onHandleMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    if (!s) return;
    setLive(s.w + e.clientX - s.x);
  };
  const onHandleUp = () => {
    const w = liveRef.current;
    startRef.current = null;
    setLive(null);
    document.body.style.cursor = '';
    if (w === null) return;
    if (w < HIDE_AT) {
      dragHid.current = true;
      return setSidebarOpen(false);
    }
    useSideTabs.getState().setNarrow(w < NARROW_AT);
    if (w >= NARROW_AT) setSidebarWidth(w);
  };

  // While resizing, show what letting go would do: hide, pictures only, or the full tabs.
  const resizing = live !== null;
  const narrow = resizing ? live < NARROW_AT : narrowSaved;
  const full = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, live ?? width));
  const shown = resizing ? (live < HIDE_AT ? 0 : narrow ? NARROW : full) : open ? (narrow ? NARROW : width) : 0;
  if (shown) lastShown.current = shown;

  const list = (title: string, items: Doc[]) => (
    <DndContext sensors={drag.sensors} collisionDetection={closestCenter} modifiers={drag.modifiers} onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd} onDragCancel={drag.onDragCancel}>
      <SortableContext items={items.map((d) => d.id)} strategy={verticalListSortingStrategy}>
        <ul role="tablist" aria-label={title} aria-orientation="vertical" className={cx('space-y-0.5', narrow ? 'px-1' : 'px-1.5')}>
          {items.map((d) => (
            <DocTab key={d.id} doc={d} active={d.id === activeId} stop={tabStop(ordered, atHome ? null : activeId, d.id)} narrow={narrow} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
  const section = (title: string, items: Doc[], index: number) =>
    narrow ? (
      <section key={title} className="mb-1">
        {index > 0 && <div role="separator" className="mx-3 my-1.5 h-px bg-line" />}
        {list(title, items)}
      </section>
    ) : (
      <section key={title} className="mb-2">
        <h2 className="flex h-8 items-center px-4 text-xs font-semibold text-ink-muted">
          {title} <span className="ml-1.5 font-medium tabular-nums">{items.length}</span>
        </h2>
        {list(title, items)}
      </section>
    );
  const sections = ([
    ['Files', files],
    ['Merged', merges],
  ] as [string, Doc[]][]).filter(([, l]) => l.length);

  return (
    <aside
      aria-label="Open files"
      aria-hidden={shown === 0}
      // Its room changes once, at once; only the content's picture slides (useSlide), so the page
      // beside it is laid out and drawn once rather than on every frame.
      className={cx('relative shrink-0', leaving ? 'z-20 overflow-visible' : 'overflow-hidden')}
      style={{ width: shown === 0 ? 0 : shown + GAP }}
    >
      <div
        ref={content}
        inert={leaving || undefined}
        className={cx('@container flex h-full flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-card', leaving && 'absolute inset-y-0 left-0')}
        style={{ width: narrow ? NARROW : Math.max(leaving ? lastShown.current : shown, SIDEBAR_MIN) }}
        onContextMenu={(e) => {
          e.preventDefault();
          bar.open({ x: e.clientX, y: e.clientY });
        }}
      >
        <div ref={tabList} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1 pb-2" data-tab-list style={narrow ? { scrollbarWidth: 'none' } : undefined}>
          <div className={cx('pt-1 pb-1.5', narrow ? 'grid place-items-center' : 'px-2')}>
            {narrow ? (
              <IconButton label="Add files" tip="Open PDFs or images" shortcut="open" className="h-9 w-9 text-accent-700 dark:text-accent-300" onClick={() => pickAndOpen()}>
                <PlusIcon className="size-icon-md" />
              </IconButton>
            ) : (
              <Button
                variant="outline"
                className="h-9 w-full ring-accent-500/50 text-accent-700 hover:bg-accent-500/10 dark:text-accent-300"
                onClick={() => pickAndOpen()}
                tip="Open PDFs or images"
                shortcut="open"
              >
                <PlusIcon className="size-icon-md" /> Add files
              </Button>
            )}
          </div>
          {sections.map(([title, items], i) => section(title, items, i))}
        </div>
      </div>
      {bar.at && <Menu at={bar.at} items={tabBarItems()} onClose={bar.close} label="Tabs" />}
      {/* Stays mounted while resizing, even when previewing the collapse, so the release lands. */}
      {(shown > 0 || resizing) && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize files panel"
          {...tip('Drag to resize · narrower shows only pictures · fully left hides · double-click to reset')}
          className="group absolute top-0 right-0 bottom-0 z-10 cursor-col-resize"
          style={{ width: GAP }}
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          onDoubleClick={() => {
            useSideTabs.getState().setNarrow(false);
            setSidebarWidth(248);
          }}
        >
          <span
            className={cx(
              'absolute inset-y-3 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors duration-fast',
              resizing ? 'bg-accent-500' : 'group-hover:bg-accent-500/60',
            )}
          />
        </div>
      )}
    </aside>
  );
}
