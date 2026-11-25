import { create } from 'zustand';
import { opening, useStore, zoomOf, type Doc, type State } from '../store';
import { fileAccess, isTauri } from './fileAccess';
import { IS_PHONE } from './phone';
import { prefs } from './prefs';
import { capped, readList, sameSpot, spotOf, withEntry, type RecentFile } from './recentList';
import { getThumbnail } from './thumbnails';
import { readerPlaces } from './viewTransition';

export type { RecentFile };

/**
 * Files remembered across launches, each with where it was left: the page, the exact spot on it
 * and the zoom. One mechanism for the PC and the phone; only where the list is kept differs:
 *
 * - Phone: localStorage. Entries are keyed by the file's link, and a file that comes back under a
 *   new link (WhatsApp hands out a fresh one now and then) is still recognised by its name and size.
 * - PC: the Rust side (recent.rs), because reopening a file after a restart has to be allowed
 *   there. Entries are keyed by path.
 * - PC layout in a browser (dev): localStorage and IndexedDB, through the same `fileAccess.recents`.
 *
 * While a file is open its zoom lives in the store (`zooms`) and its place in `readerPlaces`; this
 * file only reads them to note the spot, and answers `opening.spotFor` when a file is opened.
 */

const KEY = 'dreampdf.recent';
/** The PC's list keeper. A phone keeps its own in localStorage. */
const keeper = IS_PHONE ? undefined : fileAccess.recents;

interface RecentState {
  files: RecentFile[];
  /** Files on the list that weren't there when last checked (`checkMissing`). */
  missing: Set<string>;
  remove(link: string): void;
  setPinned(link: string, pinned: boolean): void;
  /** Forget everything except pinned files. */
  clear(): void;
}

export const useRecent = create<RecentState>()((set, get) => ({
  files: IS_PHONE ? readList(read(KEY)) : [],
  missing: new Set(),
  remove(link) {
    const gone = get().files.find((f) => f.link === link);
    put(get().files.filter((f) => f !== gone));
    quietly(keeper?.remove(link));
    // Give back the lasting access (Android caps how many an app keeps), unless it's open.
    for (const l of new Set([link, gone?.kept])) {
      if (l && !useStore.getState().docs.some((d) => d.path === l)) window.DreamPdfAndroid?.release?.(l);
    }
  },
  setPinned(link, pinned) {
    put(capped(get().files.map((f) => (f.link === link ? { ...f, pinned } : f))));
    quietly(keeper?.pin(link, pinned));
  },
  clear() {
    put(get().files.filter((f) => f.pinned));
    quietly(keeper?.clear());
  },
}));

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A list that couldn't be saved still works for this session. */
const quietly = (work: Promise<unknown> | undefined) => void work?.catch(() => undefined);

/** Show a new list; on the phone, save it too. (On a PC what changed is sent to the keeper.) */
function put(files: RecentFile[]) {
  useRecent.setState({ files });
  if (!IS_PHONE) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(files));
  } catch {
    // Full or blocked.
  }
}

let loading: Promise<void> | null = null;
/**
 * The list is loaded (at once on a phone). Files wait for this before they open, so they open
 * where they were left, but never for long: a slow disk mustn't hold up opening a file.
 */
export function recentReady(): Promise<void> {
  if (!keeper) return Promise.resolve();
  loading ??= keeper.list().then(
    (files) => {
      // Files recorded while it was loading stay on top.
      const now = useRecent.getState().files.map((n) => {
        const saved = files.find((f) => sameLink(n.link, f.link));
        return { ...n, pinned: saved?.pinned, stored: saved?.stored };
      });
      useRecent.setState({ files: capped([...now, ...files.filter((f) => !now.some((n) => sameLink(n.link, f.link)))]) });
    },
    () => undefined,
  );
  return Promise.race([loading, new Promise<void>((r) => setTimeout(r, 400))]);
}

/** Look which files on the list are gone (moved, renamed, deleted, or on a drive that isn't there). */
export async function checkMissing(): Promise<void> {
  if (!keeper) return;
  await recentReady();
  const missing = await keeper.missing().catch(() => null);
  if (missing) useRecent.setState({ missing: new Set(missing) });
}

/** Windows doesn't tell "Notes.pdf" and "notes.pdf" apart. */
const sameLink = (a: string, b: string) => a === b || (!IS_PHONE && a.toLowerCase() === b.toLowerCase());

const sizeOf = (doc: Doc) => (doc.sourceId ? useStore.getState().sources.get(doc.sourceId)?.bytes.length : undefined);

/** What an open file is remembered by, if it can be. */
function linkOf(doc: Doc): string | undefined {
  if (doc.path) return doc.path;
  // In a browser files have no path: name and size stand in for it.
  const s = useStore.getState();
  if (isTauri() || IS_PHONE || doc.kind !== 'file' || !doc.sourceId || s.images[doc.sourceId]) return undefined;
  return `browser:${sizeOf(doc)}:${doc.name}`;
}

/** The entry for an open file: by its link, else (phone) by name and size. */
export function entryFor(doc: Doc, size = sizeOf(doc)): RecentFile | undefined {
  const files = useRecent.getState().files;
  const link = linkOf(doc);
  if (!link) return undefined;
  const own = files.find((f) => sameLink(f.link, link) || f.kept === link);
  return own ?? (IS_PHONE ? files.find((f) => f.name === doc.name && size !== undefined && f.size === size) : undefined);
}

/** Whether DreamPDF can still open a link after a restart (phone). */
export const isKept = (link: string): boolean => !!window.DreamPdfAndroid?.isKept?.(link);

/** A file opens where it was left, asked by the store as it makes the document. */
opening.spotFor = (doc, size) => {
  if (!IS_PHONE && !prefs.get('resume')) return undefined;
  const entry = entryFor(doc, size);
  return entry && spotOf(entry, doc.pages.length, IS_PHONE);
};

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

/** Once opening is over and the app has a moment (a phone, where the list is one tap away, at once). */
const whenIdle = (fn: () => void) => {
  if (IS_PHONE) fn();
  else if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout: 4000 });
  else setTimeout(fn, 1500);
};

/** Where an open file is now, from the store and the reader. */
function currentSpot(doc: Doc, s: Pick<State, 'zooms'>, pages = doc.pages.length): Pick<RecentFile, 'page' | 'place' | 'zoom' | 'fit' | 'pages'> {
  const p = readerPlaces.get(doc.id);
  const page = doc.readIndex;
  const { zoom, fit } = zoomOf(s, doc.id);
  return {
    page,
    place: p && p.readIndex === page ? { top: p.top, fy: p.fy, fx: p.fx, fitPage: p.fitPage } : undefined,
    zoom,
    fit,
    pages,
  };
}

/** Note where files were left (no reordering: the list is ordered by when files were opened). */
function remember(docs: Doc[], s: Pick<State, 'zooms'>): Promise<unknown> | undefined {
  let files = useRecent.getState().files;
  const changed: RecentFile[] = [];
  for (const doc of docs) {
    const link = linkOf(doc);
    const i = link ? files.findIndex((f) => sameLink(f.link, link)) : -1;
    if (i < 0) continue;
    // Pages added or removed count once they're saved: until then the file has what it had.
    const spot = currentSpot(doc, s, IS_PHONE || !doc.dirty ? undefined : files[i]!.pages);
    if (sameSpot(files[i]!, spot)) continue;
    const next = { ...files[i]!, ...spot };
    files = files.map((f, j) => (j === i ? next : f));
    changed.push(next);
  }
  if (!changed.length) return undefined;
  put(files);
  // The picture is only sent when it's made.
  return keeper?.put(changed.map(({ thumb: _, ...f }) => f));
}

/** Save every open file's spot now (the app is going to the background, home, or ending). */
export function rememberNow(): Promise<unknown> {
  const s = useStore.getState();
  return remember(s.docs, s)?.catch(() => undefined) ?? Promise.resolve();
}

/** Keep the Recent list in step with the open files. Returns the cleanup. */
export function trackRecentFiles(): () => void {
  /** Files already in the list for this session, by doc id → link. */
  const listed = new Map<string, string>();
  recentReady();

  const record = async (doc: Doc, link: string) => {
    listed.set(doc.id, link);
    // DreamPDF's own share copy (shared back to DreamPDF): temporary, and it would take over
    // the real file's entry, which has the same name and size.
    if (/^content:\/\/[^/]*\.fileprovider\//.test(link)) return;
    const old = entryFor(doc);
    // Hold on to the file for good where Android allows it (a picked file, a saved copy);
    // else keep the lasting link an earlier visit had.
    const kept = window.DreamPdfAndroid?.keep?.(link) ? link : (old?.kept ?? (old && isKept(old.link) ? old.link : undefined));
    const entry: RecentFile = {
      ...old,
      link,
      kept,
      name: doc.name,
      size: sizeOf(doc),
      ...currentSpot(doc, useStore.getState()),
      at: Date.now(),
    };
    // On a PC a locked file leaves no readable picture behind.
    const bare = !IS_PHONE && !!doc.protection;
    if (bare) entry.thumb = undefined;
    put(withEntry(useRecent.getState().files, entry, (f) => f === old));
    const bytes = doc.sourceId ? useStore.getState().sources.get(doc.sourceId)?.bytes : undefined;
    quietly(keeper?.put([bare ? { ...entry, thumb: '' } : entry], bytes));
    if (bare) return;
    whenIdle(async () => {
      const thumb = await thumbFor(doc);
      if (!thumb) return;
      const files = useRecent.getState().files;
      const now = files.find((f) => f.link === link);
      if (!now || now.thumb === thumb) return;
      put(files.map((f) => (f === now ? { ...f, thumb } : f)));
      quietly(keeper?.put([{ ...now, thumb }]));
    });
  };

  const unsub = useStore.subscribe((s, prev) => {
    if (s.docs !== prev.docs) {
      for (const d of s.docs) {
        const link = linkOf(d);
        if (link && listed.get(d.id) !== link) record(d, link);
      }
      const closed = prev.docs.filter((d) => listed.has(d.id) && !s.docs.some((o) => o.id === d.id));
      if (closed.length) {
        quietly(remember(closed, prev));
        closed.forEach((d) => listed.delete(d.id));
      }
    }
    // Leaving a file: note its spot.
    if (s.activeId !== prev.activeId || s.place !== prev.place) quietly(remember(s.docs, s));
  });

  // The reader doesn't report every scroll to the store; note the spot now and then, and
  // whenever the app goes to the background (Android may end it there).
  const timer = window.setInterval(() => document.visibilityState === 'visible' && rememberNow(), 1500);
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
