import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent, type Modifier } from '@dnd-kit/core';
import { create } from 'zustand';
import { closeFiles, pickAndOpen, togglePin } from '../actions';
import { fileAccess } from '../lib/fileAccess';
import { prefs, usePref } from '../lib/prefs';
import { linkOf, useRecent } from '../lib/recent';
import { keyHint } from '../lib/shortcuts';
import { useStore, type Doc } from '../store';
import { canSplitWith, splitSideAt } from './SplitView';
import { ColumnsIcon, FolderIcon, PanelRightIcon, PinIcon, PlusIcon, SidebarIcon, XIcon } from './icons';
import type { MenuItem } from './ui';

/**
 * What the side tabs (Sidebar.tsx) and the top tabs (TopTabs.tsx) share: what a tab shows, its
 * menu, its keys and dragging. Each only draws the tabs its own way.
 */

export const closeDoc = (doc: Doc) => closeFiles([doc.id]);

/** Everything a tab shows about its file. */
export function useTabInfo(doc: Doc, active: boolean) {
  // At Home no file is the one being worked on.
  const isActive = useStore((s) => s.place === 'file') && active;
  const side = useStore((s) => (s.split?.left === doc.id ? 'left' : s.split?.right === doc.id ? 'right' : null));
  const dropTarget = useStore((s) => s.drag !== null && s.drag.overDocId === doc.id && s.drag.fromDocId !== doc.id);
  const first = doc.pages[0];
  const source = useStore((s) => (first ? s.sources.get(first.sourceId) : undefined));
  const color = useStore((s) => (doc.kind === 'merge' ? null : first ? s.colors[first.sourceId] : null));
  const size = useStore((s) => (doc.sourceId ? s.sources.get(doc.sourceId)?.bytes.length : undefined));
  // Pinning goes by the Recent list's entry for the file (files with a place on disk).
  const link = useRecent((r) => (doc.path && r.files.some((f) => f.link === doc.path || f.stored === doc.path) ? linkOf(doc) : undefined));
  const pinned = useRecent((r) => !!link && r.files.some((f) => f.link === link && f.pinned));
  return { active: isActive, side, dropTarget, first, source, color, size, link, pinned };
}

/** The other place for the tabs, as a menu row. */
export function tabPlaceItem(): MenuItem {
  const top = prefs.get('fileTabs') === 'top';
  return {
    label: top ? 'Show tabs on the side' : 'Show tabs on top',
    icon: top ? <SidebarIcon className="size-icon-md" /> : <PanelRightIcon className="size-icon-md rotate-[-90deg]" />,
    onSelect: () => prefs.set('fileTabs', top ? 'side' : 'top'),
  };
}

/** The tab's right-click / ⋯ menu: the same on the side and on top. */
export function tabMenuItems(doc: Doc, { link, pinned }: { link?: string; pinned: boolean }): (MenuItem | 'sep')[] {
  const store = useStore.getState();
  const many = store.docs.length > 1;
  const index = store.docs.findIndex((d) => d.id === doc.id);
  const after = store.docs.slice(index + 1).map((d) => d.id);
  return [
    ...(link
      ? [{ label: pinned ? 'Unpin from Home' : 'Pin to Home', icon: <PinIcon className="size-icon-md text-status" />, onSelect: () => void togglePin(link) }, 'sep' as const]
      : []),
    ...(store.split
      ? [
          { label: 'Show on the left', icon: <ColumnsIcon className="size-icon-md" />, onSelect: () => store.openSplit(doc.id, 'left') },
          { label: 'Show on the right', icon: <ColumnsIcon className="size-icon-md" />, onSelect: () => store.openSplit(doc.id, 'right') },
          { label: 'Close split screen', icon: <XIcon className="size-icon-md" />, onSelect: store.closeSplit },
          'sep' as const,
        ]
      : [
          { label: 'Open in split screen', icon: <ColumnsIcon className="size-icon-md" />, disabled: !many, why: 'Open another file first', onSelect: () => store.openSplit(doc.id) },
          'sep' as const,
        ]),
    ...(doc.path && fileAccess.reveal
      ? [
          {
            label: 'Show in Explorer',
            icon: <FolderIcon className="size-icon-md" />,
            onSelect: () => fileAccess.reveal?.(doc.path!).catch((e) => store.toast('error', String(e))),
          },
          'sep' as const,
        ]
      : []),
    { label: 'Close', icon: <XIcon className="size-icon-md" />, shortcut: keyHint('closeFile') ?? 'Middle-click', onSelect: () => closeDoc(doc) },
    {
      label: 'Close other files',
      icon: <XIcon className="size-icon-md" />,
      disabled: !many,
      why: 'No other files are open',
      onSelect: () => closeFiles(useStore.getState().docs.flatMap((d) => (d.id === doc.id ? [] : [d.id]))),
    },
    {
      label: 'Close files after this one',
      icon: <XIcon className="size-icon-md" />,
      disabled: !after.length,
      why: 'This is the last file',
      onSelect: () => closeFiles(after),
    },
    'sep',
    tabPlaceItem(),
  ];
}

/** Right-click on the tab bar itself, away from any tab. */
export function tabBarItems(): (MenuItem | 'sep')[] {
  return [{ label: 'Open a file…', icon: <PlusIcon className="size-icon-md" />, shortcut: keyHint('open'), onSelect: () => void pickAndOpen() }, 'sep', tabPlaceItem()];
}

/** Where a menu opened from the keyboard goes: under the tab. */
export const menuSpot = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + 8, y: r.bottom + 4 };
};

/** One open menu at a time, at a spot. */
export function useMenuAt() {
  const [at, setAt] = useState<{ x: number; y: number; keyboard?: boolean } | null>(null);
  const close = useCallback(() => setAt(null), []);
  return { at, open: setAt, close };
}

/**
 * Keys on a tab (one Tab stop for the list, roving focus): the arrows along the list, Home / End,
 * Enter or Space opens, Del closes, Shift+F10 or the menu key opens its menu.
 */
export function onTabKey(e: KeyboardEvent<HTMLElement>, doc: Doc, axis: 'x' | 'y', openMenu: () => void) {
  const el = e.currentTarget;
  const list = [...(el.closest('[data-tab-list]')?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])];
  const i = list.indexOf(el);
  const step = (to: number) => {
    e.preventDefault();
    list[Math.max(0, Math.min(list.length - 1, to))]?.focus();
  };
  const next = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
  const prev = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
  if (e.key === next) return step(i + 1);
  if (e.key === prev) return step(i - 1);
  if (e.key === 'Home') return step(0);
  if (e.key === 'End') return step(list.length - 1);
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    return useStore.getState().activate(doc.id);
  }
  if (e.key === 'Delete') {
    e.preventDefault();
    // The keyboard stays in the list: on the next tab, or the one before the last.
    const neighbour = list[i + 1] ?? list[i - 1];
    void closeFiles([doc.id]).then(() => {
      // Kept open (Cancel on unsaved changes): stay on it.
      const id = useStore.getState().docs.some((d) => d.id === doc.id) ? doc.id : neighbour?.dataset.docId;
      // After React has taken the tab away (a timer: frames don't run in a hidden window).
      setTimeout(() => document.querySelector<HTMLElement>(`[data-tab][data-doc-id="${id}"]`)?.focus());
    });
    return;
  }
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    e.preventDefault();
    openMenu();
  }
}

/** The tab that holds the list's one Tab stop: the active file, else the first. */
export const tabStop = (docs: Doc[], activeId: string | null, id: string) =>
  docs.some((d) => d.id === activeId) ? id === activeId : id === docs[0]?.id;

/**
 * Dragging tabs (dnd-kit): reorders along the list, and while dragging follows the real pointer
 * in `tabDrag`, so letting go over the main area opens the file in split screen there.
 */
export function useTabDrag(axis: 'x' | 'y') {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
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
    // Dropped on a tab after it: land after that one; before it: in front of it.
    useStore.getState().moveDoc(String(e.active.id), to > from ? (all[to + 1]?.id ?? null) : String(over));
  };
  const modifier: Modifier = ({ transform }) => (axis === 'x' ? { ...transform, y: 0 } : { ...transform, x: 0 });
  return { sensors, modifiers: [modifier], onDragStart, onDragEnd, onDragCancel: () => stopFollowing.current?.() };
}

/** Where the tabs are. */
export const useTabPlace = () => usePref('fileTabs');

/**
 * The side tabs' narrow "pictures only" width. A panel size, not a setting, so it's kept here
 * rather than in prefs (like the panel widths in the store).
 */
const NARROW_KEY = 'dreampdf.sidebarNarrow';
export const useSideTabs = create<{ narrow: boolean; setNarrow(on: boolean): void }>((set) => ({
  narrow: (() => {
    try {
      return localStorage.getItem(NARROW_KEY) === '1';
    } catch {
      return false;
    }
  })(),
  setNarrow(narrow) {
    set({ narrow });
    try {
      localStorage.setItem(NARROW_KEY, narrow ? '1' : '0');
    } catch {
      /* not kept */
    }
  },
}));
