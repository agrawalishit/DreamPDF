import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { comboOf, keyHint, matches } from '../lib/shortcuts';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PageRef } from '@dreampdf/engine';
import { TONE, TOOLS, toolContext, type Tool } from '../lib/tools';
import { RAIL_MAX, RAIL_MIN, getActiveDoc, useActiveDoc, useStore, type View } from '../store';
import { removePages } from '../lib/pageActions';
import { CheckIcon, MoreIcon, XIcon } from './icons';
import { EASE_OUT, SPEED } from './parts/motion';
import { Menu, MenuButton } from './parts/Menu';
import { Thumb } from './PageCard';
import { readerApi } from './ReadView';
import { SideSlot } from './SideSlot';
import { IconButton, Segmented, cx, type MenuItem } from './ui';
import { create } from 'zustand';
import { readOutline, wantsContents } from '../lib/outline';
import { ContentsPanel } from './ContentsPanel';

type RailTab = 'pages' | 'contents';

/** The tab each file shows (Pages, unless it was changed or the file asks for its contents). */
const useRailTab = create<{ tabs: Record<string, RailTab> }>(() => ({ tabs: {} }));
const setRailTab = (docId: string, tab: RailTab) => useRailTab.setState((s) => ({ tabs: { ...s.tabs, [docId]: tab } }));
const asked = new Set<string>();

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** What the rail's actions work on: the selected pages, else the page being read. */
function railTargets(): Set<string> {
  const s = useStore.getState();
  const doc = getActiveDoc();
  if (!doc) return new Set();
  const live = doc.pages.filter((p) => s.selected.has(p.id));
  if (live.length) return new Set(live.map((p) => p.id));
  const cur = doc.pages[doc.readIndex];
  return new Set(cur ? [cur.id] : []);
}

const go = (i: number) => (readerApi.goTo ? readerApi.goTo(i) : useStore.getState().setReadIndex(i));

function RailItem({
  page,
  index,
  size,
  current,
  selected,
  count,
  onClick,
  onContextMenu,
}: {
  page: PageRef;
  index: number;
  size: number;
  current: boolean;
  selected: boolean;
  count: number;
  onClick(e: MouseEvent, index: number): void;
  onContextMenu(e: MouseEvent, index: number): void;
}) {
  const source = useStore((s) => s.sources.get(page.sourceId));
  const numbers = useStore((s) => s.docs.find((d) => d.id === s.activeId)?.numbers);
  const watermark = useStore((s) => s.docs.find((d) => d.id === s.activeId)?.watermark);
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.id,
    transition: { duration: SPEED.mid, easing: EASE_OUT },
  });
  return (
    <li
      ref={setNodeRef}
      data-rail-index={index}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('relative', isDragging && 'z-10')}
    >
      <div
        {...listeners}
        role="option"
        aria-selected={selected}
        aria-current={current ? 'page' : undefined}
        aria-label={`Page ${index + 1}`}
        onClick={(e) => onClick(e, index)}
        onContextMenu={(e) => onContextMenu(e, index)}
        className={cx(
          'group relative cursor-pointer rounded-lg p-1.5 transition-[background-color,box-shadow] duration-fast',
          isDragging && 'bg-elevated shadow-xl shadow-black/30 ring-1 ring-accent-500',
          !isDragging && (selected ? 'bg-accent-500/15' : current ? 'bg-hover' : 'hover:bg-hover'),
        )}
      >
        <div className={cx('relative rounded-md transition-shadow duration-fast', current && 'ring-2 ring-accent-500')}>
          <Thumb source={source} page={page} size={size} watermark={watermark} height={page.rotation % 180 ? size : Math.round(size * 1.42)} numbers={numbers && { opts: numbers, index, count }} />
          {selected && (
            <span className="anim-in absolute top-1 left-1 grid h-5 w-5 place-items-center rounded-full bg-accent-600 text-white shadow ring-2 ring-white/90 dark:ring-black/40">
              <CheckIcon width={14} height={14} strokeWidth={3} />
            </span>
          )}
          {page.rotation !== 0 && (
            <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs font-medium text-white">{page.rotation}°</span>
          )}
        </div>
        <div className={cx('mt-1 text-center text-xs tabular-nums', current ? 'font-semibold text-accent-600 dark:text-accent-300' : 'text-ink-muted')}>
          {index + 1}
        </div>
      </div>
    </li>
  );
}

/**
 * Page thumbnails beside the reader (like Chrome's PDF viewer): click to jump, Ctrl/Shift+click
 * to select, drag to reorder, and quick page edits for the selection (or the page being read).
 */
export function PageRail({ width }: { width: number }) {
  const doc = useActiveDoc();
  const selected = useStore((s) => s.selected);
  const { select, clearSelection, move, setRailOpen } = useStore.getState();
  const listRef = useRef<HTMLUListElement>(null);
  // The list's real inner width (the scrollbar takes some of the panel's width).
  const [listWidth, setListWidth] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setListWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const pages = doc?.pages ?? [];
  const readIndex = doc?.readIndex ?? 0;
  const tab = useRailTab((s) => (doc ? s.tabs[doc.id] : undefined)) ?? 'pages';
  const sourceId = doc?.sourceId ?? pages[0]?.sourceId;

  // A file that asks to open with its contents showing gets them, the first time only.
  useEffect(() => {
    const id = doc?.id;
    const source = sourceId ? useStore.getState().sources.get(sourceId) : undefined;
    if (!id || !source || asked.has(id)) return;
    asked.add(id);
    void (async () => {
      if ((await wantsContents(source)) && (await readOutline(source)).length && !useRailTab.getState().tabs[id]) setRailTab(id, 'contents');
    })();
  }, [doc?.id, sourceId]);

  // Keep the page being read in view.
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-rail-index="${readIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [readIndex, tab]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  if (!doc) return null;
  // List padding (2 x 8 px) and item padding (2 x 6 px).
  const size = Math.max(80, Math.floor((listWidth || width - 16) - 28));
  const liveSelected = pages.filter((p) => selected.has(p.id));
  const n = liveSelected.length;
  const what = n > 0 ? `${n} selected page${n === 1 ? '' : 's'}` : `page ${readIndex + 1}`;

  const onClick = (e: MouseEvent, i: number) => {
    const id = pages[i]!.id;
    if (e.ctrlKey || e.metaKey) select(id, 'toggle');
    else if (e.shiftKey) select(id, 'range');
    else {
      // A plain click just reads that page (and sets the anchor for Shift+click).
      clearSelection();
      useStore.setState({ anchor: id });
      go(i);
    }
  };
  const onContextMenu = (e: MouseEvent, i: number) => {
    e.preventDefault();
    const id = pages[i]!.id;
    if (!selected.has(id)) {
      clearSelection();
      go(i);
    }
    setMenu({ x: e.clientX, y: e.clientY });
  };

  const onDragEnd = (e: DragEndEvent) => {
    const overId = e.over?.id;
    const activeId = String(e.active.id);
    if (!overId || overId === activeId) return;
    const ids = selected.has(activeId) ? new Set(liveSelected.map((p) => p.id)) : new Set([activeId]);
    const from = pages.findIndex((p) => p.id === activeId);
    const to = pages.findIndex((p) => p.id === overId);
    // Dropped below: land after the page it was dropped on; above: before it.
    let before: string | null = to > from ? (pages[to + 1]?.id ?? null) : String(overId);
    while (before && ids.has(before)) before = pages[pages.findIndex((p) => p.id === before) + 1]?.id ?? null;
    const reading = pages[readIndex]?.id;
    move(ids, before);
    // Stay on the page being read, wherever it ended up.
    const now = getActiveDoc()?.pages.findIndex((p) => p.id === reading) ?? -1;
    if (now >= 0 && now !== readIndex) requestAnimationFrame(() => go(now));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (tab !== 'pages') return;
    const c = comboOf(e);
    if (matches(c, 'delete')) {
      e.preventDefault();
      e.stopPropagation();
      removePages(railTargets());
    } else if (matches(c, 'selectAll')) {
      e.preventDefault();
      e.stopPropagation();
      useStore.getState().selectAll();
    } else if (e.key === 'Escape' && n) {
      e.stopPropagation();
      clearSelection();
    }
  };

  const ctx = toolContext();
  const item = (t: Tool, label = t.name): MenuItem => ({
    label,
    icon: <t.icon className={cx('size-icon-md', t.group !== 'delete' && TONE[t.group])} />,
    shortcut: t.group === 'delete' ? keyHint('delete') : undefined,
    danger: t.group === 'delete',
    onSelect: () => t.run(),
  });
  /** Everything else for these pages: the right-click menu, and the same behind the ⋯ button. */
  const others = (rotate: boolean): (MenuItem | 'sep')[] => [
    ...(rotate ? [item(TOOLS.rotateLeft), item(TOOLS.rotateRight)] : []),
    item(TOOLS.duplicate),
    item(TOOLS.insertBlank, 'Add blank page after'),
    'sep',
    item(TOOLS.crop),
    item(TOOLS.enhance),
    'sep',
    item(TOOLS.extractSelected, n > 1 ? `Extract ${n} pages to new PDF` : 'Extract to new PDF'),
    item(TOOLS.savePagesAsImages, n > 1 ? `Save ${n} pages as images…` : 'Save as image…'),
    'sep',
    item(TOOLS.deletePages, n > 1 ? `Delete ${n} pages` : 'Delete page'),
  ];

  return (
    <aside
      aria-label="Pages"
      className="anim-fade flex h-full w-full flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-card"
      onKeyDown={onKeyDown}
    >
      <div className="flex shrink-0 items-center gap-1 py-1.5 pr-1.5 pl-1.5">
        <Segmented
          label="Show"
          className="min-w-0 flex-1"
          value={tab}
          onChange={(t) => setRailTab(doc.id, t)}
          options={[
            { value: 'pages', label: 'Pages' },
            { value: 'contents', label: 'Contents' },
          ]}
        />
        <IconButton label="Hide pages panel" className="h-7 w-7" onClick={() => setRailOpen(false)}>
          <XIcon width={14} height={14} />
        </IconButton>
      </div>
      {tab === 'contents' ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-line">
          <ContentsPanel doc={doc} onShowPages={() => setRailTab(doc.id, 'pages')} />
        </div>
      ) : (
      <>
      {/* Turning a page is what reading needs; the rest is one step behind. */}
      <div role="toolbar" aria-label={`Tools for ${what}`} className="flex shrink-0 items-center gap-0.5 border-y border-line px-1.5 py-1">
        {[TOOLS.rotateLeft, TOOLS.rotateRight].map((t) => (
          <IconButton key={t.id} label={t.hint({ ...ctx, what })} className="h-7 w-7" disabled={!pages.length} onClick={() => t.run()}>
            <t.icon className={cx('size-icon-md', TONE[t.group])} />
          </IconButton>
        ))}
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-ink-faint tabular-nums">{n > 0 ? `${n} of ${pages.length} selected` : `Page ${readIndex + 1} of ${pages.length}`}</span>
        <MenuButton items={() => others(false)} align="end" aria-label={`More for ${what}`} tip={`More for ${what}`} disabled={!pages.length} className="h-7 w-7 px-0">
          <MoreIcon className="size-icon-md" />
        </MenuButton>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={onDragEnd}>
        <SortableContext items={pages.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <ul
            ref={listRef}
            role="listbox"
            aria-multiselectable
            aria-label="Pages"
            tabIndex={0}
            className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-2 outline-none"
          >
            {pages.map((p, i) => (
              <RailItem
                key={p.id}
                page={p}
                index={i}
                size={size}
                current={i === readIndex}
                selected={selected.has(p.id)}
                count={pages.length}
                onClick={onClick}
                onContextMenu={onContextMenu}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <p className="shrink-0 border-t border-line px-3 py-1.5 text-xs leading-snug text-ink-faint">
        Drag to reorder · Ctrl/Shift+click to select
      </p>
      </>
      )}

      {menu && <Menu at={menu} items={others(true)} onClose={closeMenu} label={`Tools for ${what}`} />}
    </aside>
  );
}

/** The rail's place on the right of the reader. */
/** `show`: the view wants the panel; whether it is open is read here, so a toggle stays local. */
export function RailSlot({ show: wanted, view }: { show: boolean; view: View | undefined }) {
  const show = useStore((s) => s.railOpen) && wanted;
  const width = useStore((s) => s.railWidth);
  const { setRailWidth, setRailOpen } = useStore.getState();
  return (
    <SideSlot
      show={show}
      width={width}
      min={RAIL_MIN}
      max={RAIL_MAX}
      collapseAt={110}
      defaultWidth={196}
      label="pages panel"
      instantKey={view}
      onWidth={setRailWidth}
      onHide={() => setRailOpen(false)}
    >
      {(w) => <PageRail width={w} />}
    </SideSlot>
  );
}
