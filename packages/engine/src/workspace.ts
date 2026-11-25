import type { PageRef, Rotation, Source } from './types';
import { parseRanges } from './ranges';

let counter = 0;
export function newId(prefix = 'p'): string {
  counter += 1;
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${counter}_${rand}`;
}

/** One PageRef per page of the source, in order. */
export function pagesOfSource(source: Source): PageRef[] {
  return Array.from({ length: source.pageCount }, (_, pageIndex) => ({
    id: newId(),
    sourceId: source.id,
    pageIndex,
    rotation: 0 as Rotation,
    ...(source.markup?.marks[pageIndex] && { annotations: source.markup.marks[pageIndex] }),
  }));
}

// All operations below are pure: they return a new array and never touch the input.

export function normalizeRotation(deg: number): Rotation {
  return (((deg % 360) + 360) % 360) as Rotation;
}

export function rotatePages(pages: PageRef[], ids: ReadonlySet<string>, delta: 90 | -90 | 180): PageRef[] {
  return pages.map((p) => (ids.has(p.id) ? { ...p, rotation: normalizeRotation(p.rotation + delta) } : p));
}

export function deletePages(pages: PageRef[], ids: ReadonlySet<string>): PageRef[] {
  return pages.filter((p) => !ids.has(p.id));
}

/** Keep only the given pages (output order = current workspace order). */
export function extractPages(pages: PageRef[], ids: ReadonlySet<string>): PageRef[] {
  return pages.filter((p) => ids.has(p.id));
}

/**
 * Move the selected pages as a block so they sit before the page `beforeId`
 * (or at the end when `beforeId` is null). Their relative order is preserved.
 */
export function movePages(pages: PageRef[], ids: ReadonlySet<string>, beforeId: string | null): PageRef[] {
  const moving = pages.filter((p) => ids.has(p.id));
  const rest = pages.filter((p) => !ids.has(p.id));
  if (moving.length === 0) return pages;
  const at = beforeId === null ? rest.length : rest.findIndex((p) => p.id === beforeId);
  if (at === -1) return pages; // target was itself part of the selection
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}

/**
 * Copies of pages for use in another document (e.g. a merge): same source page,
 * rotation and marks, but fresh ids so the two documents stay independent.
 */
export function clonePages(pages: readonly PageRef[]): PageRef[] {
  return pages.map((p) => ({ ...p, id: newId() }));
}

/** Insert already-built refs (e.g. `pagesOfSource(other)`) at a position. */
export function insertPages(pages: PageRef[], incoming: PageRef[], at: number): PageRef[] {
  const i = Math.max(0, Math.min(at, pages.length));
  return [...pages.slice(0, i), ...incoming, ...pages.slice(i)];
}

/** "1-3,5,8-" gives one page list per range (numbers are positions in `pages`). */
export function splitByRanges(pages: PageRef[], ranges: string): PageRef[][] {
  return parseRanges(ranges, pages.length).map((group) => group.map((i) => pages[i] as PageRef));
}

/** Chunks of `n` pages: [1..n], [n+1..2n], ... */
export function splitEvery(pages: PageRef[], n: number): PageRef[][] {
  if (!Number.isInteger(n) || n < 1) throw new Error('Chunk size must be a whole number of at least 1.');
  const out: PageRef[][] = [];
  for (let i = 0; i < pages.length; i += n) out.push(pages.slice(i, i + n));
  return out;
}
