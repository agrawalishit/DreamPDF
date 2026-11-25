import { describe, expect, it } from 'vitest';
import { RECENT_MAX, capped, readList, sameSpot, spotOf, withEntry, type RecentFile } from './recentList';

const file = (link: string, more: Partial<RecentFile> = {}): RecentFile => ({ link, name: link, pages: 10, page: 0, zoom: 1, fit: 'page', at: 0, ...more });

describe('recent files', () => {
  it('keeps the newest forty, and every pinned one', () => {
    let list: RecentFile[] = [file('pin', { pinned: true })];
    for (let i = 0; i < 60; i++) list = withEntry(list, file(`f${i}`), () => false);
    expect(list).toHaveLength(RECENT_MAX + 1);
    expect(list[0]!.link).toBe('f59');
    expect(list.at(-1)!.link).toBe('pin');
    expect(capped(list.map((f) => ({ ...f, pinned: false })))).toHaveLength(RECENT_MAX);
  });

  it('puts an entry in place of those it replaces', () => {
    const old = file('a');
    const list = withEntry([file('b'), old, file('c')], file('a2'), (f) => f === old);
    expect(list.map((f) => f.link)).toEqual(['a2', 'b', 'c']);
    expect(withEntry(list, file('c', { page: 3 }), () => false).map((f) => [f.link, f.page])).toEqual([['c', 3], ['a2', 0], ['b', 0]]);
  });

  it('opens a file where it was left', () => {
    const place = { top: 4, fy: 0.5, fx: 0 };
    const f = file('a', { page: 5, place, zoom: 1.75, fit: null });
    expect(spotOf(f, 10, false)).toEqual({ page: 5, place, zoom: 1.75, fit: null });
    // Shorter than it was: as near as it goes, or from the top where it may be another file.
    expect(spotOf(f, 3, false)).toEqual({ page: 2, zoom: 1.75, fit: null });
    expect(spotOf(f, 12, true)).toEqual({ page: 0, zoom: 1.75, fit: null });
  });

  it('notices when the spot changed', () => {
    const a = file('a', { place: { top: 1, fy: 0.2, fx: 0 } });
    expect(sameSpot(a, { ...a, place: { top: 1, fy: 0.2, fx: 0 } })).toBe(true);
    expect(sameSpot(a, { ...a, place: { top: 1, fy: 0.3, fx: 0 } })).toBe(false);
    expect(sameSpot(a, { ...a, zoom: 1.1 })).toBe(false);
    expect(sameSpot(a, { ...a, place: undefined })).toBe(false);
  });

  it('reads a damaged list as far as it can', () => {
    expect(readList('{oops')).toEqual([]);
    expect(readList('"text"')).toEqual([]);
    expect(readList(null)).toEqual([]);
    expect(readList('[{"link":"a"},null,{"name":"b"}]').map((f) => f.link)).toEqual(['a']);
  });
});
