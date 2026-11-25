import { invoke } from '@tauri-apps/api/core';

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

/** A bookmarked file. DreamPDF keeps its own copy, so it survives restarts and a moved original. */
export interface Bookmark {
  /** Original location (the bookmark's identity). */
  path: string;
  name: string;
  /** The original is still there. */
  exists: boolean;
  /** DreamPDF's own copy is there. */
  saved: boolean;
  /** Where that copy lives. */
  stored: string;
  size: number;
}

export interface Bookmarks {
  list(): Promise<Bookmark[]>;
  add(path: string): Promise<Bookmark[]>;
  /** Removes the bookmark and DreamPDF's copy (never the original). */
  remove(path: string): Promise<Bookmark[]>;
  /** The file to open: the original if it still exists, else the saved copy. */
  open(path: string): Promise<OpenedFile>;
  showFolder(): Promise<void>;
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
  /** Files the app was opened with (or handed by a second launch) and not loaded yet. */
  launchFiles(): Promise<PickedFile[]>;
  /** Read files dropped from Explorer (desktop) by path. */
  readOpened(files: OpenedFile[]): Promise<PickedFile[]>;
  /** Only where files have stable paths (desktop). */
  bookmarks?: Bookmarks;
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

  async launchFiles() {
    return readOpened(await invoke<OpenedFile[]>('take_pending_files'));
  },

  readOpened,

  // Android's share sheet (WhatsApp, Gmail, Drive, Nearby Share…): the bytes go to DreamPDF's
  // cache, and the receiving app is lent just that file.
  share: window.DreamPdfAndroid?.shareFile
    ? async (file, title) => {
        const path = await invoke<string>('share_prepare', await payload(file.bytes), { headers: { 'x-name': encodeURIComponent(file.name) } });
        if (!window.DreamPdfAndroid!.shareFile!(path, 'application/pdf', title)) throw new Error("Couldn't open the share menu.");
      }
    : undefined,

  bookmarks: {
    list: () => invoke<Bookmark[]>('bookmarks_list'),
    add: (path) => invoke<Bookmark[]>('bookmark_add', { path }),
    remove: (path) => invoke<Bookmark[]>('bookmark_remove', { path }),
    open: (path) => invoke<OpenedFile>('bookmark_open', { path }),
    showFolder: () => invoke('bookmarks_folder'),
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
