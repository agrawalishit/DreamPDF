import { invoke } from '@tauri-apps/api/core';
import { encryptPdf } from '@dreampdf/engine';
import { create } from 'zustand';
import { build, openFiles } from '../actions';
import { useStore, type Doc } from '../store';
import { isTauri } from './fileAccess';
import { IS_PHONE } from './phone';
import { copyId, fromEarlier, needCopy, noLongerNeeded, type Kept, type RecoveryCopy } from './recoveryList';

/**
 * Recovery copies (PC). While a file has unsaved changes, a copy of it as it would be saved is
 * kept in DreamPDF's own folder about every half minute (Rust: recovery.rs). Saving it, or
 * closing it either way, drops the copy. Copies still there at the next start mean DreamPDF
 * closed before they were saved: Home offers them back (`useRecovery`). The original file is
 * never touched. In a browser (dev) the copies are kept in localStorage, small files only.
 */

const EVERY_MS = 30_000;
/** This run of DreamPDF: copies from earlier runs are the ones to offer back. */
const SESSION = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---- where copies are kept ------------------------------------------------------------

interface Keeper {
  list(): Promise<RecoveryCopy[]>;
  put(copy: Omit<RecoveryCopy, 'at'>, bytes: Uint8Array): Promise<void>;
  drop(id: string): Promise<void>;
  open(id: string): Promise<Uint8Array>;
}

const native: Keeper = {
  list: () => invoke<RecoveryCopy[]>('recovery_list'),
  put: ({ id, name, path }, bytes) =>
    invoke('recovery_put', bytes, {
      headers: { 'x-id': encodeURIComponent(id), 'x-name': encodeURIComponent(name), 'x-path': encodeURIComponent(path ?? '') },
    }),
  drop: (id) => invoke('recovery_drop', { id }),
  open: async (id) => new Uint8Array(await invoke<ArrayBuffer>('recovery_open', { id })),
};

const KEY = 'dreampdf.recovery';
type Stored = RecoveryCopy & { b64: string };
const stored = (): Stored[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};
const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const browser: Keeper = {
  list: async () => stored().map(({ b64: _, ...c }) => c),
  async put(copy, bytes) {
    const next = [...stored().filter((c) => c.id !== copy.id), { ...copy, at: Date.now(), b64: toB64(bytes) }];
    localStorage.setItem(KEY, JSON.stringify(next)); // throws when full: not kept this time
  },
  async drop(id) {
    localStorage.setItem(KEY, JSON.stringify(stored().filter((c) => c.id !== id)));
  },
  async open(id) {
    const c = stored().find((s) => s.id === id);
    if (!c) throw new Error('This copy is no longer there.');
    return Uint8Array.from(atob(c.b64), (ch) => ch.charCodeAt(0));
  },
};

const keeper: Keeper = isTauri() ? native : browser;

// ---- what Home offers back ---------------------------------------------------------------

interface RecoveryState {
  /** Copies from an earlier run, newest first. */
  copies: RecoveryCopy[];
  /** Open one again: a changed file that saves over its original. */
  restore(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  discardAll(): Promise<void>;
}

/** Copies being kept for this run's open files, by document id. */
const kept = new Map<string, Kept>();

export const useRecovery = create<RecoveryState>()((set, get) => ({
  copies: [],
  async restore(id) {
    const copy = get().copies.find((c) => c.id === id);
    if (!copy) return;
    const s = useStore.getState();
    try {
      const bytes = await keeper.open(id);
      const before = new Set(s.docs.map((d) => d.id));
      await openFiles([{ name: copy.name, bytes, path: copy.path ?? undefined }]);
      const doc = useStore.getState().docs.find((d) => !before.has(d.id));
      if (!doc) return; // a password wasn't given: the copy stays for next time
      // Changed, and its copy carries on under the same id until it's saved or closed.
      useStore.setState((st) => ({ docs: st.docs.map((d) => (d.id === doc.id ? { ...d, dirty: true } : d)) }));
      kept.set(doc.id, { id, stamp: [] });
      set({ copies: get().copies.filter((c) => c.id !== id) });
    } catch (e) {
      s.toast('error', `This copy couldn't be opened: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
  async discard(id) {
    set({ copies: get().copies.filter((c) => c.id !== id) });
    await keeper.drop(id).catch(() => undefined);
  },
  async discardAll() {
    const all = get().copies;
    set({ copies: [] });
    await Promise.all(all.map((c) => keeper.drop(c.id).catch(() => undefined)));
  },
}));

// ---- keeping copies -------------------------------------------------------------------

let writing = false;

/** Copy every changed file that changed since its last copy. One at a time, never twice at once. */
async function keepCopies(): Promise<void> {
  if (writing) return;
  writing = true;
  try {
    for (const doc of needCopy(useStore.getState().docs, kept)) {
      const now = useStore.getState().docs.find((d) => d.id === doc.id);
      if (!now?.dirty || !now.pages.length) continue;
      const id = kept.get(doc.id)?.id ?? copyId(SESSION, doc.id);
      const stamp = [now.pages, now.numbers, now.watermark, now.protection];
      try {
        const bytes = await build(now.pages, now);
        const out = now.protection ? await encryptPdf(bytes, now.protection) : bytes;
        // Saved or closed meanwhile: not wanted after all.
        if (!useStore.getState().docs.find((d) => d.id === doc.id)?.dirty) continue;
        await keeper.put({ id, name: now.name, path: now.path ?? null }, out);
        kept.set(doc.id, { id, stamp });
      } catch {
        /* tried again next time */
      }
    }
  } finally {
    writing = false;
  }
}

/** Drop the copies of files saved or closed since. */
function dropFinished(docs: Doc[]) {
  for (const docId of noLongerNeeded(docs, kept)) {
    const id = kept.get(docId)!.id;
    kept.delete(docId);
    void keeper.drop(id).catch(() => undefined);
  }
}

let started = false;

/** Start keeping copies and read what an earlier run left. Once, on the PC. */
export function startRecovery(): void {
  if (started || IS_PHONE) return;
  started = true;
  keeper
    .list()
    .then((list) => useRecovery.setState({ copies: fromEarlier(list, SESSION) }))
    .catch(() => undefined);
  useStore.subscribe((s, prev) => {
    if (s.docs !== prev.docs && kept.size) dropFinished(s.docs);
  });
  const tick = () => {
    if (!useStore.getState().docs.some((d) => d.dirty)) return;
    // When the app has a moment, so a copy never stalls typing or scrolling.
    if ('requestIdleCallback' in window) window.requestIdleCallback(() => void keepCopies(), { timeout: 5000 });
    else void keepCopies();
  };
  window.setInterval(tick, EVERY_MS);
}
