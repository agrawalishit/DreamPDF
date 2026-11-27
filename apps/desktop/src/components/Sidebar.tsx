import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragStartEvent, type Modifier } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { pickAndOpen, togglePin } from '../actions';
import { confirmAction } from '../lib/confirm';
import { fileAccess } from '../lib/fileAccess';
import { linkOf, useRecent } from '../lib/recent';
import { formatBytes } from '../lib/format';
import { SIDEBAR_MAX, SIDEBAR_MIN, useStore, type Doc } from '../store';
import { canSplitWith, splitSideAt } from './SplitView';
import { ColumnsIcon, FileIcon, FolderIcon, LockIcon, MergeIcon, MoreIcon, PinIcon, PlusIcon, XIcon } from './icons';
import { EASE_OUT, SPEED } from './parts/motion';
import { Thumb } from './PageCard';
import { Button, IconButton, MenuList, MiddleTruncate, cx, useDismiss, type MenuItem } from './ui';
import { tip } from './parts/tip';

/** Dragging the edge narrower than this collapses the panel (like ChatGPT / Claude). */
const COLLAPSE_AT = 120;
/** Space between this panel and the next one (part of the panel's width). */
const GAP = 8;

/** File tabs only move up and down. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

async function closeDoc(doc: Doc) {
  if (doc.dirty && !(await confirmAction(`"${doc.name}" has changes that haven't been saved. Close it anyway?`, 'Close', { danger: true }))) {
    return;
  }
  useStore.getState().closeDoc(doc.id);
}

function DocTab({ doc, active }: { doc: Doc; active: boolean }) {
  // At Home no file is the one being worked on.
  active = useStore((s) => s.place === 'file') && active;
  const activate = useStore((s) => s.activate);
  const split = useStore((s) => !!s.split);
  const side = useStore((s) => (s.split?.left === doc.id ? 'left' : s.split?.right === doc.id ? 'right' : null));
  const dropTarget = useStore((s) => s.drag !== null && s.drag.overDocId === doc.id && s.drag.fromDocId !== doc.id);
  const first = doc.pages[0];
  const source = useStore((s) => (first ? s.sources.get(first.sourceId) : undefined));
  const color = useStore((s) => (doc.kind === 'merge' ? null : first ? s.colors[first.sourceId] : null));
  const size = useStore((s) => (doc.sourceId ? s.sources.get(doc.sourceId)?.bytes.length : undefined));
  // Pinning goes by the Recent list's entry for the file (files with a place on disk).
  const link = useRecent((r) => (doc.path && r.files.some((f) => f.link === doc.path || f.stored === doc.path) ? linkOf(doc) : undefined));
  const pinned = useRecent((r) => !!link && r.files.some((f) => f.link === link && f.pinned));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuRef = useDismiss(menu !== null, closeMenu);
  const n = doc.pages.length;
  // Drag a tab to reorder (after a few pixels, so clicks still just open it).
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: doc.id,
    transition: { duration: SPEED.mid, easing: EASE_OUT },
  });

  const store = useStore.getState();
  const menuItems: (MenuItem | 'sep')[] = [
    ...(link
      ? [
          {
            label: pinned ? 'Unpin from Home' : 'Pin to Home',
            icon: <PinIcon className="size-icon-md text-status" />,
            onSelect: () => void togglePin(link),
          },
          'sep' as const,
        ]
      : []),
    ...(split
      ? [
          { label: 'Show on the left', icon: <ColumnsIcon width={16} height={16} />, onSelect: () => store.openSplit(doc.id, 'left') },
          { label: 'Show on the right', icon: <ColumnsIcon width={16} height={16} />, onSelect: () => store.openSplit(doc.id, 'right') },
          { label: 'Close split screen', icon: <XIcon width={16} height={16} />, onSelect: store.closeSplit },
          'sep' as const,
        ]
      : [
          { label: 'Open in split screen', icon: <ColumnsIcon width={16} height={16} />, disabled: store.docs.length < 2, onSelect: () => store.openSplit(doc.id) },
          'sep' as const,
        ]),
    ...(doc.path && fileAccess.reveal
      ? [
          {
            label: 'Show in Explorer',
            icon: <FolderIcon width={16} height={16} />,
            onSelect: () => fileAccess.reveal?.(doc.path!).catch((e) => store.toast('error', String(e))),
          },
          'sep' as const,
        ]
      : []),
    { label: 'Close', icon: <XIcon width={16} height={16} />, shortcut: 'Middle-click', onSelect: () => closeDoc(doc) },
    {
      label: 'Close other files',
      icon: <XIcon width={16} height={16} />,
      disabled: useStore.getState().docs.length < 2,
      onSelect: async () => {
        for (const d of useStore.getState().docs) if (d.id !== doc.id) await closeDoc(d);
      },
    },
  ];

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('relative', isDragging && 'z-10')}
    >
      <div
        role="tab"
        tabIndex={0}
        data-doc-id={doc.id}
        aria-selected={active}
        {...listeners}
        className={cx(
          'group relative flex cursor-default items-center gap-2.5 rounded-lg py-1.5 pr-2 pl-2.5 transition-[background-color,box-shadow] duration-mid',
          isDragging && 'bg-elevated shadow-xl shadow-black/25 ring-1 ring-accent-500',
          !isDragging &&
            (dropTarget
              ? 'bg-accent-500/15 ring-2 ring-accent-500'
              : active
                ? 'bg-accent-500/14 ring-1 ring-accent-500/40 dark:bg-accent-400/14'
                : 'hover:bg-hover'),
        )}
        onClick={() => activate(doc.id)}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && activate(doc.id)}
        onAuxClick={(e) => e.button === 1 && closeDoc(doc)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        {...tip(doc.path ?? doc.name)}
      >
        {/* Colour of the file (merge documents show it per page) */}
        <span
          className={cx('absolute top-2 bottom-2 left-0 w-[3px] rounded-full transition-opacity duration-slow', !active && 'opacity-70')}
          style={{ background: doc.kind === 'merge' ? 'var(--color-accent-500)' : (color ?? 'transparent') }}
        />
        <span className="relative grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-tile">
          {first ? (
            <Thumb source={source} page={first} size={44} />
          ) : (
            <FileIcon width={16} height={16} className="text-ink-faint" />
          )}
          {doc.kind === 'merge' && (
            <span className="absolute right-0 bottom-0 grid h-4 w-4 place-items-center rounded-tl-[4px] bg-accent-600 text-white">
              <MergeIcon width={10} height={10} />
            </span>
          )}
        </span>
        {/* Full width for the name; it only makes room for the buttons while hovered. */}
        <span className="min-w-0 flex-1 leading-tight transition-[padding] duration-fast group-focus-within:pr-14 group-hover:pr-14">
          <span className={cx('flex items-center gap-1 text-[13px] text-ink', active && 'font-semibold')}>
            <MiddleTruncate text={doc.name} title={doc.path ?? doc.name} />
            {side && (
              <span {...tip(`In split screen, on the ${side}`)} className="shrink-0 rounded bg-accent-500/14 px-1 text-xs font-medium text-accent-600 dark:text-accent-300">
                {side === 'left' ? 'L' : 'R'}
              </span>
            )}
            {doc.protection && (
              <LockIcon width={14} height={14} className="shrink-0 text-tool-secure" aria-label="Password-protected" />
            )}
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
            className="h-6 w-6"
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left, y: r.bottom + 4 });
            }}
          >
            <MoreIcon width={14} height={14} />
          </IconButton>
          <IconButton
            label="Close (middle-click)"
            className="h-6 w-6"
            onClick={(e) => {
              e.stopPropagation();
              closeDoc(doc);
            }}
          >
            <XIcon width={14} height={14} />
          </IconButton>
        </span>
      </div>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-50"
            style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 160) }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <MenuList onClose={closeMenu} items={menuItems} />
          </div>,
          document.body,
        )}
    </li>
  );
}

/** Open documents, one tab each. Resizable; drag the edge far left to collapse. */
export function Sidebar() {
  const docs = useStore((s) => s.docs);
  const activeId = useStore((s) => s.activeId);
  const open = useStore((s) => s.sidebarOpen);
  const width = useStore((s) => s.sidebarWidth);
  const { setSidebarWidth, setSidebarOpen } = useStore.getState();
  // Width while resizing. Kept in a ref too: pointer events can outpace re-renders.
  const [live, setLiveState] = useState<number | null>(null);
  const liveRef = useRef<number | null>(null);
  const setLive = (w: number | null) => {
    liveRef.current = w;
    setLiveState(w);
  };
  const startRef = useRef<{ x: number; w: number } | null>(null);
  const files = docs.filter((d) => d.kind === 'file');
  const merges = docs.filter((d) => d.kind === 'merge');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // dnd-kit's own positions are held to the list's axis, so follow the real pointer.
  const stopFollowing = useRef<(() => void) | null>(null);
  const onDragStart = (e: DragStartEvent) => {
    const docId = String(e.active.id);
    const move = (ev: globalThis.PointerEvent) => useStore.setState({ tabDrag: { docId, x: ev.clientX, y: ev.clientY } });
    window.addEventListener('pointermove', move);
    stopFollowing.current = () => {
      window.removeEventListener('pointermove', move);
      useStore.setState({ tabDrag: null });
    };
  };
  const onDragEnd = (e: DragEndEvent) => {
    const drop = useStore.getState().tabDrag;
    stopFollowing.current?.();
    // Let go over the main area: open it beside the current file, on that side.
    const side = drop && canSplitWith(drop.docId) ? splitSideAt(drop.x, drop.y) : null;
    if (side) return useStore.getState().openSplit(String(e.active.id), side);
    const over = e.over?.id;
    if (!over || over === e.active.id) return;
    const all = useStore.getState().docs;
    const from = all.findIndex((d) => d.id === e.active.id);
    const to = all.findIndex((d) => d.id === over);
    // Dropped on a tab below: land after it; above: before it.
    useStore.getState().moveDoc(String(e.active.id), to > from ? (all[to + 1]?.id ?? null) : String(over));
  };

  const onHandleDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startRef.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    setLive(width);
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
    if (w < COLLAPSE_AT) setSidebarOpen(false);
    else setSidebarWidth(w);
  };

  // While resizing below the threshold, preview the collapse.
  const resizing = live !== null;
  const shown = resizing ? (live < COLLAPSE_AT ? 0 : Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, live))) : open ? width : 0;

  const section = (title: string, list: Doc[]) => (
    <section className="mb-2">
      <h2 className="flex h-8 items-center px-4 text-xs font-semibold text-ink-muted">
        {title} <span className="ml-1.5 font-medium tabular-nums">{list.length}</span>
      </h2>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => stopFollowing.current?.()}>
        <SortableContext items={list.map((d) => d.id)} strategy={verticalListSortingStrategy}>
          <ul role="tablist" aria-label={title} className="space-y-0.5 px-1.5">
            {list.map((d) => (
              <DocTab key={d.id} doc={d} active={d.id === activeId} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  );

  return (
    <aside
      aria-label="Open files"
      aria-hidden={shown === 0}
      className={cx('relative shrink-0 overflow-hidden', !resizing && 'transition-[width] duration-slow ease-[var(--ease-out)]')}
      style={{ width: shown === 0 ? 0 : shown + GAP }}
    >
      {/* Fixed-width content so text doesn't reflow while the panel animates. */}
      <div
        className="@container flex h-full flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-card"
        style={{ width: Math.max(shown, SIDEBAR_MIN) }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto pt-1 pb-2">
          <div className="px-2 pt-1 pb-1.5">
            <Button
              variant="outline"
              className="h-9 w-full ring-accent-500/50 text-accent-700 hover:bg-accent-500/10 dark:text-accent-300"
              onClick={() => pickAndOpen()}
              tip="Open PDFs or images"
              shortcut="open"
            >
              <PlusIcon className="size-icon-md" /> Add files
            </Button>
          </div>
          {files.length > 0 && section('Files', files)}
          {merges.length > 0 && section('Merged', merges)}
        </div>
      </div>
      {/* Stays mounted while resizing, even when previewing the collapse, so the release lands. */}
      {(shown > 0 || resizing) && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize files panel"
          {...tip('Drag to resize · drag fully left to hide · double-click to reset')}
          className="group absolute top-0 right-0 bottom-0 z-10 cursor-col-resize"
          style={{ width: GAP }}
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          onDoubleClick={() => setSidebarWidth(248)}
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
