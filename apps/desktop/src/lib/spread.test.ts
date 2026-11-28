import { describe, expect, it } from 'vitest';
import { fitZoom, pageNear, rowIndex, rowSize, rowStart, rowsOf, stepRow } from './spread';

describe('two-page rows', () => {
  it('lays out one, two, and a book with its cover alone', () => {
    expect(rowsOf(3, 'single')).toEqual([[0], [1], [2]]);
    expect(rowsOf(5, 'two')).toEqual([[0, 1], [2, 3], [4]]);
    expect(rowsOf(5, 'book')).toEqual([[0], [1, 2], [3, 4]]);
    expect(rowsOf(4, 'book')).toEqual([[0], [1, 2], [3]]);
    expect(rowsOf(0, 'book')).toEqual([]);
    expect(rowsOf(1, 'two')).toEqual([[0]]);
  });

  it('finds the left page of a pair and steps a pair at a time', () => {
    const rows = rowsOf(6, 'book');
    const of = rowIndex(rows);
    expect(of).toEqual([0, 1, 1, 2, 2, 3]);
    expect(rowStart(rows, of, 2)).toBe(1);
    expect(stepRow(rows, of, 0, 1)).toBe(1);
    expect(stepRow(rows, of, 2, 1)).toBe(3);
    expect(stepRow(rows, of, 4, -1)).toBe(1);
    // Held at the ends.
    expect(stepRow(rows, of, 5, 1)).toBe(5);
    expect(stepRow(rows, of, 0, -1)).toBe(0);
  });

  it('fits the pair, not one page', () => {
    const a4 = { width: 595, height: 842 };
    const sizes = [a4, a4, a4, { width: 842, height: 595 }];
    const rows = rowsOf(4, 'two');
    expect(rowSize(rows[1]!, sizes)).toEqual({ width: 1437, height: 842 });
    // Width: the widest pair fills the room less the gap between its pages.
    expect(fitZoom('width', rows, sizes, { width: 1212, height: 700 }, 12)).toBeCloseTo(1200 / 1437);
    // Page: the pair in view, whole, by its tallest page.
    expect(fitZoom('page', rows, sizes, { width: 2000, height: 842 }, 12, 0)).toBeCloseTo(1);
    expect(fitZoom('page', rows, sizes, { width: 1202, height: 2000 }, 12, 0)).toBeCloseTo(1190 / 1190);
    // A lone last page has no gap to leave.
    expect(fitZoom('page', rowsOf(3, 'two'), sizes, { width: 595, height: 5000 }, 12, 1)).toBeCloseTo(1);
  });

  it('picks the page under the pointer in a pair', () => {
    const rows = rowsOf(4, 'two');
    const r = (left: number, top: number) => ({ left, right: left + 100, top });
    const rects = [r(0, 0), r(112, 0), r(0, 200), r(112, 200)];
    expect(pageNear(rects, rows, 50, 50)).toBe(0);
    expect(pageNear(rects, rows, 150, 50)).toBe(1);
    expect(pageNear(rects, rows, 300, 250)).toBe(3);
    // Above everything: the first row.
    expect(pageNear(rects, rows, 150, -40)).toBe(1);
  });
});
