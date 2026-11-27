import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  DEFAULT_PAGE_NUMBERS,
  deletePages,
  insertPages,
  movePages,
  newId,
  pagesOfSource,
  rotatePages,
  type Annotation,
  type ImageFit,
  type LockOptions,
  type PageNumberOptions,
  type PageRef,
  type Source,
  type TextAlign,
  type TextContent,
  type TextFont,
} from '@dreampdf/engine';
import { DEFAULT_WATERMARK, type ShapeType, type WatermarkOptions } from '@dreampdf/engine';
import type { Bookmark } from './lib/fileAccess';
import type { Guides } from './lib/snap';
import { gridPlaces, noteTransition, readerPlaces, type ReaderPlace } from './lib/viewTransition';
import { IS_PHONE } from './lib/phone';
import { prefs } from './lib/prefs';

/**
 * Distinct tags so you can tell which file each page came from (shown in merge documents).
 * No amber/orange/red: amber means "edited" and bookmarks, red means delete.
 */
const FILE_COLORS = ['#6366f1', '#10b981', '#06b6d4', '#d946ef', '#84cc16', '#8b5cf6', '#14b8a6', '#ec4899'];

export type Dialog =
  | null
  | 'split'
  | 'extract'
  | 'pageNumbers'
  | 'watermark'
  | 'settings'
  | 'shortcuts'
  | 'merge'
  | 'insert'
  | 'compress'
  | 'lock'
  | 'unlock'
  | 'toImages'
  | 'imagesToPdf'
  | 'crop'
  | 'enhance';
export type View = 'pages' | 'read';
export type Tool = 'hand' | 'pointer' | 'pen' | 'highlighter' | 'line' | 'eraser' | 'text' | 'shape';
/** Reader zoom that follows the window: whole width, whole page, or none (manual). */
export type Fit = 'width' | 'page' | null;
/** How one open file is zoomed in the reader. */
export interface FileZoom {
  zoom: number;
  fit: Fit;
}
/** The app's two places: Home (files stay open behind it), or the active file. */
export type Place = 'home' | 'file';

/**
 * An open tab. `file` = one opened file; `merge` = a document assembled from pages
 * of several files (the only kind that colour-codes pages by origin).
 */
export interface Doc {
  id: string;
  kind: 'file' | 'merge';
  name: string;
  /** File on disk this document saves to (desktop only). */
  path?: string;
  /** The file it was opened from (`file` documents). */
  sourceId?: string;
  /** User already agreed to overwrite `path` this session. */
  overwriteOk?: boolean;
  pages: PageRef[];
  past: PageRef[][];
  future: PageRef[][];
  /** Changed since it was opened / last saved. */
  dirty: boolean;
  view: View;
  /** Page the reader is on (index into pages). */
  readIndex: number;
  /** Page numbers stamped on save/export (and shown live), or none. */
  numbers?: PageNumberOptions;
  /** Text across every page, stamped on save/export (and shown live), or none. */
  watermark?: WatermarkOptions;
  /** Password the file had when opened (or was given); Save and Save a copy keep it. */
  protection?: LockOptions;
  /** Key of the last change: another change with the same key joins its undo step. */
  mergeKey?: string;
  /** Guides by page id. On-screen helpers: never in undo, never saved. */
  guides?: Record<string, Guides>;
}

/** The mark being moved or edited in the reader. */
export interface MarkSelection {
  pageId: string;
  id: string;
  /** Typing into a text box. */
  editing: boolean;
  /** A picture's handles crop instead of resize. */
  cropping?: boolean;
  /** Groups what's typed during this selection into one undo step. */
  session: string;
  /** A new text box: joins the page once it has something to show. */
  pending?: Annotation;
}

/** How the next text box starts, from what was used last. */
export interface TextStyle {
  font: TextFont;
  align: TextAlign;
  color: string;
  /** Font size in points. */
  size: number;
  /** Background opacity a box gets when it's given a colour. */
  bgOpacity: number;
}

export const TEXT_BG_OPACITY = 0.75;
const TEXT_STYLE_DEFAULTS: TextStyle = { font: 'inter', align: 'left', color: '#000000', size: 18, bgOpacity: TEXT_BG_OPACITY };

const TEXT_STYLE_KEY = 'dreampdf.textStyle';
const savedTextStyle = (): TextStyle => {
  try {
    const saved = { ...TEXT_STYLE_DEFAULTS, ...JSON.parse(localStorage.getItem(TEXT_STYLE_KEY) ?? '{}') };
    // The old default was saved along with every other text setting.
    return saved.color === '#111827' ? { ...saved, color: TEXT_STYLE_DEFAULTS.color } : saved;
  } catch {
    return TEXT_STYLE_DEFAULTS;
  }
};

const WATERMARK_KEY = 'dreampdf.watermark';
const savedWatermark = (): WatermarkOptions => {
  try {
    return { ...DEFAULT_WATERMARK, ...JSON.parse(localStorage.getItem(WATERMARK_KEY) ?? '{}') };
  } catch {
    return DEFAULT_WATERMARK;
  }
};

/** How the next shape starts, from what was used last. */
export interface ShapeStyle {
  type: ShapeType;
  color: string;
  fill: string | null;
  fillOpacity: number;
}

const SHAPE_STYLE_KEY = 'dreampdf.shapeStyle';
const SHAPE_STYLE_DEFAULTS: ShapeStyle = { type: 'rectangle', color: '#000000', fill: null, fillOpacity: 1 };
const savedShapeStyle = (): ShapeStyle => {
  try {
    return { ...SHAPE_STYLE_DEFAULTS, ...JSON.parse(localStorage.getItem(SHAPE_STYLE_KEY) ?? '{}') };
  } catch {
    return SHAPE_STYLE_DEFAULTS;
  }
};

const RULERS_KEY = 'dreampdf.rulers';
const savedRulers = () => {
  try {
    return localStorage.getItem(RULERS_KEY) === '1';
  } catch {
    return false;
  }
};

export type SplitSide = 'left' | 'right';

/** Two documents side by side. `activeId` is always one of them. */
export interface SplitScreen {
  left: string;
  right: string;
  /** The left side's share of the width. */
  ratio: number;
}

/** Alignment lines shown while a mark is snapped, in visible page points. */
export interface SnapLines {
  pageId: string;
  x: number[];
  y: number[];
}

/** A box with no text and no background shows nothing, so it isn't worth keeping. */
const showsSomething = (c: TextContent | undefined) => !!c && (c.text.trim() !== '' || (!!c.bg && c.bgOpacity > 0));

/** An in-progress page drag (custom, so it can cross into other documents' tabs). */
export interface PageDrag {
  fromDocId: string;
  pageIds: string[];
  x: number;
  y: number;
  /** Insertion index in the active document, when over the page grid. */
  insertAt: number | null;
  /** Sidebar tab under the pointer. */
  overDocId: string | null;
}

export interface Toast {
  id: string;
  kind: 'info' | 'error' | 'success';
  text: string;
  /** A button on the message ("Undo"). Pressing it also closes the message. */
  action?: ToastAction;
}
export interface ToastAction {
  label: string;
  run(): void;
}

/** Where a file was left: its page, the exact spot on it and the zoom. */
export interface Spot extends FileZoom {
  page: number;
  place?: Omit<ReaderPlace, 'readIndex'>;
}

/** A loaded file to open. Without `spot` and `view` it opens where it was left, in its usual view. */
export interface OpenItem {
  source: Source;
  path?: string;
  protection?: LockOptions;
  spot?: Spot;
  view?: View;
}

/** A file that was closed, as it was, so it can be opened again. */
export interface ClosedFile {
  doc: Doc;
  zoom: FileZoom;
  /** Where its tab was. */
  index: number;
  /** Closed with changes the user chose not to keep: it comes back from the disk, as last saved. */
  discarded: boolean;
}

export const THUMB_MIN = 96;
export const THUMB_MAX = 320;
const THUMB_STEP = 32;
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 6;
const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];

/** Next preset zoom level up or down from `z`. */
export function nextZoomStep(z: number, dir: 1 | -1): number {
  return (dir > 0 ? ZOOM_STEPS.find((s) => s > z + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001)) ?? z;
}

export const INK_COLORS = ['#e11d48', '#f97316', '#2563eb', '#16a34a', '#7c3aed', '#111827'];
export const HIGHLIGHT_COLORS = ['#facc15', '#fb923c', '#4ade80', '#22d3ee', '#f472b6', '#a78bfa'];
/** Stroke widths in points: default, and the range of the thickness slider. */
export const STROKE_DEFAULTS = { pen: 2, line: 2, highlighter: 14, shape: 2 };
export const STROKE_RANGE = { pen: [0.5, 12], line: [0.5, 12], highlighter: [4, 40], shape: [0.5, 12] } as const;
export type StrokeTool = keyof typeof STROKE_DEFAULTS;

const STROKES_KEY = 'dreampdf.strokeWidths';
const savedStrokes = (): Record<StrokeTool, number> => {
  try {
    const v = JSON.parse(localStorage.getItem(STROKES_KEY) ?? '{}');
    const out = { ...STROKE_DEFAULTS };
    for (const k of Object.keys(out) as StrokeTool[]) {
      const [lo, hi] = STROKE_RANGE[k];
      if (typeof v[k] === 'number' && v[k] >= lo && v[k] <= hi) out[k] = v[k];
    }
    return out;
  } catch {
    return { ...STROKE_DEFAULTS };
  }
};

const PREVIEW_KEY = 'dreampdf.previewOpen';
const savedPreviewOpen = () => {
  try {
    return localStorage.getItem(PREVIEW_KEY) !== '0';
  } catch {
    return true;
  }
};

const PREVIEW_WIDTH_KEY = 'dreampdf.previewWidth';
export const PREVIEW_MIN = 240;
export const PREVIEW_MAX = 640;
const savedPreviewWidth = () => {
  try {
    const v = Number(localStorage.getItem(PREVIEW_WIDTH_KEY));
    if (v >= PREVIEW_MIN && v <= PREVIEW_MAX) return v;
  } catch {
    /* storage unavailable */
  }
  return 320;
};

const RAIL_KEY = 'dreampdf.railOpen';
const RAIL_WIDTH_KEY = 'dreampdf.railWidth';
export const RAIL_MIN = 140;
export const RAIL_MAX = 360;
const savedRail = () => {
  try {
    return localStorage.getItem(RAIL_KEY) !== '0';
  } catch {
    return true;
  }
};
const savedRailWidth = () => {
  try {
    const v = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (v >= RAIL_MIN && v <= RAIL_MAX) return v;
  } catch {
    /* storage unavailable */
  }
  return 196;
};

const PRINT_PIN_KEY = 'dreampdf.printPinned';
const savedPrintPinned = () => {
  try {
    return localStorage.getItem(PRINT_PIN_KEY) === '1';
  } catch {
    return false;
  }
};

const SIDEBAR_KEY = 'dreampdf.sidebarWidth';
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 480;
const savedSidebarWidth = () => {
  try {
    const v = Number(localStorage.getItem(SIDEBAR_KEY));
    if (v >= SIDEBAR_MIN && v <= SIDEBAR_MAX) return v;
  } catch {
    /* storage unavailable */
  }
  return 232;
};

export interface State {
  sources: Map<string, Source>;
  /** Original image bytes for image-derived sources, so a new image fit can be re-applied. */
  images: Record<string, { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }>;
  colors: Record<string, string>;
  docs: Doc[];
  activeId: string | null;
  /** At Home the active file is hidden, and nothing may act on it. */
  place: Place;
  /** Files closed this session, newest last. */
  closed: ClosedFile[];
  selected: Set<string>;
  /** Last plainly-clicked page, for shift-click ranges. */
  anchor: string | null;
  /** Page the grid should scroll into view (e.g. just inserted). */
  revealId: string | null;
  /** Pages copied or cut, for pasting (lib/pageClipboard.ts). */
  pageClipboard: { id: string; pages: PageRef[] } | null;
  /** Page that briefly glows in the grid (the one just read). Not a selection. */
  glowId: string | null;
  /** Page shown in the preview panel (while it's open). */
  previewId: string | null;
  drag: PageDrag | null;
  /** Files from Explorer are being dragged over the window. */
  fileDragging: boolean;
  /** Where those files would be inserted (null = they'd open as new tabs). */
  fileDropAt: number | null;

  // Reader
  tool: Tool;
  penColor: string;
  highlightColor: string;
  /** Thickness of each drawing tool, in points. */
  strokeWidths: Record<StrokeTool, number>;
  /** Every open file's own zoom, by document (see `zoomOf`). */
  zooms: Record<string, FileZoom>;
  /** The active file's zoom: always the same as its entry in `zooms` (`withZooms` sees to it). */
  zoom: number;
  fit: Fit;
  markSel: MarkSelection | null;
  split: SplitScreen | null;
  shapeStyle: ShapeStyle;
  /** A file being dragged out of the sidebar, to open in split screen. */
  tabDrag: { docId: string; x: number; y: number } | null;
  /** Rulers and guides are showing. */
  rulers: boolean;
  snap: SnapLines | null;
  /** Page of the mark being dragged: it shows past the page's edge meanwhile. */
  markDrag: string | null;
  imageMargin: number;
  /** A newer version that's ready to install. */
  update: { version: string; notes?: string } | null;
  textStyle: TextStyle;

  /** Last page-number settings used (the dialog's starting point). */
  pageNumbers: PageNumberOptions;
  /** The watermark used last, offered for the next document. */
  watermark: WatermarkOptions;
  imageFit: ImageFit;
  thumbSize: number;
  sidebarOpen: boolean;
  sidebarWidth: number;
  sidebarTab: 'files' | 'bookmarks';
  bookmarks: Bookmark[];
  /** Right-hand preview + page info panel (pages view). */
  previewOpen: boolean;
  previewWidth: number;
  /** Page thumbnails beside the reader (like Chrome's PDF viewer). */
  railOpen: boolean;
  railWidth: number;
  /** Print button shown next to Save. */
  printPinned: boolean;
  dialog: Dialog;
  busy: string | null;
  toasts: Toast[];

  registerSources(sources: Source[]): void;
  replaceSource(source: Source): void;
  rememberImage(sourceId: string, bytes: Uint8Array, mime: 'image/png' | 'image/jpeg'): void;
  /** One tab per source (with its file path, if known); activates the last one. */
  openSources(items: OpenItem[]): void;
  goHome(): void;
  /** From Home back to the file that was showing, if it's still open. */
  backToFile(): void;
  /** Move a tab before another one (null = to the end). */
  moveDoc(id: string, beforeId: string | null): void;
  setProtection(docId: string, protection: LockOptions | undefined): void;
  /** New tab from existing pages (merge / images to PDF). */
  newDoc(kind: Doc['kind'], name: string, pages: PageRef[]): void;
  /**
   * `discarded`: the user was asked and chose not to keep the changes. Without it, a file
   * closed with unsaved changes isn't remembered, so it can't come back looking complete.
   */
  closeDoc(id: string, opts?: { discarded?: boolean }): void;
  /** Put a closed file back as it was (use `reopenClosed` in actions). */
  restoreClosed(file: ClosedFile): void;
  dropClosed(file: ClosedFile): void;
  activate(id: string): void;
  /** Show a file beside the active one, or on `side` when already split. */
  openSplit(id: string, side?: SplitSide): void;
  swapSplit(): void;
  closeSplit(): void;
  setSplitRatio(ratio: number): void;
  /** One file's zoom (the active file or not). */
  setFileZoom(id: string, zoom: Partial<FileZoom>): void;
  setView(view: View, readIndex?: number): void;
  /** On the active document, or on `docId` (the other side of a split screen). */
  setReadIndex(i: number, docId?: string): void;
  setDocFile(id: string, path: string, name: string): void;
  confirmOverwrite(id: string): void;

  rotate(ids: Set<string>, delta: 90 | -90): void;
  remove(ids: Set<string>): void;
  move(ids: Set<string>, beforeId: string | null): void;
  duplicate(ids: Set<string>): void;
  /** Insert into the active document and select the new pages. */
  insert(pages: PageRef[], at: number): void;
  /** Insert into any document (appends when `at` is null). */
  insertInto(docId: string, pages: PageRef[], at: number | null): void;
  /** Changes with the same `merge` key in a row are one undo step (a drag, typing). */
  setAnnotations(pageId: string, update: (current: Annotation[]) => Annotation[], merge?: string): void;
  /** Select a mark in the reader, or nothing. Leaving a text box that shows nothing removes it. */
  selectMark(sel: MarkSelection | null): void;
  /** Change the selected mark. */
  updateMark(update: (mark: Annotation) => Annotation, merge?: string): void;
  /** Move the selected mark to another page, at new coordinates; `toDocId` if it's in the other split-screen file. */
  moveMark(toPageId: string, points: number[], merge: string, toDocId?: string): void;
  setShapeStyle(patch: Partial<ShapeStyle>): void;
  setRulers(on: boolean): void;
  setGuides(pageId: string, update: (g: Guides) => Guides): void;
  setImageMargin(margin: number): void;
  deleteMark(): void;
  setTextStyle(patch: Partial<TextStyle>): void;
  /**
   * Swap pages of the active document for reworked ones (crop, straighten, enhance), as one
   * undo step. `derived` are the new sources, each mapped to the source it was made from
   * (it keeps that file's colour).
   */
  replacePages(replacements: Map<string, PageRef>, derived: { source: Source; from: string }[]): void;
  undo(): void;
  redo(): void;
  markSaved(docId: string): void;

  select(id: string, mode: 'single' | 'toggle' | 'range'): void;
  selectAll(): void;
  clearSelection(): void;
  setRevealId(id: string | null): void;
  setGlowId(id: string | null): void;
  setPreviewId(id: string | null): void;
  setDrag(drag: PageDrag | null): void;
  setFileDrag(dragging: boolean, at: number | null): void;

  setTool(tool: Tool): void;
  setInkColor(color: string): void;
  setStrokeWidth(tool: StrokeTool, width: number): void;
  setZoom(zoom: number): void;
  setFit(fit: Fit): void;

  /** Turn page numbers on (with options) or off for a document. */
  setDocNumbers(docId: string, opts: PageNumberOptions | null): void;
  setDocWatermark(docId: string, opts: WatermarkOptions | null): void;
  setImageFit(fit: ImageFit): void;
  setThumbSize(px: number): void;
  stepThumbSize(direction: 1 | -1): void;
  setSidebarOpen(open: boolean): void;
  setSidebarWidth(px: number): void;
  setSidebarTab(tab: 'files' | 'bookmarks'): void;
  setBookmarks(list: Bookmark[]): void;
  setPreviewOpen(open: boolean): void;
  setPreviewWidth(px: number): void;
  setPrintPinned(pinned: boolean): void;
  setRailOpen(open: boolean): void;
  setRailWidth(px: number): void;
  setDialog(d: Dialog): void;
  setBusy(msg: string | null): void;
  /** Errors stay until closed; the rest go by themselves. */
  toast(kind: Toast['kind'], text: string, action?: ToastAction): void;
  dismissToast(id: string): void;
}

const HISTORY_LIMIT = 200;
/** A file opens on its pages on a PC, and for reading on a phone. */
const firstView = (ownFile: boolean): View => (IS_PHONE ? 'read' : ownFile ? prefs.get('openIn') : 'pages');
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
const CLOSED_LIMIT = 10;

/** How a file that was never opened before starts. A phone reads at the screen's width. */
export function startingZoom(): FileZoom {
  const start = IS_PHONE ? 'width' : prefs.get('startZoom');
  return { zoom: 1, fit: start === 'actual' ? null : start };
}

/** Where a file was left last time, asked as it opens, so it's right from the first picture. Set by lib/recent.ts. */
export const opening: { spotFor?: (doc: Doc, size: number) => Spot | undefined } = {};

/**
 * Every file has its own zoom. `zoom` and `fit` are the active file's, so whatever changes the
 * active file, or writes `zoom` / `fit`, goes through here and both change in the same update:
 * nothing is ever drawn with another file's zoom.
 */
export function withZooms(s: Pick<State, 'activeId' | 'zooms' | 'zoom' | 'fit'>, patch: Partial<State>): Partial<State> {
  const id = patch.activeId !== undefined ? patch.activeId : s.activeId;
  let zooms = patch.zooms ?? s.zooms;
  if (id && (patch.zoom !== undefined || patch.fit !== undefined)) {
    const was = zooms[id] ?? startingZoom();
    zooms = { ...zooms, [id]: { zoom: patch.zoom ?? was.zoom, fit: patch.fit !== undefined ? patch.fit : was.fit } };
  }
  if (id === s.activeId && zooms === s.zooms) return patch;
  const now = (id && zooms[id]) || startingZoom();
  return { ...patch, zooms, zoom: now.zoom, fit: now.fit };
}

/** Never shown (every open file has its own), but one object, so a store selector can answer with it. */
const FALLBACK_ZOOM = startingZoom();
/** One file's zoom. */
export const zoomOf = (s: Pick<State, 'zooms'>, docId: string): FileZoom => s.zooms[docId] ?? FALLBACK_ZOOM;

export const useStore = create<State>()((rawSet, get, api) => {
  // Every change, from here or from `useStore.setState`, keeps the zooms straight.
  const set = (patch: Partial<State> | ((s: State) => Partial<State>)) => rawSet((s) => withZooms(s, typeof patch === 'function' ? patch(s) : patch));
  api.setState = set as typeof api.setState;

  /** The file being worked on: none while at Home. */
  const active = () => (get().place === 'home' ? undefined : get().docs.find((d) => d.id === get().activeId));

  const updateDoc = (id: string, fn: (d: Doc) => Doc) => set({ docs: get().docs.map((d) => (d.id === id ? fn(d) : d)) });

  /** Apply a page change to a document (default: active) and record history. */
  const commit = (next: PageRef[], docId = active()?.id, merge?: string) => {
    const doc = get().docs.find((d) => d.id === docId);
    if (!doc || next === doc.pages) return;
    updateDoc(doc.id, (d) => ({
      ...d,
      pages: next,
      past: merge && d.mergeKey === merge ? d.past : [...d.past, d.pages].slice(-HISTORY_LIMIT),
      mergeKey: merge,
      future: [],
      dirty: true,
      readIndex: Math.min(d.readIndex, Math.max(0, next.length - 1)),
    }));
    pruneSelection();
  };

  const pruneSelection = () => {
    const live = new Set(active()?.pages.map((p) => p.id));
    const sel = get().selected;
    if ([...sel].some((id) => !live.has(id))) set({ selected: new Set([...sel].filter((id) => live.has(id))) });
  };

  const addDoc = (doc: Doc, zoom: FileZoom = startingZoom(), index = get().docs.length) => {
    const { split, activeId, docs, zooms } = get();
    set({
      docs: [...docs.slice(0, index), doc, ...docs.slice(index)],
      activeId: doc.id,
      place: 'file',
      selected: new Set(),
      anchor: null,
      split: replaced(split, activeId, doc.id),
      zooms: { ...zooms, [doc.id]: zoom },
    });
    if (split) toReader(doc.id);
  };
  /** Forget where a document that can't come back was left. */
  const forget = (id: string) => {
    readerPlaces.delete(id);
    gridPlaces.delete(id);
  };
  /** The split screen with a document on the side `old` was on. */
  const replaced = (split: SplitScreen | null, old: string | null, id: string): SplitScreen | null => {
    if (!split) return null;
    return split.left === old ? { ...split, left: id } : { ...split, right: id };
  };
  /** Both sides of a split screen are readers. */
  const toReader = (id: string) => updateDoc(id, (d) => (d.view === 'read' || d.pages.length === 0 ? d : { ...d, view: 'read' }));

  return {
    sources: new Map(),
    images: {},
    colors: {},
    docs: [],
    activeId: null,
    place: 'file',
    closed: [],
    selected: new Set(),
    anchor: null,
    revealId: null,
    pageClipboard: null,
    glowId: null,
    previewId: null,
    drag: null,
    fileDragging: false,
    fileDropAt: null,

    tool: 'pointer',
    penColor: INK_COLORS[0]!,
    highlightColor: HIGHLIGHT_COLORS[0]!,
    strokeWidths: savedStrokes(),
    zooms: {},
    ...startingZoom(),
    markSel: null,
    split: null,
    tabDrag: null,
    shapeStyle: savedShapeStyle(),
    rulers: savedRulers(),
    snap: null,
    markDrag: null,
    imageMargin: prefs.get('imageMargin'),
    update: null,
    textStyle: savedTextStyle(),

    pageNumbers: DEFAULT_PAGE_NUMBERS,
    watermark: savedWatermark(),
    imageFit: prefs.get('imageFit'),
    thumbSize: 168,
    sidebarOpen: window.innerWidth >= 900,
    sidebarWidth: savedSidebarWidth(),
    sidebarTab: 'files',
    bookmarks: [],
    previewOpen: savedPreviewOpen() && window.innerWidth >= 1100,
    previewWidth: savedPreviewWidth(),
    railOpen: savedRail() && window.innerWidth >= 900,
    railWidth: savedRailWidth(),
    printPinned: savedPrintPinned(),
    dialog: null,
    busy: null,
    toasts: [],

    registerSources(newSources) {
      const sources = new Map(get().sources);
      const colors = { ...get().colors };
      newSources.forEach((s) => {
        sources.set(s.id, s);
        colors[s.id] ??= FILE_COLORS[Object.keys(colors).length % FILE_COLORS.length]!;
      });
      set({ sources, colors });
    },

    replaceSource(source) {
      const sources = new Map(get().sources);
      sources.set(source.id, source);
      set({ sources });
    },

    rememberImage: (sourceId, bytes, mime) => set({ images: { ...get().images, [sourceId]: { bytes, mime } } }),

    openSources(items) {
      if (items.length === 0) return;
      get().registerSources(items.map((i) => i.source));
      for (const { source: s, path, protection, ...as } of items) {
        const doc: Doc = {
          id: newId('doc'),
          kind: 'file',
          name: s.name,
          path,
          protection,
          sourceId: s.id,
          pages: pagesOfSource(s),
          past: [],
          future: [],
          dirty: false,
          view: as.view ?? firstView(!get().images[s.id]),
          readIndex: 0,
        };
        const spot = as.spot ?? opening.spotFor?.(doc, s.bytes.length);
        if (spot) {
          doc.readIndex = Math.min(spot.page, Math.max(0, doc.pages.length - 1));
          if (spot.place && doc.readIndex === spot.page) readerPlaces.set(doc.id, { ...spot.place, readIndex: spot.page });
        }
        addDoc(doc, spot && { zoom: clampZoom(spot.zoom), fit: spot.fit });
      }
    },

    newDoc(kind, name, pages) {
      addDoc({ id: newId('doc'), kind, name, pages, past: [], future: [], dirty: true, view: firstView(false), readIndex: 0 });
    },

    goHome() {
      // What's being typed or placed is finished first; the reader notes its own spot.
      get().selectMark(null);
      set({ place: 'home', drag: null, tabDrag: null });
    },
    backToFile() {
      if (get().docs.some((d) => d.id === get().activeId)) set({ place: 'file' });
    },

    closeDoc(id, opts) {
      get().selectMark(null);
      const { docs, activeId, zooms } = get();
      const i = docs.findIndex((d) => d.id === id);
      if (i === -1) return;
      const doc = docs[i]!;
      // Without a file on disk, discarded changes leave nothing to come back to.
      const keep = doc.pages.length > 0 && (!doc.dirty || (opts?.discarded && doc.path));
      const closed = keep ? [...get().closed, { doc, zoom: zooms[id] ?? startingZoom(), index: i, discarded: doc.dirty }] : get().closed;
      const rest = docs.filter((d) => d.id !== id);
      const { split } = get();
      const inSplit = split?.left === id || split?.right === id;
      const other = inSplit ? (split.left === id ? split.right : split.left) : null;
      const nextActive = activeId === id ? (other ?? rest[Math.min(i, rest.length - 1)]?.id ?? null) : activeId;
      const { [id]: _, ...zoomsLeft } = zooms;
      set({ docs: rest, activeId: nextActive, zooms: zoomsLeft, closed: closed.slice(-CLOSED_LIMIT), ...(activeId === id ? { selected: new Set(), anchor: null } : {}), ...(inSplit ? { split: null } : {}) });
      if (!keep) forget(id);
      closed.slice(0, -CLOSED_LIMIT).forEach((c) => forget(c.doc.id));
    },

    restoreClosed(file) {
      get().dropClosed(file);
      addDoc(file.doc, file.zoom, Math.min(file.index, get().docs.length));
    },
    dropClosed: (file) => set({ closed: get().closed.filter((c) => c !== file) }),

    moveDoc(id, beforeId) {
      const docs = get().docs;
      const doc = docs.find((d) => d.id === id);
      if (!doc || id === beforeId) return;
      const rest = docs.filter((d) => d.id !== id);
      const at = beforeId === null ? rest.length : rest.findIndex((d) => d.id === beforeId);
      if (at === -1) return;
      set({ docs: [...rest.slice(0, at), doc, ...rest.slice(at)] });
    },

    setProtection: (docId, protection) => updateDoc(docId, (d) => ({ ...d, protection, dirty: true })),

    activate(id) {
      const { activeId, split, place } = get();
      if (activeId === id) {
        if (place === 'home') get().backToFile();
        return;
      }
      get().selectMark(null);
      if (!split) return set({ activeId: id, place: 'file', selected: new Set(), anchor: null });
      // In a split screen, a file that isn't showing replaces the active side.
      const showing = split.left === id || split.right === id;
      set({ activeId: id, place: 'file', selected: new Set(), anchor: null, split: showing ? split : replaced(split, activeId, id) });
      toReader(id);
    },

    openSplit(id, side) {
      const { docs, activeId, split } = get();
      if (!activeId || docs.length < 2) return;
      get().backToFile();
      if (split && side) {
        const other = side === 'left' ? split.right : split.left;
        if (id === other) return get().swapSplit();
        const replacing = side === 'left' ? split.left : split.right;
        if (id === replacing) return get().activate(id);
        set({ split: { ...split, [side]: id } });
        // The replaced file is gone from the screen, so activate() mustn't look for it.
        if (activeId === replacing) set({ activeId: other });
        get().activate(id);
        return;
      }
      if (split) return get().activate(id);
      const other = id !== activeId ? activeId : docs.find((d) => d.id !== id)!.id;
      set({ split: { left: side === 'left' ? id : other, right: side === 'left' ? other : id, ratio: 0.5 } });
      toReader(other);
      toReader(id);
      get().activate(id);
    },

    swapSplit() {
      const { split } = get();
      if (split) set({ split: { ...split, left: split.right, right: split.left, ratio: 1 - split.ratio } });
    },

    closeSplit: () => set({ split: null }),
    setSplitRatio(ratio) {
      const { split } = get();
      if (split) set({ split: { ...split, ratio } });
    },
    setFileZoom(id, zoom) {
      const { zooms, docs } = get();
      if (!docs.some((d) => d.id === id)) return;
      const next = { ...zoomOf({ zooms }, id), ...zoom };
      set({ zooms: { ...zooms, [id]: { zoom: clampZoom(next.zoom), fit: next.fit } } });
    },

    setView(view, readIndex) {
      if (view === 'pages') get().closeSplit();
      const doc = active();
      if (!doc || (doc.view === view && readIndex === undefined)) return;
      get().selectMark(null);
      const i = Math.min(readIndex ?? doc.readIndex, Math.max(0, doc.pages.length - 1));
      const page = doc.pages[i];
      // Remember where the zoom transition starts/ends (the page's card in the grid).
      if (page) noteTransition(view, page.id);
      updateDoc(doc.id, (d) => ({ ...d, view, readIndex: i }));
      // Back in the grid: the page that was being read glows (it isn't selected). The view
      // transition scrolls it into the middle.
      if (view === 'pages' && doc.view === 'read' && page) set({ glowId: page.id });
    },

    setReadIndex(i, docId) {
      const doc = docId ? get().docs.find((d) => d.id === docId) : active();
      if (doc && doc.readIndex !== i) updateDoc(doc.id, (d) => ({ ...d, readIndex: i }));
    },

    setDocFile: (id, path, name) => updateDoc(id, (d) => ({ ...d, path, name, overwriteOk: true })),
    confirmOverwrite: (id) => updateDoc(id, (d) => ({ ...d, overwriteOk: true })),

    rotate: (ids, delta) => commit(rotatePages(active()?.pages ?? [], ids, delta)),
    remove: (ids) => commit(deletePages(active()?.pages ?? [], ids)),
    move: (ids, beforeId) => commit(movePages(active()?.pages ?? [], ids, beforeId)),
    duplicate(ids) {
      // Each copy goes right after its original.
      commit((active()?.pages ?? []).flatMap((p) => (ids.has(p.id) ? [p, { ...p, id: newId() }] : [p])));
    },
    insert(pages, at) {
      if (!active()) return;
      commit(insertPages(active()?.pages ?? [], pages, at));
      // Highlight what just arrived so it's easy to spot.
      set({ selected: new Set(pages.map((p) => p.id)), anchor: pages[0]?.id ?? null, revealId: pages[0]?.id ?? null });
    },
    insertInto(docId, pages, at) {
      if (docId === active()?.id) return get().insert(pages, at ?? active()?.pages.length ?? 0);
      const doc = get().docs.find((d) => d.id === docId);
      if (doc) commit(insertPages(doc.pages, pages, at ?? doc.pages.length), docId);
    },

    setAnnotations(pageId, update, merge) {
      commit(
        (active()?.pages ?? []).map((p) => (p.id === pageId ? { ...p, annotations: update(p.annotations ?? []) } : p)),
        undefined,
        merge,
      );
    },

    selectMark(sel) {
      const prev = get().markSel;
      set({ markSel: sel });
      if (!prev || prev.pending || prev.id === sel?.id) return;
      const mark = active()?.pages.find((p) => p.id === prev.pageId)?.annotations?.find((a) => a.id === prev.id);
      if (mark?.kind === 'text' && !showsSomething(mark.text)) {
        get().setAnnotations(prev.pageId, (list) => list.filter((a) => a.id !== prev.id), `type:${prev.session}`);
      }
    },

    updateMark(update, merge) {
      const sel = get().markSel;
      if (!sel) return;
      const key = merge ?? `type:${sel.session}`;
      if (sel.pending) {
        const mark = update(sel.pending);
        if (showsSomething(mark.text)) {
          set({ markSel: { ...sel, pending: undefined } });
          get().setAnnotations(sel.pageId, (list) => [...list, mark], key);
        } else set({ markSel: { ...sel, pending: mark } });
        return;
      }
      get().setAnnotations(sel.pageId, (list) => list.map((a) => (a.id === sel.id ? update(a) : a)), key);
    },

    moveMark(toPageId, points, merge, toDocId) {
      const sel = get().markSel;
      const pages = active()?.pages ?? [];
      const mark = pages.find((p) => p.id === sel?.pageId)?.annotations?.find((a) => a.id === sel?.id);
      if (!sel || !mark) return;
      if (toDocId && toDocId !== get().activeId) {
        const target = get().docs.find((d) => d.id === toDocId);
        if (!target) return;
        // Each file has its own undo history, so this is one step in each.
        commit(pages.map((p) => (p.id === sel.pageId ? { ...p, annotations: (p.annotations ?? []).filter((a) => a.id !== sel.id) } : p)), undefined, merge);
        commit(target.pages.map((p) => (p.id === toPageId ? { ...p, annotations: [...(p.annotations ?? []), { ...mark, points }] } : p)), toDocId, merge);
        get().activate(toDocId);
        set({ markSel: { ...sel, pageId: toPageId } });
        return;
      }
      commit(
        pages.map((p) => {
          if (p.id === sel.pageId) return { ...p, annotations: (p.annotations ?? []).filter((a) => a.id !== sel.id) };
          if (p.id === toPageId) return { ...p, annotations: [...(p.annotations ?? []), { ...mark, points }] };
          return p;
        }),
        undefined,
        merge,
      );
      set({ markSel: { ...sel, pageId: toPageId } });
    },

    setShapeStyle(patch) {
      const shapeStyle = { ...get().shapeStyle, ...patch };
      set({ shapeStyle });
      try {
        localStorage.setItem(SHAPE_STYLE_KEY, JSON.stringify(shapeStyle));
      } catch {
        /* storage unavailable */
      }
    },

    setRulers(rulers) {
      set({ rulers });
      try {
        localStorage.setItem(RULERS_KEY, rulers ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
    },

    setGuides(pageId, update) {
      const id = active()?.id;
      if (!id) return;
      updateDoc(id, (d) => ({ ...d, guides: { ...d.guides, [pageId]: update(d.guides?.[pageId] ?? { x: [], y: [] }) } }));
    },

    setImageMargin(imageMargin) {
      set({ imageMargin });
      if (prefs.get('imageMargin') !== imageMargin) prefs.set('imageMargin', imageMargin);
    },

    deleteMark() {
      const sel = get().markSel;
      if (!sel) return;
      set({ markSel: null });
      if (!sel.pending) get().setAnnotations(sel.pageId, (list) => list.filter((a) => a.id !== sel.id));
    },

    setTextStyle(patch) {
      const textStyle = { ...get().textStyle, ...patch };
      set({ textStyle });
      try {
        localStorage.setItem(TEXT_STYLE_KEY, JSON.stringify(textStyle));
      } catch {
        /* storage unavailable */
      }
    },

    replacePages(replacements, derived) {
      if (!active()) return;
      const sources = new Map(get().sources);
      const colors = { ...get().colors };
      for (const { source, from } of derived) {
        sources.set(source.id, source);
        colors[source.id] = colors[from] ?? FILE_COLORS[0]!;
      }
      set({ sources, colors });
      commit((active()?.pages ?? []).map((p) => replacements.get(p.id) ?? p));
    },

    undo() {
      const doc = active();
      const prev = doc?.past.at(-1);
      if (!doc || !prev) return;
      set({ markSel: null });
      updateDoc(doc.id, (d) => ({ ...d, pages: prev, past: d.past.slice(0, -1), future: [d.pages, ...d.future], dirty: true, mergeKey: undefined }));
      pruneSelection();
    },

    redo() {
      const doc = active();
      const next = doc?.future[0];
      if (!doc || !next) return;
      set({ markSel: null });
      updateDoc(doc.id, (d) => ({ ...d, pages: next, future: d.future.slice(1), past: [...d.past, d.pages], dirty: true, mergeKey: undefined }));
      pruneSelection();
    },

    markSaved: (docId) => updateDoc(docId, (d) => ({ ...d, dirty: false })),

    select(id, mode) {
      const { selected, anchor } = get();
      const pages = active()?.pages ?? [];
      if (mode === 'single') {
        set({ selected: new Set([id]), anchor: id });
      } else if (mode === 'toggle') {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        set({ selected: next, anchor: id });
      } else {
        const a = pages.findIndex((p) => p.id === (anchor ?? id));
        const b = pages.findIndex((p) => p.id === id);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        set({ selected: new Set(pages.slice(Math.max(lo, 0), hi + 1).map((p) => p.id)) });
      }
    },
    selectAll() {
      const doc = active();
      if (doc) set({ selected: new Set(doc.pages.map((p) => p.id)) });
    },
    clearSelection: () => set({ selected: new Set(), anchor: null }),
    setRevealId: (revealId) => set({ revealId }),
    setGlowId: (glowId) => set({ glowId }),
    setPreviewId: (previewId) => get().previewId !== previewId && set({ previewId }),
    setDrag: (drag) => set({ drag }),
    setFileDrag(fileDragging, fileDropAt) {
      const s = get();
      if (s.fileDragging !== fileDragging || s.fileDropAt !== fileDropAt) set({ fileDragging, fileDropAt });
    },

    setTool(tool) {
      const sel = get().markSel;
      // The pointer keeps what's selected; anything else starts afresh.
      if (sel) get().selectMark(tool === 'pointer' && !sel.pending ? { ...sel, editing: false } : null);
      set({ tool });
    },
    setInkColor(color) {
      if (get().tool === 'highlighter') set({ highlightColor: color });
      else set({ penColor: color });
    },
    setStrokeWidth(tool, width) {
      const strokeWidths = { ...get().strokeWidths, [tool]: width };
      set({ strokeWidths });
      try {
        localStorage.setItem(STROKES_KEY, JSON.stringify(strokeWidths));
      } catch {
        /* storage unavailable */
      }
    },
    setZoom: (zoom) => set({ zoom: clampZoom(zoom), fit: null }),
    setFit: (fit) => set({ fit }),

    setDocNumbers(docId, opts) {
      updateDoc(docId, (d) => ({ ...d, numbers: opts ?? undefined, dirty: true }));
      if (opts) set({ pageNumbers: opts });
    },
    setDocWatermark(docId, opts) {
      updateDoc(docId, (d) => ({ ...d, watermark: opts ?? undefined, dirty: true }));
      if (!opts) return;
      set({ watermark: opts });
      try {
        localStorage.setItem(WATERMARK_KEY, JSON.stringify(opts));
      } catch {
        /* storage unavailable */
      }
    },
    setImageFit(imageFit) {
      set({ imageFit });
      if (prefs.get('imageFit') !== imageFit) prefs.set('imageFit', imageFit);
    },
    setThumbSize: (px) => set({ thumbSize: Math.round(Math.min(THUMB_MAX, Math.max(THUMB_MIN, px))) }),
    stepThumbSize(direction) {
      const cur = get().thumbSize;
      // Snap to the step grid so +/- feel consistent after slider use.
      const next =
        direction > 0 ? Math.floor(cur / THUMB_STEP + 1) * THUMB_STEP : Math.ceil(cur / THUMB_STEP - 1) * THUMB_STEP;
      get().setThumbSize(next);
    },
    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    setSidebarWidth(px) {
      const w = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(px)));
      set({ sidebarWidth: w });
      try {
        localStorage.setItem(SIDEBAR_KEY, String(w));
      } catch {
        /* storage unavailable */
      }
    },
    setSidebarTab: (sidebarTab) => set({ sidebarTab }),
    setBookmarks: (bookmarks) => set({ bookmarks }),
    setPreviewOpen(previewOpen) {
      set({ previewOpen });
      try {
        localStorage.setItem(PREVIEW_KEY, previewOpen ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
    },
    setPreviewWidth(px) {
      const w = Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, Math.round(px)));
      set({ previewWidth: w });
      try {
        localStorage.setItem(PREVIEW_WIDTH_KEY, String(w));
      } catch {
        /* storage unavailable */
      }
    },
    setPrintPinned(printPinned) {
      set({ printPinned });
      try {
        localStorage.setItem(PRINT_PIN_KEY, printPinned ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
    },
    setRailOpen(railOpen) {
      set({ railOpen });
      try {
        localStorage.setItem(RAIL_KEY, railOpen ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
    },
    setRailWidth(px) {
      const w = Math.min(RAIL_MAX, Math.max(RAIL_MIN, Math.round(px)));
      set({ railWidth: w });
      try {
        localStorage.setItem(RAIL_WIDTH_KEY, String(w));
      } catch {
        /* storage unavailable */
      }
    },
    setDialog: (dialog) => set({ dialog }),
    setBusy: (busy) => set({ busy }),

    toast(kind, text, action) {
      const id = newId('t');
      // The same message again replaces the one that's up, so errors (which stay) don't pile up.
      set({ toasts: [...get().toasts.filter((t) => t.kind !== kind || t.text !== text), { id, kind, text, action }] });
      // Long enough to read, and to reach its button.
      if (kind !== 'error') setTimeout(() => get().dismissToast(id), action ? 8000 : 4000);
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  };
});

const activeIn = (s: Pick<State, 'docs' | 'activeId' | 'place'>) => (s.place === 'home' ? undefined : s.docs.find((d) => d.id === s.activeId));

/** The document being worked on (re-renders when it changes). None while at Home. */
export const useActiveDoc = () => useStore(activeIn);
export const getActiveDoc = () => activeIn(useStore.getState());

type TargetState = Pick<State, 'selected' | 'previewId' | 'previewOpen' | 'docs' | 'activeId' | 'place'>;

/**
 * The one rule for page actions (toolbar, preview panel, keyboard): the selected pages,
 * or, when nothing is selected, the page shown in the preview panel.
 */
export function actionTargets(s: TargetState = useStore.getState()): Set<string> {
  const doc = activeIn(s);
  if (!doc) return new Set();
  if (s.selected.size) return s.selected;
  if (s.previewOpen && s.previewId && doc?.view === 'pages' && doc.pages.some((p) => p.id === s.previewId)) {
    return new Set([s.previewId]);
  }
  return new Set();
}

/** "3 selected pages" / "page 5" for tooltips and headings. */
export function describeTargets(s: TargetState): string {
  const t = actionTargets(s);
  if (!t.size) return '';
  if (s.selected.size) return `${t.size} selected page${t.size === 1 ? '' : 's'}`;
  const i = activeIn(s)?.pages.findIndex((p) => t.has(p.id)) ?? -1;
  return i >= 0 ? `page ${i + 1}` : '';
}

/** Re-renders when the action targets change. */
export const useActionTargets = () =>
  useStore(
    useShallow((s) => ({ selected: s.selected, previewId: s.previewId, previewOpen: s.previewOpen, docs: s.docs, activeId: s.activeId, place: s.place })),
  );
