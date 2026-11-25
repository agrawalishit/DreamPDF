import type { Fit, Spot } from '../store';

/** The recent-files list itself: what an entry holds and the rules for keeping it (no storage here). */
export interface RecentFile {
  /** The file: its path on a PC, the link it was last opened through on a phone. */
  link: string;
  /**
   * Phone: a link to the same file that DreamPDF holds lasting access to, if any. Opening it
   * again from My Files or WhatsApp brings a short-lived link; this one works after a restart.
   */
  kept?: string;
  name: string;
  size?: number;
  pages: number;
  /** The page being read (index). */
  page: number;
  /** The spot: page at the top edge and how far into it (fractions, so zoom-proof). */
  place?: Spot['place'];
  zoom: number;
  fit: Fit;
  /** First page, small, as a data URL. */
  thumb?: string;
  /** Last opened (ms). */
  at: number;
  /** Kept at hand by the user: never pushed out of the list. */
  pinned?: boolean;
  /**
   * DreamPDF's own copy of the file, which opens if the original is gone. Nothing sets it yet:
   * it's how bookmarks become pinned files (see recent.rs).
   */
  stored?: string;
}

/** How many files are remembered, besides pinned ones. */
export const RECENT_MAX = 40;

/** Newest first; the oldest unpinned ones go. */
export function capped(files: RecentFile[], max = RECENT_MAX): RecentFile[] {
  let room = max;
  return files.filter((f) => f.pinned || room-- > 0);
}

/** `entry` at the top, in place of the entries it replaces. */
export const withEntry = (files: RecentFile[], entry: RecentFile, replaces: (f: RecentFile) => boolean, max = RECENT_MAX) =>
  capped([entry, ...files.filter((f) => !replaces(f) && f.link !== entry.link)], max);

export const samePlace = (a: RecentFile['place'], b: RecentFile['place']) =>
  a === b || (!!a && !!b && a.top === b.top && a.fy === b.fy && a.fx === b.fx && a.fitPage === b.fitPage);

type SpotFields = Pick<RecentFile, 'page' | 'place' | 'zoom' | 'fit' | 'pages'>;
export const sameSpot = (a: SpotFields, b: SpotFields) =>
  a.page === b.page && a.pages === b.pages && a.zoom === b.zoom && a.fit === b.fit && samePlace(a.place, b.place);

/**
 * Where to open a file again. With a different number of pages it isn't quite the same file any
 * more: the spot on the page means nothing, and `restart` (the phone, which may be matching just
 * by name and size) starts it from the top.
 */
export function spotOf(entry: RecentFile, pages: number, restart: boolean): Spot {
  const { zoom, fit, page, place } = entry;
  if (entry.pages === pages) return { zoom, fit, page, place };
  return { zoom, fit, page: restart ? 0 : Math.min(page, Math.max(0, pages - 1)) };
}

/** Whatever was saved, as a list: anything that isn't an entry is left out. */
export function readList(json: string | null): RecentFile[] {
  try {
    const list: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.link === 'string') : [];
  } catch {
    return [];
  }
}
