/**
 * A PDF's contents list (its outline) as places in an open document. Pure, so it can be tested:
 * `outline.ts` reads the outlines with pdf.js, this decides where each entry lands now that pages
 * may have been merged, moved, cropped or deleted.
 */

/** One outline entry as the file has it: `page` is the page index in its own file. */
export interface OutlineNode {
  title: string;
  page: number | null;
  /** Where on the page it points (PDF user space y), if it says. */
  top: number | null;
  children: OutlineNode[];
}

/** Where a page of the document came from. */
export interface PagePlace {
  id: string;
  sourceId: string;
  pageIndex: number;
}

/** A contents entry in the document as it is now. */
export interface ContentsItem {
  key: string;
  title: string;
  /** Index in the document's pages. */
  index: number;
  top: number | null;
  /** The file it belongs to, to read `top` against. */
  sourceId: string;
  depth: number;
  children: ContentsItem[];
}

export interface SourceOutline {
  id: string;
  name: string;
  outline: OutlineNode[];
}

const placeKey = (sourceId: string, pageIndex: number) => `${sourceId}:${pageIndex}`;

/**
 * Where each page of the document first came from, by page id. Cropping or enhancing a page gives
 * it a new file (same page id), so its older self in the undo history says which page of the
 * original file it is.
 */
export function originsOf(pages: PagePlace[], history: PagePlace[][]): PagePlace[] {
  const first = new Map<string, PagePlace>();
  for (const list of history) for (const p of list) if (!first.has(p.id)) first.set(p.id, p);
  return pages.map((p) => first.get(p.id) ?? p);
}

/** Page index in the document for a page of a file: its first place, or -1 if it's gone. */
export function pageLookup(pages: PagePlace[], origins: PagePlace[]): (sourceId: string, pageIndex: number) => number {
  const at = new Map<string, number>();
  const add = (k: string, i: number) => {
    if (!at.has(k)) at.set(k, i);
  };
  pages.forEach((p, i) => add(placeKey(p.sourceId, p.pageIndex), i));
  origins.forEach((p, i) => add(placeKey(p.sourceId, p.pageIndex), i));
  return (sourceId, pageIndex) => at.get(placeKey(sourceId, pageIndex)) ?? -1;
}

/**
 * The document's contents: each file's outline, pointing at where its pages are now. Entries whose
 * pages were deleted are left out; a heading whose own page went keeps its place for what's under
 * it. When two or more files bring contents (a merge), each file's list goes under its name.
 */
export function mapContents(pages: PagePlace[], origins: PagePlace[], sources: SourceOutline[], maxDepth = 6): ContentsItem[] {
  const find = pageLookup(pages, origins);
  const groups: { first: number; source: SourceOutline; items: ContentsItem[] }[] = [];
  for (const source of sources) {
    let n = 0;
    const walk = (nodes: OutlineNode[], depth: number, path: string): ContentsItem[] => {
      const out: ContentsItem[] = [];
      nodes.forEach((node, i) => {
        const key = `${path}.${i}`;
        const children = depth < maxDepth ? walk(node.children, depth + 1, key) : [];
        const own = node.page === null ? -1 : find(source.id, node.page);
        if (own < 0 && !children.length) return;
        n++;
        out.push({
          key,
          title: node.title.trim() || 'Untitled',
          index: own >= 0 ? own : children[0]!.index,
          top: own >= 0 ? node.top : children[0]!.top,
          sourceId: source.id,
          depth,
          children,
        });
      });
      return out;
    };
    const items = walk(source.outline, 0, source.id);
    if (!n) continue;
    const first = origins.findIndex((p) => p.sourceId === source.id);
    groups.push({ first: first < 0 ? Math.min(...items.map((i) => i.index)) : first, source, items });
  }
  if (groups.length < 2) return groups[0]?.items ?? [];
  groups.sort((a, b) => a.first - b.first);
  const deeper = (items: ContentsItem[]): ContentsItem[] => items.map((i) => ({ ...i, depth: i.depth + 1, children: deeper(i.children) }));
  return groups.map((g) => ({
    key: g.source.id,
    title: g.source.name.replace(/\.pdf$/i, ''),
    index: g.first,
    top: null,
    sourceId: g.source.id,
    depth: 0,
    children: deeper(g.items),
  }));
}

/** Every entry, in order. */
export function flatten(items: ContentsItem[]): ContentsItem[] {
  return items.flatMap((i) => [i, ...flatten(i.children)]);
}

/** Entries on screen with some folded away. */
export function visibleItems(items: ContentsItem[], open: ReadonlySet<string>): ContentsItem[] {
  return items.flatMap((i) => [i, ...(open.has(i.key) ? visibleItems(i.children, open) : [])]);
}

/** The section being read: the entry furthest on that starts at or before the page. */
export function currentItem(items: ContentsItem[], readIndex: number): ContentsItem | null {
  let best: ContentsItem | null = null;
  for (const i of flatten(items)) if (i.index <= readIndex && (!best || i.index >= best.index)) best = i;
  return best;
}

/** The keys of an entry's parents, outermost first. */
export function parentsOf(items: ContentsItem[], key: string): string[] {
  const path: string[] = [];
  const search = (list: ContentsItem[]): boolean => {
    for (const i of list) {
      if (i.key === key) return true;
      path.push(i.key);
      if (search(i.children)) return true;
      path.pop();
    }
    return false;
  };
  return search(items) ? path : [];
}
