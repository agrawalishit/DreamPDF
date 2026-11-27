import { invoke } from '@tauri-apps/api/core';
import { browserLink, capped, readList, relinked, restored, withEntry, type RecentFile } from './recentList';

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
  /** Where it lives on disk, when known (desktop app). Enables "Save" over the original. */
  path?: string;
}

export interface OutputFile {
  name: string;
  bytes: Uint8Array;
}

/** File type offered in a save dialog (default: PDF). */
export interface FileFilter {
  name: string;
  extensions: string[];
}

/** A file on disk the native side has allowed us to read. */
export interface OpenedFile {
  path: string;
  name: string;
}

/** The PC's recent files, kept across restarts (see lib/recent.ts, which is what screens use). */
export interface Recents {
  /** Newest first, without pictures (so it's quick). */
  list(): Promise<RecentFile[]>;
  /** The pictures, by link. */
  pictures(): Promise<Record<string, string>>;
  /**
   * Add or update entries, by link. Pins are left as they are, and an entry without a `thumb`
   * keeps the one it had ('' removes it). Only files the user opened are accepted.
   * `bytes` are the (single) entry's file, for the browser, which can't read it again.
   */
  put(entries: RecentFile[], bytes?: Uint8Array): Promise<void>;
  /**
   * Forget a file (the file itself isn't touched) and DreamPDF's copy of it. False, with nothing
   * done, if that copy is all that's left of the file: `force` deletes it all the same.
   */
  remove(link: string, force?: boolean): Promise<boolean>;
  /**
   * Pin a file, keeping a copy (`stored`; none if it couldn't be made), or unpin it and delete
   * the copy. `done` is false if that is all that's left of the file, unless `force`.
   */
  pin(link: string, pinned: boolean, force?: boolean): Promise<{ done: boolean; stored?: string | null }>;
  /** Forget all but pinned files. */
  clear(): Promise<void>;
  /** Put back what was just removed or cleared. */
  restore(links: string[]): Promise<void>;
  /** A missing file was found again: its entry goes on there. */
  relink(link: string, file: PickedFile): Promise<void>;
  /** The links whose files aren't there any more, and those of which only DreamPDF's copy is. */
  missing(): Promise<{ gone: string[]; copyOnly: string[] }>;
  /** Read a file on the list again (or DreamPDF's copy); null if it's gone. */
  open(link: string): Promise<PickedFile | null>;
  /** Show a file on the list in the system's file manager. */
  reveal?(link: string): Promise<void>;
  /** Show the copies of pinned files there. */
  showCopies?(): Promise<void>;
}

/**
 * Everything platform-specific about files lives behind this interface.
 * The engine never sees paths (Android will use content URIs instead).
 */
export interface FileAccess {
  pickFiles(opts?: { imagesOnly?: boolean }): Promise<PickedFile[]>;
  /** "Save as": returns where the file went (a path on desktop), or null if cancelled. */
  saveFile(file: OutputFile, filter?: FileFilter): Promise<string | null>;
  /** Save several files into one place. Returns where (and each file's path, if known), or null if cancelled. */
  saveMany(files: OutputFile[]): Promise<{ where: string; paths: (string | undefined)[] } | null>;
  /** Replace a file the user opened/saved earlier. */
  overwrite?(path: string, bytes: Uint8Array): Promise<string>;
  /** Files the app was opened with (or handed by a second launch) and not loaded yet: read them with `readOpened`. */
  launchFiles(): Promise<OpenedFile[]>;
  /** Read files dropped from Explorer (desktop) by path. */
  readOpened(files: OpenedFile[]): Promise<PickedFile[]>;
  /** Recent files that can be opened again after a restart (PC; the phone keeps links itself). */
  recents?: Recents;
  /** Show a file in the system's file manager, selected. */
  reveal?(path: string): Promise<void>;
  /** Hand a file to another app (phone: the share sheet); `title` heads the sheet. */
  share?(file: OutputFile, title: string): Promise<void>;
}

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
export const ACCEPTED_EXTENSIONS = ['pdf', ...IMAGE_EXTENSIONS];
const extensionsFor = (imagesOnly?: boolean) => (imagesOnly ? IMAGE_EXTENSIONS : ACCEPTED_EXTENSIONS);

export const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

declare global {
  interface Window {
    /** Added by MainActivity on Android (see MainActivity.Bridge). */
    DreamPdfAndroid?: {
      takeLinks(): string;
      pickDocuments?(): void;
      keep?(link: string): boolean;
      keepAwake?(on: boolean): void;
      shareFile?(path: string, mime: string, title: string): boolean;
      isKept?(link: string): boolean;
      release?(link: string): void;
    };
    /** MainActivity calls this when a file arrives while DreamPDF is already running. */
    __dreampdfIntent?: () => void;
    /** MainActivity answers `pickDocuments` through this. */
    __dreampdfPicked?: (links: string[]) => void;
  }
}

/**
 * File bytes for a write command. Raw on the desktop; on Android the web view can't hand raw
 * bytes to Rust (they arrived as nothing, and saves made empty files), so they go as base64.
 */
async function payload(bytes: Uint8Array): Promise<Uint8Array | { b64: string }> {
  if (!/Android/i.test(navigator.userAgent)) return bytes;
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes as BlobPart]));
  });
  return { b64: url.slice(url.indexOf(',') + 1) };
}

const readOpened = (files: OpenedFile[]): Promise<PickedFile[]> =>
  Promise.all(
    files.map(async (f) => ({
      name: f.name,
      path: f.path,
      bytes: new Uint8Array(await invoke<ArrayBuffer>('read_file', { path: f.path })),
    })),
  );

const tauriFileAccess: FileAccess = {
  reveal: (path) => invoke('show_in_explorer', { path }),

  async pickFiles(opts) {
    // Android: the document picker, whose links DreamPDF can keep, so Recent reopens them
    // after a restart. (Pictures still come from the photo picker.)
    const bridge = window.DreamPdfAndroid;
    if (bridge?.pickDocuments && !opts?.imagesOnly) {
      const links = await new Promise<string[]>((resolve) => {
        window.__dreampdfPicked = (l) => {
          delete window.__dreampdfPicked;
          resolve(l);
        };
        bridge.pickDocuments!();
      });
      if (!links.length) return [];
      return readOpened(await invoke<OpenedFile[]>('allow_links', { links }));
    }
    return readOpened(await invoke<OpenedFile[]>('pick_files', { imagesOnly: !!opts?.imagesOnly }));
  },

  async saveFile(file, filter) {
    const path = await invoke<string | null>('save_dialog', {
      defaultName: file.name,
      filterName: filter?.name ?? 'PDF',
      extensions: filter?.extensions ?? ['pdf'],
    });
    if (!path) return null;
    return tauriFileAccess.overwrite!(path, file.bytes);
  },

  async saveMany(files) {
    const dir = await invoke<string | null>('pick_folder');
    if (!dir) return null;
    const paths: string[] = [];
    for (const f of files) {
      paths.push(
        await invoke<string>('write_file_unique', await payload(f.bytes), {
          headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(f.name) },
        }),
      );
    }
    return { where: dir, paths };
  },

  async overwrite(path, bytes) {
    return invoke<string>('write_file', await payload(bytes), { headers: { 'x-path': encodeURIComponent(path) } });
  },

  launchFiles: () => invoke<OpenedFile[]>('take_pending_files'),

  readOpened,

  // Android's share sheet (WhatsApp, Gmail, Drive, Nearby Share…): the bytes go to DreamPDF's
  // cache, and the receiving app is lent just that file.
  share: window.DreamPdfAndroid?.shareFile
    ? async (file, title) => {
        const path = await invoke<string>('share_prepare', await payload(file.bytes), { headers: { 'x-name': encodeURIComponent(file.name) } });
        if (!window.DreamPdfAndroid!.shareFile!(path, 'application/pdf', title)) throw new Error("Couldn't open the share menu.");
      }
    : undefined,

  recents: {
    list: () => invoke<RecentFile[]>('recent_list'),
    put: (entries) => invoke('recent_put', { entries }),
    pictures: () => invoke<Record<string, string>>('recent_pictures'),
    remove: (link, force = false) => invoke<boolean>('recent_remove', { link, force }),
    pin: (link, pinned, force = false) => invoke('recent_pin', { link, pinned, force }),
    clear: () => invoke('recent_clear'),
    restore: (links) => invoke('recent_restore', { links }),
    relink: (link, file) => invoke('recent_relink', { link, to: file.path }),
    missing: () => invoke('recent_missing'),
    reveal: (link) => invoke('recent_reveal', { link }),
    showCopies: () => invoke('recent_show_copies'),
    async open(link) {
      const file = await invoke<OpenedFile | null>('recent_open', { link });
      return file && (await readOpened([file]))[0]!;
    },
  },
};

// ---- recent files in a browser (the dev build) -------------------------------------
// The list is in localStorage; the files' bytes are in IndexedDB, so they can be reopened.

const RECENT_KEY = 'dreampdf.recentFiles';

async function byteStore<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('dreampdf-recent', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = work(db.transaction('files', mode).objectStore('files'));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}

const browserList = () => readList(localStorage.getItem(RECENT_KEY));
const saveBrowserList = (files: RecentFile[]) => localStorage.setItem(RECENT_KEY, JSON.stringify(files));
let browserRemoved: RecentFile[] = [];

const browserRecents: Recents = {
  list: async () => browserList().map(({ thumb: _, ...f }) => f),
  pictures: async () => Object.fromEntries(browserList().flatMap((f) => (f.thumb ? [[f.link, f.thumb]] : []))),
  async put(entries, bytes) {
    let files = browserList();
    for (const e of entries) {
      const old = files.find((f) => f.link === e.link);
      const next = { ...e, thumb: e.thumb ?? old?.thumb, pinned: old?.pinned };
      files = old && old.at === e.at ? files.map((f) => (f === old ? next : f)) : withEntry(files, next, () => false);
    }
    saveBrowserList(files);
    if (bytes && entries[0]) await byteStore('readwrite', (s) => s.put(bytes, entries[0]!.link));
  },
  async remove(link) {
    browserRemoved = browserList().filter((f) => f.link === link);
    saveBrowserList(browserList().filter((f) => f.link !== link));
    return true;
  },
  async pin(link, pinned) {
    saveBrowserList(capped(browserList().map((f) => (f.link === link ? { ...f, pinned } : f))));
    return { done: true };
  },
  async clear() {
    browserRemoved = browserList().filter((f) => !f.pinned);
    saveBrowserList(browserList().filter((f) => f.pinned));
  },
  async restore(links) {
    saveBrowserList(restored(browserList(), browserRemoved.filter((f) => links.includes(f.link))));
  },
  async relink(link, file) {
    const to = browserLink(file.name, file.bytes.length);
    saveBrowserList(relinked(browserList(), link, to, file.name));
    await byteStore('readwrite', (s) => s.put(file.bytes, to));
  },
  async missing() {
    const have = await byteStore('readonly', (s) => s.getAllKeys());
    return { gone: browserList().map((f) => f.link).filter((l) => !have.includes(l)), copyOnly: [] };
  },
  async open(link) {
    const name = browserList().find((f) => f.link === link)?.name;
    const bytes = name && (await byteStore<Uint8Array | undefined>('readonly', (s) => s.get(link)));
    return name && bytes ? { name, bytes } : null;
  },
};

const browserFileAccess: FileAccess = {
  pickFiles(opts) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = extensionsFor(opts?.imagesOnly).map((e) => `.${e}`).join(',');
      input.addEventListener('change', async () => {
        resolve(await readBrowserFiles([...(input.files ?? [])]));
      });
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  },

  async saveFile(file) {
    download(file);
    return 'Downloads';
  },

  async saveMany(files) {
    for (const f of files) {
      download(f);
      await new Promise((r) => setTimeout(r, 150)); // browsers drop rapid-fire downloads
    }
    return { where: 'Downloads', paths: files.map(() => undefined) };
  },

  async launchFiles() {
    return [];
  },

  async readOpened() {
    return [];
  },

  recents: browserRecents,
};

export async function readBrowserFiles(files: File[]): Promise<PickedFile[]> {
  return Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
}

const MIME: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

function download(file: OutputFile) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const fileAccess: FileAccess = isTauri() ? tauriFileAccess : browserFileAccess;

export const baseName = (p: string) => {
  if (p.startsWith('content://')) {
    // Android's links end in an encoded document id: "raw%3A%2Fstorage%2F...%2Fnotes.pdf" has
    // the name in it; "document%3A1000155409" doesn't (then '' and the caller picks one).
    let last = p.split('/').pop() ?? p;
    try {
      last = decodeURIComponent(last);
    } catch {
      /* keep it */
    }
    const name = last.split(/[/:]/).pop() ?? last;
    return /^\d+$/.test(name) ? '' : name;
  }
  return p.split(/[\\/]/).pop() ?? p;
};
