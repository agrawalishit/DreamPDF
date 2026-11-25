import { create } from 'zustand';
import { useStore, type Doc } from '../store';
import { getPageInfo, getThumbnail } from './thumbnails';

/**
 * Margin trimming for reading on a phone: "fit width" fits the text, not the paper. A few
 * pages are drawn small and scanned for ink; the reader then zooms so that band fills the
 * screen and scrolls sideways to it. Only the sides are trimmed (pages still sit in one
 * column), and nothing is trimmed when the pages differ in width or the ink nearly reaches
 * the edges (photos of notes, full-bleed pages).
 */

/** Left and right of the ink, as shares of the page's width. */
export interface Trim {
  x0: number;
  x1: number;
}

const KEY = 'dreampdf.trimMargins';
const saved = () => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
};

interface TrimState {
  /** The setting: trim margins when reading (phone). */
  on: boolean;
  byDoc: Record<string, Trim | null>;
  set(on: boolean): void;
}

export const useTrim = create<TrimState>()((set) => ({
  on: saved(),
  byDoc: {},
  set(on) {
    set({ on });
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
  },
}));

/** The trim the reader should use for a document (none when the setting is off). */
export const useDocTrim = (docId: string) => useTrim((s) => (s.on ? (s.byDoc[docId] ?? null) : null));

const WIDTH = 160;
/** Room kept beside the ink, as a share of the page's width. */
const MARGIN = 0.03;

/** Where the ink is across one page (shares of its width), or null if it can't tell. */
async function inkOf(url: string): Promise<Trim | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w < 20 || h < 20) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const { data } = g.getImageData(0, 0, w, h);
  canvas.width = canvas.height = 0;
  // Columns with a few dark pixels (text, lines), ignoring speckles and the very edge.
  const need = Math.max(2, Math.round(h * 0.01));
  let left = -1;
  let right = -1;
  for (let x = 1; x < w - 1; x++) {
    let dark = 0;
    for (let y = 1; y < h - 1 && dark < need; y++) {
      const i = (y * w + x) * 4;
      if (data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11 < 170) dark++;
    }
    if (dark >= need) {
      if (left < 0) left = x;
      right = x;
    }
  }
  if (left < 0) return null;
  return { x0: left / w, x1: (right + 1) / w };
}

const pending = new Set<string>();

/** Work out a document's trim once (in the background); the reader re-fits when it's known. */
export async function measureTrim(doc: Doc) {
  if (doc.id in useTrim.getState().byDoc || pending.has(doc.id)) return;
  pending.add(doc.id);
  const done = (t: Trim | null) => {
    pending.delete(doc.id);
    useTrim.setState((s) => ({ byDoc: { ...s.byDoc, [doc.id]: t } }));
  };
  try {
    const n = doc.pages.length;
    const picks = [...new Set([0, 1, 2, 3, Math.floor(n / 3), Math.floor(n / 2), Math.floor((2 * n) / 3), n - 1])].filter((i) => i >= 0 && i < n);
    const sources = useStore.getState().sources;
    let x0 = 1;
    let x1 = 0;
    let width = 0;
    for (const i of picks) {
      const ref = doc.pages[i]!;
      const source = sources.get(ref.sourceId);
      // A page turned sideways in DreamPDF isn't drawn that way in the thumbnail.
      if (!source || ref.rotation % 180 !== 0) return done(null);
      const info = await getPageInfo(source, ref.pageIndex);
      const [a = 0, b = 0, c = 0, d = 0] = info.view;
      const w = info.rotate % 180 ? Math.abs(d - b) : Math.abs(c - a);
      if (width && Math.abs(w - width) > width * 0.02) return done(null);
      width = w;
      const ink = await inkOf(await getThumbnail(source, ref.pageIndex, WIDTH));
      if (!ink) continue; // a blank page says nothing
      x0 = Math.min(x0, ink.x0);
      x1 = Math.max(x1, ink.x1);
    }
    if (x1 <= x0) return done(null);
    const t = { x0: Math.max(0, x0 - MARGIN), x1: Math.min(1, x1 + MARGIN) };
    // Not worth a jump in zoom for a sliver.
    done(t.x1 - t.x0 > 0.9 ? null : t);
  } catch {
    done(null);
  }
}
