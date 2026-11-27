import type { RecentFile } from './recentList';

/**
 * How Home lays out the recent files, in words and groups. Pure, so it's tested by itself
 * (homeList.test.ts); the screen is components/HomeScreen.tsx.
 */

/** Cards under "Continue reading". */
export const CONTINUE_MAX = 4;

const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export type Day = 'today' | 'yesterday' | 'earlier';
export const DAY_TITLES: Record<Day, string> = { today: 'Today', yesterday: 'Yesterday', earlier: 'Earlier' };

export function dayOf(at: number, now = Date.now()): Day {
  const today = startOfDay(now);
  if (at >= today) return 'today';
  return at >= startOfDay(today - DAY / 2) ? 'yesterday' : 'earlier';
}

/** When a file was last opened, in friendly words: "Just now", "5 minutes ago", "Yesterday, 18:20", "Monday", "12 Nov". */
export function whenOpened(at: number, now = Date.now()): string {
  if (!at) return '';
  const ago = now - at;
  if (ago < 60_000) return 'Just now';
  const day = dayOf(at, now);
  if (day === 'today') {
    if (ago < 60 * 60_000) {
      const m = Math.floor(ago / 60_000);
      return `${m} minute${m === 1 ? '' : 's'} ago`;
    }
    if (ago < 6 * 60 * 60_000) {
      const h = Math.floor(ago / (60 * 60_000));
      return `${h} hour${h === 1 ? '' : 's'} ago`;
    }
    return `Today, ${clock(at)}`;
  }
  if (day === 'yesterday') return `Yesterday, ${clock(at)}`;
  const d = new Date(at);
  if (now - at < 6 * DAY) return d.toLocaleDateString('en-GB', { weekday: 'long' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** The folder a file is in, as people know it ("College Things"); '' if it has none to show. */
export function folderOf(link: string): string {
  if (link.startsWith('browser:')) return '';
  const parts = link.split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2]! : '';
}

/** "Page 12 of 48", or "48 pages" when it was never read past the first. '' when unknown. */
export function progressText(f: RecentFile): string {
  if (!f.pages) return '';
  if (f.pages === 1) return '1 page';
  return f.page > 0 ? `Page ${f.page + 1} of ${f.pages}` : `${f.pages} pages`;
}

/** How far through, 0 to 1 (the page at the top counts as read). */
export const progressOf = (f: RecentFile) => (f.pages > 1 && f.page > 0 ? Math.min(1, (f.page + 1) / f.pages) : 0);

/** By name or folder, ignoring case and accents; every word must match somewhere. */
export function matches(f: RecentFile, query: string): boolean {
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const where = plain(`${f.name} ${f.link.startsWith('browser:') ? '' : f.link}`);
  return plain(query).split(/\s+/).filter(Boolean).every((w) => where.includes(w));
}

export interface HomeLists {
  /** The latest files that aren't open, to pick up where they were left. */
  continueReading: RecentFile[];
  /** Pinned, by name, so they stay where they are. */
  pinned: RecentFile[];
  /** The rest, newest first, by day (not the open ones: they're under Open now). */
  recent: { day: Day; files: RecentFile[] }[];
}

/**
 * Each file once: a card in Continue reading, else in Pinned, else in Recent. Files that are open
 * are on Home already (Open now), and missing ones can't be continued.
 */
export function homeLists(files: RecentFile[], isOpen: (f: RecentFile) => boolean, isGone: (f: RecentFile) => boolean, now = Date.now()): HomeLists {
  const continueReading = files.filter((f) => f.at > 0 && f.pages > 0 && !isOpen(f) && !isGone(f)).slice(0, CONTINUE_MAX);
  const rest = files.filter((f) => !continueReading.includes(f));
  const pinned = rest.filter((f) => f.pinned).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const recent: HomeLists['recent'] = [];
  for (const f of rest.filter((f) => !f.pinned && !isOpen(f))) {
    const day = dayOf(f.at, now);
    const group = recent.at(-1);
    if (group?.day === day) group.files.push(f);
    else recent.push({ day, files: [f] });
  }
  return { continueReading, pinned, recent };
}
