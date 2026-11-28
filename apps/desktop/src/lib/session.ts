import { openFiles } from '../actions';
import { useStore } from '../store';
import { fileAccess, type PickedFile } from './fileAccess';
import { IS_PHONE } from './phone';
import { prefs } from './prefs';
import { linkOf, recentReady } from './recent';
import { lastFilesOf, readLastFiles, reopenOrder, type LastFiles } from './sessionList';

/**
 * "When DreamPDF starts: Last files" (PC). The files open now are noted as they change; at the
 * next start they open again, each where it was left (the recent list keeps page and zoom), the
 * one being read last so it's in front. Not when DreamPDF was started with files: those only.
 */

const KEY = 'dreampdf.lastFiles';

function read(): LastFiles {
  try {
    return readLastFiles(localStorage.getItem(KEY));
  } catch {
    return { files: [], active: null };
  }
}

function write(v: LastFiles) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* noted next time */
  }
}

let noting = false;

/** Note the open files from now on. */
function noteOpenFiles() {
  if (noting) return;
  noting = true;
  let last = '';
  const note = () => {
    const s = useStore.getState();
    const next = lastFilesOf(s.docs, s.activeId, linkOf);
    const text = JSON.stringify(next);
    if (text !== last) write(next);
    last = text;
  };
  note();
  useStore.subscribe((s, prev) => {
    if (s.docs !== prev.docs || s.activeId !== prev.activeId) note();
  });
}

/**
 * At start, once it's known whether DreamPDF was given files (`launched`): reopen the last ones
 * if the setting says so, then keep noting. Missing files are skipped with one message.
 */
export async function startSession(launched: boolean): Promise<void> {
  if (IS_PHONE) return;
  const last = read();
  try {
    if (launched || prefs.get('startWith') !== 'last' || !last.files.length || !fileAccess.recents) return;
    await recentReady();
    const files: PickedFile[] = [];
    let gone = 0;
    for (const link of reopenOrder(last)) {
      const file = await fileAccess.recents.open(link).catch(() => null);
      if (file) files.push(file);
      else gone++;
    }
    const s = useStore.getState();
    if (files.length) {
      s.setBusy(files.length === 1 ? `Opening ${files[0]!.name}…` : `Opening ${files.length} files…`);
      try {
        await openFiles(files);
      } finally {
        useStore.getState().setBusy(null);
      }
    }
    if (gone) s.toast('info', gone === 1 ? "One of the files you had open isn't there any more, so it wasn't opened." : `${gone} of the files you had open aren't there any more, so they weren't opened.`);
  } catch (e) {
    useStore.getState().toast('error', `The files you had open couldn't be opened again: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    // Only from here on: a list read before reopening mustn't be written over meanwhile.
    noteOpenFiles();
  }
}
