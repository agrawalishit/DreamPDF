import { create } from 'zustand';
import { useStore, type Doc, type Fit } from '../store';
import { getThumbnail } from './thumbnails';
import { readerPlaces } from './viewTransition';

/**
 * Files remembered across launches (the phone's Recent list), each with where it was left:
 * the page, the exact spot on it and the zoom. Kept in localStorage; only the phone uses it.
 * Entries are keyed by the file's link, and a file that comes back under a new link (WhatsApp
 * hands out a fresh one now and then) is still recognised by its name and size.
 */
export interface RecentFile {
  /** The link the file was last opened through. */
  link: string;
  /**
   * A link to the same file that DreamPDF holds lasting access to, if any. Opening it again
   * from My Files or WhatsApp brings a short-lived link; this one still works after a restart.
   */
  kept?: string;
  name: string;
  size?: number;
  pages: number;
  /** The page being read (index). */
  page: number;
  /** The spot: page at the top edge and how far into it (fractions, so zoom-proof). */
  place?: { top: number; fy: number; fx: number };
  zoom: number;
  fit: Fit;
  /** First page, small, as a data URL. */
  thumb?: string;
  /** Last opened (ms). */
  at: number;
}

const KEY = 'dreampdf.recent';
const MAX = 40;

function load(): RecentFile[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.link === 'string') : [];
  } catch {
    return [];
  }
}

function save(list: RecentFile[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Full or blocked: the list still works for this session.
  }
}

interface RecentState {
  files: RecentFile[];
  remove(link: string): void;
}

export const useRecent = create<RecentState>()((set, get) => ({
  files: load(),
  remove(link) {
    const gone = get().files.find((f) => f.link === link);
    const files = get().files.filter((f) => f !== gone);
    set({ files });
    save(files);
    // Give back the lasting access (Android caps how many an app keeps), unless it's open.
    for (const l of new Set([link, gone?.kept])) {
      if (l && !useStore.getState().docs.some((d) => d.path === l)) window.DreamPdfAndroid?.release?.(l);
    }
  },
}));

function put(files: RecentFile[]) {
  useRecent.setState({ files });
  save(files);
}

const sizeOf = (doc: Doc) => (doc.sourceId ? useStore.getState().sources.get(doc.sourceId)?.bytes.length : undefined);

/** The entry for an open file: by its link, else by name and size. */
export function entryFor(doc: Doc): RecentFile | undefined {
  const files = useRecent.getState().files;
  const size = sizeOf(doc);
  return files.find((f) => f.link === doc.path || f.kept === doc.path) ?? files.find((f) => f.name === doc.name && size !== undefined && f.size === size);
}

/** Whether DreamPDF can still open a link after a restart. */
export const isKept = (link: string): boolean => !!window.DreamPdfAndroid?.isKept?.(link);

/** A small picture of the first page for the list (best effort). */
async function thumbFor(doc: Doc): Promise<string | undefined> {
  const first = doc.pages[0];
  const source = first && useStore.getState().sources.get(first.sourceId);
  if (!source) return undefined;
  try {
    const url = await getThumbnail(source, first.pageIndex, 96);
    const blob = await (await fetch(url)).blob();
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

/** Where the active file is now, from the store and the reader. */
function currentSpot(doc: Doc, zoom: number, fit: Fit): Pick<RecentFile, 'page' | 'place' | 'zoom' | 'fit' | 'pages'> {
  const p = readerPlaces.get(doc.id);
  const page = doc.readIndex;
  return {
    page,
    place: p && p.readIndex === page ? { top: p.top, fy: p.fy, fx: p.fx } : undefined,
    zoom,
    fit,
    pages: doc.pages.length,
  };
}

/** Record where a file was left (no reordering: the list is ordered by when files were opened). */
function remember(doc: Doc | undefined, zoom: number, fit: Fit) {
  if (!doc?.path) return;
  const files = useRecent.getState().files;
  const i = files.findIndex((f) => f.link === doc.path);
  if (i < 0) return;
  const next = { ...files[i]!, ...currentSpot(doc, zoom, fit) };
  if (JSON.stringify(next) === JSON.stringify(files[i])) return;
  put(files.map((f, j) => (j === i ? next : f)));
}

/** Save the active file's spot now (the app is going to the background, or home). */
export function rememberNow() {
  const s = useStore.getState();
  remember(s.docs.find((d) => d.id === s.activeId), s.zoom, s.fit);
}

/**
 * Keep the Recent list in step with the open files, and put each file back where it was left.
 * Runs in a store subscription, so a newly opened file has its page and zoom before the
 * reader first renders it. Returns the cleanup.
 */
export function trackRecentFiles(): () => void {
  /** Files put back already (each once, when first shown). */
  const restored = new Set<string>();
  /** Files already in the list for this session, by doc id → link. */
  const listed = new Map<string, string>();

  const record = (doc: Doc) => {
    if (!doc.path || listed.get(doc.id) === doc.path) return;
    listed.set(doc.id, doc.path);
    // DreamPDF's own share copy (shared back to DreamPDF): temporary, and it would take over
    // the real file's entry, which has the same name and size.
    if (/^content:\/\/[^/]*\.fileprovider\//.test(doc.path)) return;
    const old = entryFor(doc);
    // Hold on to the file for good where Android allows it (a picked file, a saved copy);
    // else keep the lasting link an earlier visit had.
    const kept = window.DreamPdfAndroid?.keep?.(doc.path)
      ? doc.path
      : (old?.kept ?? (old && isKept(old.link) ? old.link : undefined));
    const entry: RecentFile = {
      ...(old ?? { page: 0, zoom: 1, fit: 'width' as Fit }),
      link: doc.path,
      kept,
      name: doc.name,
      size: sizeOf(doc),
      pages: doc.pages.length,
      at: Date.now(),
    };
    if (old && old.pages !== doc.pages.length) {
      // A different file under the same name: start from the top.
      entry.page = 0;
      entry.place = undefined;
    }
    put([entry, ...useRecent.getState().files.filter((f) => f !== old && f.link !== doc.path)].slice(0, MAX));
    thumbFor(doc).then((thumb) => {
      if (!thumb) return;
      put(useRecent.getState().files.map((f) => (f.link === doc.path ? { ...f, thumb } : f)));
    });
  };

  /** Put a file back on its page and zoom. Called before the reader shows it. */
  const restore = (doc: Doc) => {
    const entry = doc.path ? useRecent.getState().files.find((f) => f.link === doc.path) : undefined;
    const fresh = !restored.has(doc.id);
    restored.add(doc.id);
    if (!entry) return useStore.setState({ fit: 'width' });
    if (fresh) {
      const page = Math.min(entry.page, Math.max(0, doc.pages.length - 1));
      if (entry.place && page === entry.page) readerPlaces.set(doc.id, { ...entry.place, readIndex: page });
      if (page !== doc.readIndex) useStore.getState().setReadIndex(page, doc.id);
    }
    useStore.setState(entry.fit ? { fit: entry.fit } : { fit: null, zoom: entry.zoom });
  };

  const unsub = useStore.subscribe((s, prev) => {
    for (const d of s.docs) if (d.path && listed.get(d.id) !== d.path) record(d);
    if (s.activeId !== prev.activeId) {
      // Leaving a file: note its spot with the zoom it had.
      remember(prev.docs.find((d) => d.id === prev.activeId), prev.zoom, prev.fit);
      const doc = s.docs.find((d) => d.id === s.activeId);
      if (doc) restore(doc);
    }
  });

  // The reader doesn't report every scroll to the store; note the spot now and then, and
  // whenever the app goes to the background (Android may end it there).
  const timer = window.setInterval(rememberNow, 1500);
  const onHide = () => document.visibilityState === 'hidden' && rememberNow();
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', rememberNow);
  return () => {
    unsub();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', rememberNow);
  };
}
