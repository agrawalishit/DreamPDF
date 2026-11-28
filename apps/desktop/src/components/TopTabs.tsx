import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { pickAndOpen } from '../actions';
import { formatBytes } from '../lib/format';
import { useStore, type Doc } from '../store';
import { closeDoc, menuSpot, onTabKey, tabBarItems, tabMenuItems, tabStop, useMenuAt, useTabDrag, useTabInfo } from './fileTabs';
import { ChevronLeftIcon, ChevronRightIcon, FileIcon, LockIcon, MergeIcon, PinIcon, PlusIcon, XIcon } from './icons';
import { Menu } from './parts/Menu';
import { EASE_OUT, SPEED, reducedMotion } from './parts/motion';
import { tip } from './parts/tip';
import { useLeave } from './parts/useLeave';
import { useListMotion } from './parts/listMotion';
import { Thumb } from './PageCard';
import { IconButton, MiddleTruncate, cx } from './ui';

function TopTab({ doc, active: isActive, stop }: { doc: Doc; active: boolean; stop: boolean }) {
  const { active, side, dropTarget, first, source, color, size, link, pinned } = useTabInfo(doc, isActive);
  const menu = useMenuAt();
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: doc.id,
    transition: { duration: SPEED.mid, easing: EASE_OUT },
  });
  // Closing it: it fades where it was while the others close the gap (useListMotion).
  const box = useRef<HTMLDivElement | null>(null);
  useLeave(box, 'fade');
  const n = doc.pages.length;
  const facts = `${n} page${n === 1 ? '' : 's'}${size !== undefined ? ` · ${formatBytes(size)}` : ''}${doc.dirty ? ' · unsaved changes' : ''}`;

  return (
    <div
      ref={(n) => {
        setNodeRef(n);
        box.current = n;
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('relative flex h-8 w-[200px] min-w-[136px] shrink', isDragging && 'z-10')}
    >
      <div
        role="tab"
        data-tab
        data-doc-id={doc.id}
        tabIndex={stop ? 0 : -1}
        aria-selected={active}
        {...listeners}
        className={cx(
          'group relative flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-lg pr-1 pl-2 text-[13px] outline-none transition-[background-color,box-shadow,color] duration-fast',
          'focus-visible:ring-2 focus-visible:ring-accent-500',
          isDragging
            ? 'bg-elevated text-ink shadow-xl shadow-black/25 ring-1 ring-accent-500'
            : dropTarget
              ? 'bg-accent-500/15 text-ink ring-2 ring-accent-500'
              : active
                ? 'bg-panel font-medium text-ink shadow-card ring-1 ring-line'
                : 'text-ink-muted hover:bg-hover hover:text-ink',
        )}
        onClick={() => useStore.getState().activate(doc.id)}
        onKeyDown={(e) => onTabKey(e, doc, 'x', () => menu.open({ ...menuSpot(e.currentTarget), keyboard: true }))}
        onAuxClick={(e) => e.button === 1 && closeDoc(doc)}
        // A middle press shouldn't start the browser's scroll mode.
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          menu.open({ x: e.clientX, y: e.clientY });
        }}
        {...tip(doc.path ?? doc.name, { more: facts, side: 'bottom' })}
      >
        {/* The file's colour, as in the side tabs (merged files show it per page). */}
        <span
          aria-hidden
          className={cx('absolute inset-x-3 bottom-0.5 h-0.5 rounded-full transition-opacity duration-slow', !active && 'opacity-60')}
          style={{ background: doc.kind === 'merge' ? 'var(--color-accent-500)' : (color ?? 'transparent') }}
        />
        <span className="grid h-5 w-4 shrink-0 place-items-center overflow-hidden rounded-[3px] bg-tile">
          {doc.kind === 'merge' ? (
            <MergeIcon className="size-icon-sm text-accent-600 dark:text-accent-300" />
          ) : first ? (
            <Thumb source={source} page={first} size={16} height={20} />
          ) : (
            <FileIcon className="size-icon-sm text-ink-faint" />
          )}
        </span>
        <MiddleTruncate text={doc.name} title={doc.path ?? doc.name} tail={10} className="min-w-0 flex-1" />
        {side && (
          <span {...tip(`In split screen, on the ${side}`)} className="shrink-0 rounded bg-accent-500/14 px-1 text-xs font-medium text-accent-600 dark:text-accent-300">
            {side === 'left' ? 'L' : 'R'}
          </span>
        )}
        {doc.protection && <LockIcon className="size-icon-sm shrink-0 text-tool-secure" aria-label="Password-protected" />}
        {pinned && <PinIcon fill="currentColor" className="size-icon-sm shrink-0 text-status" aria-label="Pinned to Home" />}
        {doc.dirty && (
          <span role="img" aria-label="Unsaved changes" className="grid size-4 shrink-0 place-items-center">
            <span className="size-2 rounded-full bg-status" />
          </span>
        )}
        <IconButton
          label="Close"
          shortcut="closeFile"
          tabIndex={-1}
          className={cx('h-6 w-6 shrink-0', !active && 'opacity-60 group-hover:opacity-100')}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            closeDoc(doc);
          }}
        >
          <XIcon className="size-icon-sm" />
        </IconButton>
      </div>
      {menu.at && <Menu at={menu.at} items={tabMenuItems(doc, { link, pinned })} onClose={menu.close} label={doc.name} focusFirst={menu.at.keyboard} />}
    </div>
  );
}

/** Whether the tabs run past either end of their strip. */
function useOverflow(ref: React.RefObject<HTMLDivElement | null>, count: number) {
  const [over, setOver] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setOver((o) => (o.left === left && o.right === right ? o : { left, right }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [ref, count]);
  return over;
}

/**
 * Open files as browser-style tabs under the top bar (Settings → File tabs, or the tabs' own
 * right-click). Everything the side tabs do: drag to reorder or out for split screen, hover with
 * dragged pages to open, the same menu and keys. Tabs shrink to a minimum, then the strip scrolls.
 */
export function TopTabs() {
  const docs = useStore((s) => s.docs);
  const activeId = useStore((s) => s.activeId);
  const atHome = useStore((s) => s.place === 'home');
  const strip = useRef<HTMLDivElement>(null);
  const over = useOverflow(strip, docs.length);
  useListMotion(strip, docs.map((d) => d.id), 'data-doc-id', 'x');
  const drag = useTabDrag('x');
  const bar = useMenuAt();

  // The file being worked on is always in sight.
  useEffect(() => {
    if (atHome || !activeId) return;
    const el = strip.current?.querySelector<HTMLElement>(`[data-doc-id="${activeId}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [activeId, atHome, docs.length]);

  const scrollBy = (dir: 1 | -1) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 bg-canvas px-2 pb-1.5"
      onContextMenu={(e) => {
        e.preventDefault();
        bar.open({ x: e.clientX, y: e.clientY });
      }}
    >
      {over.left && (
        <IconButton label="Earlier tabs" className="h-8 w-7 shrink-0" onClick={() => scrollBy(-1)}>
          <ChevronLeftIcon className="size-icon-md" />
        </IconButton>
      )}
      <div
        ref={strip}
        role="tablist"
        aria-label="Open files"
        aria-orientation="horizontal"
        data-tab-list
        className="flex min-w-0 items-center gap-1 overflow-x-auto px-0.5 py-1"
        style={{ scrollbarWidth: 'none' }}
        // A mouse wheel scrolls the strip sideways.
        onWheel={(e) => {
          if (e.ctrlKey || !Math.abs(e.deltaY)) return;
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        <DndContext sensors={drag.sensors} collisionDetection={closestCenter} modifiers={drag.modifiers} onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd} onDragCancel={drag.onDragCancel}>
          <SortableContext items={docs.map((d) => d.id)} strategy={horizontalListSortingStrategy}>
            {docs.map((d) => (
              <TopTab key={d.id} doc={d} active={d.id === activeId} stop={tabStop(docs, atHome ? null : activeId, d.id)} />
            ))}
          </SortableContext>
        </DndContext>
      </div>
      {over.right && (
        <IconButton label="Later tabs" className="h-8 w-7 shrink-0" onClick={() => scrollBy(1)}>
          <ChevronRightIcon className="size-icon-md" />
        </IconButton>
      )}
      <IconButton label="Open a file" tip="Open PDFs or images" shortcut="open" className="h-8 w-8 shrink-0" onClick={() => pickAndOpen()}>
        <PlusIcon className="size-icon-md" />
      </IconButton>
      {bar.at && <Menu at={bar.at} items={tabBarItems()} onClose={bar.close} label="Tabs" />}
    </div>
  );
}
