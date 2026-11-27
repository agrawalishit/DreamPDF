import { describe, expect, it } from 'vitest';
import { currentItem, flatten, mapContents, originsOf, parentsOf, visibleItems, type OutlineNode, type PagePlace } from './outlineMap';

const node = (title: string, page: number | null, children: OutlineNode[] = [], top: number | null = null): OutlineNode => ({ title, page, top, children });
const pagesOf = (sourceId: string, n: number, prefix = sourceId): PagePlace[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, sourceId, pageIndex: i }));

const book: OutlineNode[] = [
  node('Intro', 0),
  node('Part 1', 1, [node('Chapter 1', 1, [], 700), node('Chapter 2', 3)]),
  node('Index', 5),
];

describe('mapContents', () => {
  it('points each entry at its page in a single file', () => {
    const pages = pagesOf('a', 6);
    const items = mapContents(pages, pages, [{ id: 'a', name: 'Book.pdf', outline: book }]);
    expect(flatten(items).map((i) => [i.title, i.index, i.depth])).toEqual([
      ['Intro', 0, 0],
      ['Part 1', 1, 0],
      ['Chapter 1', 1, 1],
      ['Chapter 2', 3, 1],
      ['Index', 5, 0],
    ]);
    expect(flatten(items)[2]!.top).toBe(700);
  });

  it('follows pages that were moved', () => {
    const pages = pagesOf('a', 6);
    const moved = [pages[5]!, ...pages.slice(0, 5)];
    const items = mapContents(moved, moved, [{ id: 'a', name: 'Book.pdf', outline: book }]);
    expect(flatten(items).map((i) => i.index)).toEqual([1, 2, 2, 4, 0]);
  });

  it('leaves out entries whose pages were deleted, keeping headings that still have something under them', () => {
    const pages = pagesOf('a', 6).filter((p) => p.pageIndex !== 1 && p.pageIndex !== 5);
    const items = mapContents(pages, pages, [{ id: 'a', name: 'Book.pdf', outline: book }]);
    expect(flatten(items).map((i) => [i.title, i.index])).toEqual([
      ['Intro', 0],
      ['Part 1', 2],
      ['Chapter 2', 2],
    ]);
  });

  it('skips entries that point nowhere and have nothing under them', () => {
    const pages = pagesOf('a', 2);
    const items = mapContents(pages, pages, [{ id: 'a', name: 'x', outline: [node('Web page', null), node('  ', 1)] }]);
    expect(flatten(items).map((i) => i.title)).toEqual(['Untitled']);
  });

  it('puts each file of a merge under its name, in the order of the pages', () => {
    const a = pagesOf('a', 6);
    const b = pagesOf('b', 3);
    const pages = [...b, ...a];
    const items = mapContents(pages, pages, [
      { id: 'a', name: 'Book.pdf', outline: book },
      { id: 'b', name: 'Notes.pdf', outline: [node('Summary', 2)] },
    ]);
    expect(items.map((i) => [i.title, i.index])).toEqual([
      ['Notes', 0],
      ['Book', 3],
    ]);
    expect(flatten(items).find((i) => i.title === 'Summary')!.index).toBe(2);
    expect(flatten(items).find((i) => i.title === 'Chapter 2')).toMatchObject({ index: 6, depth: 2 });
  });

  it("doesn't group when only one file has contents", () => {
    const a = pagesOf('a', 6);
    const blank: PagePlace = { id: 'blank', sourceId: 'z', pageIndex: 0 };
    const pages = [blank, ...a];
    const items = mapContents(pages, pages, [
      { id: 'z', name: 'Blank', outline: [] },
      { id: 'a', name: 'Book.pdf', outline: book },
    ]);
    expect(items[0]!.title).toBe('Intro');
    expect(items[0]!.index).toBe(1);
  });

  it('finds a cropped page through its older self', () => {
    const before = pagesOf('a', 6);
    const now = before.map((p) => (p.pageIndex === 3 ? { id: p.id, sourceId: 'crop', pageIndex: 0 } : p));
    const origins = originsOf(now, [before]);
    const items = mapContents(now, origins, [{ id: 'a', name: 'Book.pdf', outline: book }]);
    expect(flatten(items).find((i) => i.title === 'Chapter 2')!.index).toBe(3);
  });
});

describe('reading the contents', () => {
  const pages = pagesOf('a', 6);
  const items = mapContents(pages, pages, [{ id: 'a', name: 'Book.pdf', outline: book }]);

  it('knows the section being read', () => {
    expect(currentItem(items, 0)!.title).toBe('Intro');
    expect(currentItem(items, 1)!.title).toBe('Chapter 1');
    expect(currentItem(items, 4)!.title).toBe('Chapter 2');
    expect(currentItem(items, 5)!.title).toBe('Index');
  });

  it('shows only unfolded entries', () => {
    expect(visibleItems(items, new Set()).map((i) => i.title)).toEqual(['Intro', 'Part 1', 'Index']);
    const part = items[1]!.key;
    expect(visibleItems(items, new Set([part])).length).toBe(5);
  });

  it('finds the headings above an entry', () => {
    const ch2 = flatten(items).find((i) => i.title === 'Chapter 2')!;
    expect(parentsOf(items, ch2.key)).toEqual([items[1]!.key]);
    expect(parentsOf(items, items[0]!.key)).toEqual([]);
  });
});
