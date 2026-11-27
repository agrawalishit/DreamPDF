import { clonePages, newId } from '@dreampdf/engine';
import { actionTargets, getActiveDoc, useStore } from '../store';
import { removePages } from './pageActions';

/**
 * Copied pages stay in DreamPDF; the system clipboard only gets a marker naming them. So whatever
 * was copied last, here or in another app, is what Ctrl+V pastes.
 */
const MARKER = 'application/x-dreampdf-pages';

export const markerOf = (data: DataTransfer) => data.getData(MARKER);

/** What Ctrl+V pastes, from what is on the clipboard. */
export function whatToPaste(c: { marker: string; held: string | undefined; text: boolean; image: boolean; reading: boolean }): 'pages' | 'gone' | 'text' | 'image' | null {
  if (c.marker) return c.marker === c.held ? 'pages' : 'gone';
  // Text wins in the reader: copying from Word or Excel puts a picture of it there too.
  if (c.reading && c.text) return 'text';
  return c.image ? 'image' : null;
}

/** Where pasted pages go: after the last chosen page, else at the end. */
export function pasteIndex(pages: { id: string }[], targets: Set<string>): number {
  const last = pages.findLastIndex((p) => targets.has(p.id));
  return last < 0 ? pages.length : last + 1;
}

const some = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** Copy pages of the active file (with their marks), or cut them. */
export function copyPages(ids: Set<string>, cut = false) {
  const doc = getActiveDoc();
  const pages = doc?.pages.filter((p) => ids.has(p.id)) ?? [];
  if (!doc || !pages.length) return;
  const id = newId('clip');
  useStore.setState({ pageClipboard: { id, pages } });
  const mark = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData?.setData(MARKER, id);
  };
  window.addEventListener('copy', mark, true);
  try {
    document.execCommand('copy');
  } finally {
    window.removeEventListener('copy', mark, true);
  }
  if (cut) removePages(ids, `Cut ${some(pages.length)}`);
  else useStore.getState().toast('info', `Copied ${some(pages.length)}`);
}

/** Put the copied pages after the selection (else the previewed page or the one being read), and select them. */
export function pastePages() {
  const s = useStore.getState();
  const doc = getActiveDoc();
  if (!s.pageClipboard || !doc) return;
  const reading = doc.view === 'read';
  const here = doc.pages[doc.readIndex];
  const chosen = actionTargets(s);
  const at = pasteIndex(doc.pages, reading && !chosen.size && here ? new Set([here.id]) : chosen);
  const pages = clonePages(s.pageClipboard.pages);
  s.insert(pages, at);
  // In Pages they can be seen arriving.
  if (reading) s.toast('success', at > 0 ? `Pasted ${some(pages.length)} after page ${at}` : `Pasted ${some(pages.length)}`);
}
