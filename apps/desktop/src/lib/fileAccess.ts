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
}

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
export const ACCEPTED_EXTENSIONS = ['pdf', ...IMAGE_EXTENSIONS];
const extensionsFor = (imagesOnly?: boolean) => (imagesOnly ? IMAGE_EXTENSIONS : ACCEPTED_EXTENSIONS);

export const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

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
        await invoke<string>('write_file_unique', f.bytes, {
          headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(f.name) },
        }),
      );
    }
    return { where: dir, paths };
  },

  overwrite(path, bytes) {
    return invoke<string>('write_file', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
  },

  async launchFiles() {
    return readOpened(await invoke<OpenedFile[]>('take_pending_files'));
  },

  readOpened,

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

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
