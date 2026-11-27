import { describe, expect, it } from 'vitest';
import { dayOf, folderOf, homeLists, matches, progressText, whenOpened } from './homeList';
import { relinked, restored, type RecentFile } from './recentList';

const NOW = new Date(2026, 10, 25, 15, 0).getTime();
const MIN = 60_000;
const file = (link: string, more: Partial<RecentFile> = {}): RecentFile => ({ link, name: link.split('\\').pop()!, pages: 10, page: 0, zoom: 1, fit: 'page', at: NOW - MIN * 30, ...more });

describe('Home', () => {
  it('says when in friendly words', () => {
    expect(whenOpened(NOW - 20_000, NOW)).toBe('Just now');
    expect(whenOpened(NOW - MIN, NOW)).toBe('1 minute ago');
    expect(whenOpened(NOW - 3 * 60 * MIN, NOW)).toBe('3 hours ago');
    expect(whenOpened(new Date(2026, 10, 24, 18, 20).getTime(), NOW)).toMatch(/^Yesterday, /);
    expect(whenOpened(new Date(2026, 10, 23, 9).getTime(), NOW)).toBe('Monday');
    expect(whenOpened(new Date(2026, 9, 2).getTime(), NOW)).toBe('2 Oct');
    expect(whenOpened(new Date(2025, 9, 2).getTime(), NOW)).toBe('2 Oct 2025');
    expect(whenOpened(0, NOW)).toBe('');
    expect(dayOf(new Date(2026, 10, 25, 0, 1).getTime(), NOW)).toBe('today');
    expect(dayOf(new Date(2026, 10, 24, 0, 1).getTime(), NOW)).toBe('yesterday');
    expect(dayOf(new Date(2026, 10, 23, 23, 59).getTime(), NOW)).toBe('earlier');
  });

  it('names the folder and the progress', () => {
    expect(folderOf('C:\\Users\\me\\College Things\\notes.pdf')).toBe('College Things');
    expect(folderOf('browser:12:notes.pdf')).toBe('');
    expect(progressText(file('a', { page: 11, pages: 48 }))).toBe('Page 12 of 48');
    expect(progressText(file('a', { page: 0, pages: 48 }))).toBe('48 pages');
    expect(progressText(file('a', { pages: 1 }))).toBe('1 page');
    expect(progressText(file('a', { pages: 0 }))).toBe('');
  });

  it('filters by name or folder, every word', () => {
    const f = file('C:\\Sem 3\\Física notes.pdf');
    expect(matches(f, 'fisica')).toBe(true);
    expect(matches(f, 'sem notes')).toBe(true);
    expect(matches(f, 'maths')).toBe(false);
  });

  it('lists each file once: cards, then pins by name, then the rest by day', () => {
    const files = [
      file('open'),
      file('gone'),
      file('a'),
      file('b', { pinned: true }),
      file('c'),
      file('d'),
      file('e'),
      file('z', { pinned: true, at: NOW - 3 * 24 * 60 * MIN }),
      file('y', { pinned: true, at: 0, pages: 0 }),
      file('f', { at: NOW - 24 * 60 * MIN }),
    ];
    const l = homeLists(files, (f) => f.link === 'open', (f) => f.link === 'gone', NOW);
    expect(l.continueReading.map((f) => f.link)).toEqual(['a', 'b', 'c', 'd']);
    expect(l.pinned.map((f) => f.link)).toEqual(['y', 'z']);
    expect(l.recent.map((g) => [g.day, g.files.map((f) => f.link)])).toEqual([
      ['today', ['open', 'gone', 'e']],
      ['yesterday', ['f']],
    ]);
  });

  it('puts back what was removed and moves a found file', () => {
    const list = [file('c', { at: 3 }), file('a', { at: 1 })];
    expect(restored(list, [file('b', { at: 2 })]).map((f) => f.link)).toEqual(['c', 'b', 'a']);
    const moved = relinked([file('old', { pinned: true, page: 4 }), file('new', { stored: 'copy' })], 'old', 'new', 'n.pdf');
    expect(moved).toEqual([expect.objectContaining({ link: 'new', name: 'n.pdf', pinned: true, page: 4, stored: 'copy' })]);
  });
});
