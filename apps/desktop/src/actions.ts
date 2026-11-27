import {
  PasswordError,
  clonePages,
  encryptPdf,
  exportPdf,
  imageToPdf,
  pagesOfSource,
  refitImagePdf,
  type ImageFit,
  type PageRef,
} from '@dreampdf/engine';
import { invoke } from '@tauri-apps/api/core';
import { ask, confirmAction } from './lib/confirm';
import { baseName, fileAccess, isTauri, type PickedFile } from './lib/fileAccess';
import { bakeImageMarks } from './lib/markImage';
import { IS_PHONE } from './lib/phone';
import { prefs } from './lib/prefs';
import { linkOf, recentReady, rememberNow, useRecent } from './lib/recent';
import { readerPlaces } from './lib/viewTransition';
import { ocrLines } from './lib/ocr';
import { renderForPrint } from './lib/print';
import { textFontsReady } from './lib/textFonts';
import { loadLocked, loadSources, stripExtension, type Loaded } from './lib/sources';
import { askPassword } from './components/PasswordPrompt';
import { canSave, staysOpen, unsavedOf, unsavedQuestion, type Leaving, type SaveResult } from './lib/unsaved';
import { invalidateSource } from './lib/thumbnails';
import { getActiveDoc, useStore, type Doc } from './store';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function load(files: PickedFile[]): Promise<Loaded[]> {
  if (files.length === 0) return [];
  const s = useStore.getState();
  s.setBusy(files.length === 1 ? `Opening ${files[0]!.name}…` : `Opening ${files.length} files…`);
  try {
    const { loaded, errors, locked } = await loadSources(files, s.imageFit, s.imageMargin);
    errors.forEach((e) => s.toast('error', e));
    s.setBusy(null);
    for (const f of locked) {
      const l = await unlockFile(f);
      if (l) loaded.push(l);
    }
    s.registerSources(loaded.map((l) => l.source));
    for (const l of loaded) if (l.image) s.rememberImage(l.source.id, l.image.bytes, l.image.mime);
    return loaded;
  } finally {
    s.setBusy(null);
  }
}

/** Ask for a protected file's password until it works (or the user skips the file). */
async function unlockFile(file: PickedFile): Promise<Loaded | null> {
  let wrong = false;
  for (;;) {
    const pw = await askPassword(file.name, wrong);
    if (pw === null) return null;
    try {
      return await loadLocked(file, pw);
    } catch (e) {
      if (!(e instanceof PasswordError)) {
        useStore.getState().toast('error', errorText(e));
        return null;
      }
      wrong = true;
    }
  }
}

async function pick(opts?: { imagesOnly?: boolean }): Promise<PickedFile[]> {
  try {
    return await fileAccess.pickFiles(opts);
  } catch (e) {
    useStore.getState().toast('error', errorText(e));
    return [];
  }
}

/** Open files as new tabs. */
export async function openFiles(files: PickedFile[]): Promise<void> {
  // Where each file was left is known by the time it opens.
  const [loaded] = await Promise.all([load(files), recentReady()]);
  useStore.getState().openSources(
    loaded.map((l) => ({ source: l.source, path: l.image ? undefined : l.path, protection: l.protection })),
  );
}

export async function pickAndOpen(): Promise<void> {
  return openFiles(await pick());
}

/** Insert every page of the files into a document (default: the active one) at `at` (default: end). */
export async function insertFiles(files: PickedFile[], at?: number, docId?: string): Promise<number> {
  const loaded = await load(files);
  const pages = loaded.flatMap((l) => pagesOfSource(l.source));
  if (pages.length === 0) return 0;
  const s = useStore.getState();
  s.insertInto(docId ?? getActiveDoc()?.id ?? '', pages, at ?? null);
  return pages.length;
}

export async function pickAndInsert(at?: number, opts?: { imagesOnly?: boolean }): Promise<number> {
  return insertFiles(await pick(opts), at);
}

const nextName = (prefix: string) => {
  const used = new Set(useStore.getState().docs.map((d) => d.name));
  let n = 1;
  while (used.has(`${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
};

/**
 * Files from Explorer's "Merge with DreamPDF": one merged document, in file-name order
 * (a single file just opens).
 */
export async function mergeFiles(files: PickedFile[]): Promise<void> {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  if (sorted.length < 2) return openFiles(sorted);
  const loaded = await load(sorted);
  const pages = loaded.flatMap((l) => pagesOfSource(l.source));
  if (!pages.length) return;
  useStore.getState().newDoc('merge', nextName('Merged'), pages);
  useStore.getState().toast('success', `Merged ${loaded.length} files. Save it to keep the merged PDF.`);
}

/** New merge document from the current state of the given open documents, in order. */
export function startMerge(docIds: string[]): void {
  const { docs, newDoc } = useStore.getState();
  const pages = docIds.flatMap((id) => clonePages(docs.find((d) => d.id === id)?.pages ?? []));
  if (pages.length) newDoc('merge', nextName('Merged'), pages);
}

/** A new document with one page per image, in the given order. */
export async function imagesToPdf(files: PickedFile[]): Promise<boolean> {
  const loaded = await load(files);
  if (loaded.length === 0) return false;
  useStore.getState().newDoc('merge', nextName('Images'), loaded.flatMap((l) => pagesOfSource(l.source)));
  return true;
}

/** Change how images become pages, and rebuild every image page already open. */
export async function applyImageFit(fit: ImageFit, margin = useStore.getState().imageMargin): Promise<void> {
  const s = useStore.getState();
  s.setImageFit(fit);
  s.setImageMargin(margin);
  const ids = Object.keys(s.images).filter((id) => s.sources.has(id));
  if (ids.length === 0) return;
  s.setBusy(ids.length === 1 ? 'Updating image page…' : `Updating ${ids.length} image pages…`);
  try {
    // All in one update, so the page lists re-render once. Only the page layout changes;
    // the full rebuild (which decodes the image) is just a fallback.
    const rebuilt = await Promise.all(
      ids.map(async (id) => {
        const src = s.sources.get(id)!;
        const img = s.images[id]!;
        return { ...src, bytes: (await refitImagePdf(src.bytes, fit, margin).catch(() => null)) ?? (await imageToPdf(img.bytes, img.mime, fit, margin)) };
      }),
    );
    const sources = new Map(useStore.getState().sources);
    for (const src of rebuilt) {
      invalidateSource(src.id);
      sources.set(src.id, src);
    }
    useStore.setState({ sources });
  } catch (e) {
    s.toast('error', errorText(e));
  } finally {
    s.setBusy(null);
  }
}

/** A PDF of `pages`, with the active document's page numbers (renumbered for this output). */
export async function build(pages: PageRef[], doc: Doc | undefined = getActiveDoc()): Promise<Uint8Array> {
  const { sources, imageFit, imageMargin } = useStore.getState();
  // Fonts for text boxes, the watermark and text read from scans.
  await textFontsReady;
  return exportPdf(sources, await bakeImageMarks(pages), { imageFit, imageMargin, pageNumbers: doc?.numbers, watermark: doc?.watermark, hiddenText: ocrLines });
}

/** The whole document as saved: built, then locked again if it has a password. */
async function buildForSave(doc: Doc): Promise<Uint8Array> {
  const bytes = await build(doc.pages, doc);
  return doc.protection ? encryptPdf(bytes, doc.protection) : bytes;
}

/** Where it went, in words: Android hands back a link, not a place anyone would recognise. */
const shownPlace = (where: string) => (where.startsWith('content://') ? baseName(where) || 'your phone' : where);

export async function run(label: string, task: () => Promise<string | null>, success: (where: string) => string) {
  const s = useStore.getState();
  s.setBusy(label);
  try {
    const where = await task();
    if (where) {
      s.toast('success', success(shownPlace(where)));
      return where;
    }
  } catch (e) {
    s.toast('error', errorText(e));
  } finally {
    s.setBusy(null);
  }
  return null;
}

/** File name based on a document, e.g. "exp8.pdf". */
export function docFileName(doc: Doc | undefined = getActiveDoc(), suffix = ''): string {
  if (!doc) return 'document.pdf';
  const base = doc.kind === 'file' || doc.path ? stripExtension(doc.name) : doc.name;
  return `${base}${suffix}.pdf`;
}

/** Write a document to a new file; it then saves there from now on. */
async function writeCopy(doc: Doc): Promise<SaveResult> {
  if (doc.pages.length === 0) return 'cancelled';
  const suggested = docFileName(doc, doc.path ? ' (copy)' : '');
  const s = useStore.getState();
  s.setBusy('Building PDF…');
  try {
    const where = await fileAccess.saveFile({ name: suggested, bytes: await buildForSave(doc) });
    if (!where) return 'cancelled';
    s.markSaved(doc.id);
    if (isTauri()) s.setDocFile(doc.id, where, baseName(where) || suggested);
    s.toast('success', `Saved ${doc.pages.length} pages to ${shownPlace(where)}`);
    return 'saved';
  } catch (e) {
    return { error: errorText(e) };
  } finally {
    s.setBusy(null);
  }
}

const sayIfFailed = (result: SaveResult) => {
  if (typeof result === 'object') useStore.getState().toast('error', result.error);
};

/** Save the active document as a new file. */
export async function saveCopy(): Promise<void> {
  const doc = getActiveDoc();
  if (doc) sayIfFailed(await writeCopy(doc));
}

/**
 * Share a document (phone: Android's share sheet). An unchanged file goes exactly as it is;
 * one with changes goes as it looks now, changes included, without saving it.
 */
export async function shareDoc(doc: Doc | undefined = getActiveDoc()): Promise<void> {
  if (!doc || doc.pages.length === 0 || !fileAccess.share) return;
  const s = useStore.getState();
  s.setBusy('Getting the file ready…');
  try {
    const original = doc.kind === 'file' && !doc.dirty && doc.sourceId ? s.sources.get(doc.sourceId)?.bytes : undefined;
    const bytes = original ?? (await buildForSave(doc));
    await fileAccess.share({ name: docFileName(doc), bytes }, `Share "${doc.name}"`);
  } catch (e) {
    s.toast('error', errorText(e));
  } finally {
    s.setBusy(null);
  }
}

/** Save over a document's file, or as a new one if it has none. A failure is the caller's to say. */
async function writeDoc(doc: Doc): Promise<SaveResult> {
  if (doc.pages.length === 0) return 'cancelled';
  if (!doc.path || !fileAccess.overwrite) return writeCopy(doc);
  const s = useStore.getState();
  s.setBusy('Saving…');
  try {
    await fileAccess.overwrite(doc.path, await buildForSave(doc));
    s.markSaved(doc.id);
    s.toast('success', `Saved ${doc.name}`);
    return 'saved';
  } catch (e) {
    const text = errorText(e);
    // Files from WhatsApp, Gmail or Files usually come read-only: the changes go to a copy.
    if (/no access|permission|denied|read-only|EACCES/i.test(text)) {
      s.setBusy(null);
      s.toast(
        'info',
        IS_PHONE
          ? `The app that sent "${doc.name}" lets DreamPDF read it, not change it. Choose where to save a copy with your changes.`
          : `"${doc.name}" can't be changed where it is. Choose where to save a copy with your changes.`,
      );
      return writeCopy(doc);
    }
    return { error: text };
  } finally {
    s.setBusy(null);
  }
}

/** Save over the document's file (asks once per document), or "save as" if it has none. */
export async function save(): Promise<void> {
  const doc = getActiveDoc();
  if (!doc || doc.pages.length === 0) return;
  if (doc.path && fileAccess.overwrite && !doc.overwriteOk && prefs.get('askReplace')) {
    const ok = await confirmAction(
      // Android's links mean nothing to people: name the file instead.
      `Save changes over the original file?\n\n${doc.path.startsWith('content://') ? doc.name : doc.path}\n\nThe original will be replaced. Use "Save a copy" to keep it.`,
      'Replace',
    );
    if (!ok) return;
    useStore.getState().confirmOverwrite(doc.id);
  }
  sayIfFailed(await writeDoc(doc));
}

// ---- leaving files with unsaved changes -------------------------------------------------

/** One question at a time: closing or quitting again meanwhile is ignored. */
let asking = false;

/**
 * Ask once about every one of these files with unsaved changes, and save if that's the answer.
 * Answers which files may close now, and whether without their changes; null: stay.
 */
async function settle(ids: string[], leaving: Leaving): Promise<{ ids: string[]; discarded: boolean } | null> {
  if (asking) return null;
  asking = true;
  try {
    const doc = (id: string) => useStore.getState().docs.find((d) => d.id === id);
    const unsaved = unsavedOf(useStore.getState().docs.filter((d) => ids.includes(d.id)));
    const question = unsavedQuestion(unsaved, leaving);
    if (!question) return { ids, discarded: false };
    const answer = await ask(question);
    if (!answer) return null;
    if (answer === 'discard') return { ids, discarded: true };
    const open = new Set<string>();
    for (const [i, { id }] of unsaved.entries()) {
      const d = doc(id);
      if (!d) continue;
      // Shown behind the Save window, so it's clear which one needs a place.
      if (unsaved.length > 1 && !d.path) useStore.getState().activate(id);
      const result = await writeDoc(d);
      if (result === 'saved') continue;
      open.add(id);
      useStore.getState().toast(typeof result === 'object' ? 'error' : 'info', staysOpen(d, result));
      if (result === 'cancelled' && canSave(d)) {
        // Cancelling the Save window means stop, not "on to the next one".
        unsaved.slice(i + 1).forEach((u) => open.add(u.id));
        break;
      }
    }
    return { ids: ids.filter((id) => !open.has(id)), discarded: false };
  } finally {
    asking = false;
  }
}

/** Close files, asking once about unsaved changes. One that couldn't be saved stays open. */
export async function closeFiles(ids: string[]): Promise<void> {
  if (useStore.getState().busy) return;
  const go = await settle(ids, 'close');
  for (const id of go?.ids ?? []) {
    const s = useStore.getState();
    s.closeDoc(id, { discarded: go!.discarded && s.docs.some((d) => d.id === id && d.dirty) });
  }
}

/** Before quitting or updating, which lose what isn't saved: true if nothing stands in the way. */
export async function readyToLeave(leaving: 'quit' | 'update'): Promise<boolean> {
  const ids = useStore.getState().docs.map((d) => d.id);
  return (await settle(ids, leaving))?.ids.length === ids.length;
}

/** Open files DreamPDF just wrote, as new tabs (the bytes are already in memory). */
export async function openSaved(files: { name: string; bytes: Uint8Array; path?: string }[]) {
  // Android's link may not say the name (then '' from baseName): keep the one it was saved as.
  await openFiles(files.map((f) => ({ name: (f.path && baseName(f.path)) || f.name, bytes: f.bytes, path: f.path })));
}

/** Given pages as one new PDF, which then opens as a new tab. */
export async function exportPages(pages: PageRef[], name: string): Promise<boolean> {
  if (pages.length === 0) return false;
  let bytes: Uint8Array | null = null;
  const where = await run(
    'Building PDF…',
    async () => fileAccess.saveFile({ name, bytes: (bytes = await build(pages)) }),
    (w) => `Saved ${pages.length} page${pages.length === 1 ? '' : 's'} to ${w}`,
  );
  if (where && bytes) await openSaved([{ name, bytes, path: isTauri() ? where : undefined }]);
  return !!where;
}

/** Selected pages of the active document, in order, as a new PDF. */
export async function exportSelected(): Promise<void> {
  const { selected } = useStore.getState();
  const chosen = getActiveDoc()?.pages.filter((p) => selected.has(p.id)) ?? [];
  await exportPages(chosen, docFileName(undefined, ' (extract)'));
}

/** One PDF per group (split), each opened as a new tab. `names[i]` is the file name for `groups[i]`. */
export async function exportGroups(groups: PageRef[][], names: string[]): Promise<boolean> {
  const files: { name: string; bytes: Uint8Array }[] = [];
  let paths: (string | undefined)[] = [];
  const where = await run(
    `Building ${groups.length} files…`,
    async () => {
      for (const [i, g] of groups.entries()) files.push({ name: names[i]!, bytes: await build(g) });
      const res = await fileAccess.saveMany(files);
      paths = res?.paths ?? [];
      return res?.where ?? null;
    },
    (w) => `Saved ${groups.length} files to ${w}`,
  );
  if (where) await openSaved(files.map((f, i) => ({ ...f, path: paths[i] })));
  return !!where;
}

/** Print the active document (as it would be exported) through the Windows print dialog. */
export async function printActive(): Promise<void> {
  const doc = getActiveDoc();
  if (!doc || doc.pages.length === 0) return;
  const s = useStore.getState();
  s.setBusy('Preparing pages for printing…');
  try {
    // The print view stays in place until the next print (the dialog renders asynchronously).
    await renderForPrint(await build(doc.pages, doc));
    s.setBusy(null);
    if (isTauri()) await invoke('print_system');
    else window.print();
  } catch (e) {
    s.toast('error', errorText(e));
  } finally {
    s.setBusy(null);
  }
}

/** Really close DreamPDF (the window's X only hides it), after asking about unsaved changes. */
export async function quitApp(): Promise<void> {
  if (!(await readyToLeave('quit'))) return;
  await rememberNow();
  await invoke('quit_app');
}

// ---- settings the rest of the app has to be told about ------------------------------

// Closing the window hides it (the default) or quits, which is Rust's to know. Closing then
// asks `quitApp`, like the tray's Quit, so unsaved changes are never lost.
if (isTauri() && !IS_PHONE) {
  const tell = (on: boolean) => void invoke('set_keep_running', { on }).catch(() => undefined);
  if (!prefs.get('keepRunning')) tell(false);
  prefs.on('keepRunning', tell);
}

// However image settings change (a dialog, the settings window, a reset), open image pages follow.
const followImageSettings = () => {
  const { imageFit, imageMargin } = useStore.getState();
  const [fit, margin] = [prefs.get('imageFit'), prefs.get('imageMargin')];
  if (fit !== imageFit || margin !== imageMargin) void applyImageFit(fit, margin);
};
prefs.on('imageFit', followImageSettings);
prefs.on('imageMargin', followImageSettings);

// ---- closed and recent files ----------------------------------------------------------

/** Open the file closed last again (Ctrl+Shift+T), on its page and zoom. False if there is none. */
export async function reopenClosed(): Promise<boolean> {
  const s = useStore.getState();
  const file = s.closed.at(-1);
  if (!file) return false;
  const { doc } = file;
  const open = doc.path && s.docs.find((d) => d.path === doc.path);
  if (open) {
    s.dropClosed(file);
    s.activate(open.id);
    return true;
  }
  if (!file.discarded) {
    s.restoreClosed(file);
    return true;
  }
  // Its changes were thrown away: it comes back as it is on the disk, and says so.
  s.dropClosed(file);
  try {
    const loaded = await load(await fileAccess.readOpened([{ path: doc.path!, name: doc.name }]));
    const place = readerPlaces.get(doc.id);
    readerPlaces.delete(doc.id);
    s.openSources(
      loaded.map((l) => ({
        source: l.source,
        path: l.path,
        protection: l.protection,
        view: doc.view,
        spot: { ...file.zoom, page: doc.readIndex, place: place?.readIndex === doc.readIndex ? place : undefined },
      })),
    );
    if (loaded.length) s.toast('info', `"${doc.name}" is open as it was last saved, without the changes you didn't keep.`);
  } catch (e) {
    s.toast('error', errorText(e));
  }
  return true;
}

/** Whether `link` (or DreamPDF's copy of it) is open, and as what. */
export function openDocFor(link: string): Doc | undefined {
  return useStore.getState().docs.find((d) => linkOf(d) === link);
}

/**
 * Open a file from the Recent list on a PC (or show it if it's open). False if it's gone: then
 * the choice is to find it or take it off the list.
 */
export async function openRecent(link: string): Promise<boolean> {
  const s = useStore.getState();
  const open = openDocFor(link);
  if (open) {
    s.activate(open.id);
    return true;
  }
  try {
    const file = (await fileAccess.recents?.open(link)) ?? null;
    const missing = new Set(useRecent.getState().missing);
    if (file) missing.delete(link);
    else missing.add(link);
    useRecent.setState({ missing });
    if (!file) return await askAboutMissing(link);
    const before = s.docs.length;
    await openFiles([file]);
    const opened = useStore.getState().docs.length > before;
    if (opened && file.path && file.path !== link) s.toast('info', `The original was moved or deleted, so DreamPDF's copy of "${file.name}" was opened.`);
    return opened;
  } catch (e) {
    s.toast('error', errorText(e));
  }
  return false;
}

const recentName = (link: string) => useRecent.getState().files.find((f) => f.link === link)?.name ?? baseName(link);

async function askAboutMissing(link: string): Promise<boolean> {
  const choice = await ask({
    title: `"${recentName(link)}" isn't where it was`,
    body: "It may have been moved, renamed or deleted, or its drive isn't connected.",
    choices: [
      { id: 'find', label: 'Find it…' },
      { id: 'remove', label: 'Remove from list' },
    ],
  });
  if (choice === 'find') return findRecent(link);
  if (choice === 'remove') await removeRecent(link);
  return false;
}

/** Choose where a missing file is now, and open it. It keeps its pin and its page. */
export async function findRecent(link: string): Promise<boolean> {
  const [file] = await pick();
  if (!file) return false;
  try {
    await useRecent.getState().relink(link, file);
  } catch (e) {
    useStore.getState().toast('error', errorText(e));
    return false;
  }
  await openFiles([file]);
  return true;
}

/** Take a file off the list (the file isn't touched), with Undo. */
export async function removeRecent(link: string): Promise<void> {
  const s = useStore.getState();
  const r = useRecent.getState();
  const entry = r.files.find((f) => f.link === link);
  if (!entry) return;
  try {
    if (await r.remove(link)) {
      s.toast('info', `"${entry.name}" is off the list`, { label: 'Undo', run: () => r.restore([entry]) });
    } else if (await askAboutOnlyCopy(entry.name, 'Remove and delete the copy')) {
      await r.remove(link, true);
    }
  } catch (e) {
    s.toast('error', errorText(e));
  }
}

const askAboutOnlyCopy = async (name: string, label: string) =>
  (await ask({
    title: `Delete the only copy of "${name}"?`,
    body: 'The original was moved or deleted. DreamPDF\'s own copy, kept because the file was pinned, would go too. To keep it, open it and save a copy first.',
    choices: [{ id: 'delete', label, danger: true }],
  })) === 'delete';

/** Pin a file to Home (DreamPDF keeps a copy), or unpin it. */
export async function togglePin(link: string): Promise<void> {
  const s = useStore.getState();
  const r = useRecent.getState();
  const entry = r.files.find((f) => f.link === link);
  if (!entry) return;
  try {
    if (!entry.pinned) {
      const { copied } = await r.setPinned(link, true);
      s.toast('info', `"${entry.name}" is pinned to Home${copied ? '. DreamPDF keeps a copy, in case it gets moved or deleted.' : ''}`);
      return;
    }
    const { done } = await r.setPinned(link, false);
    if (done) s.toast('info', `"${entry.name}" is no longer pinned`, { label: 'Undo', run: () => void r.setPinned(link, true).catch(() => undefined) });
    else if (await askAboutOnlyCopy(entry.name, 'Unpin and delete the copy')) await r.setPinned(link, false, true);
  } catch (e) {
    s.toast('error', errorText(e));
  }
}

/** Forget all recent files but the pinned ones, with Undo. */
export function clearRecent(): void {
  const r = useRecent.getState();
  const gone = r.clear();
  if (!gone.length) return;
  const what = gone.length === 1 ? '1 recent file' : `${gone.length} recent files`;
  useStore.getState().toast('info', `Cleared ${what}. The files themselves aren't touched.`, { label: 'Undo', run: () => r.restore(gone) });
}

/** Open a file from the Recent list beside the one that is open. */
export async function openRecentBeside(link: string): Promise<void> {
  const before = useStore.getState().activeId;
  if (!(await openRecent(link))) return;
  const s = useStore.getState();
  const opened = openDocFor(link)?.id;
  if (!before || !opened || before === opened || !s.docs.some((d) => d.id === before)) return;
  if (s.split) return;
  s.activate(before);
  s.openSplit(opened);
}

/** For a tool that needs a file: choose one, open it, then go on with it. Nothing if none was opened. */
export async function pickThen(go: (doc: Doc) => void): Promise<void> {
  const before = new Set(useStore.getState().docs.map((d) => d.id));
  await openFiles(await pick());
  const doc = getActiveDoc();
  if (doc && !before.has(doc.id)) go(doc);
}
