import type { Source } from '@dreampdf/engine';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useMemo, useState } from 'react';
import type { Doc } from '../store';
import { useStore } from '../store';
import { getDoc } from './thumbnails';
import { mapContents, originsOf, pageLookup, type ContentsItem, type OutlineNode, type PagePlace } from './outlineMap';

/** Where a link or contents entry points, in its own file. */
export interface Target {
  page: number;
  /** PDF user space y at the top of the view, if the file says. */
  top: number | null;
}

type Dest = string | unknown[] | null | undefined;

/** A pdf.js destination (named or explicit) as a page index and spot. Null if it points nowhere. */
export async function resolveDest(pdf: PDFDocumentProxy, dest: Dest): Promise<Target | null> {
  try {
    const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || !explicit.length) return null;
    const ref = explicit[0];
    const page =
      typeof ref === 'number'
        ? ref
        : ref && typeof ref === 'object'
          ? await pdf.getPageIndex(ref as { num: number; gen: number })
          : -1;
    if (page < 0 || page >= pdf.numPages) return null;
    const kind = (explicit[1] as { name?: string } | undefined)?.name;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const top = kind === 'XYZ' ? num(explicit[3]) : kind === 'FitH' || kind === 'FitBH' ? num(explicit[2]) : kind === 'FitR' ? num(explicit[5]) : null;
    return { page, top };
  } catch {
    return null;
  }
}

const outlines = new Map<string, Promise<OutlineNode[]>>();

/** A file's own outline, with every entry's page found (once per file). */
export function readOutline(source: Source): Promise<OutlineNode[]> {
  let p = outlines.get(source.id);
  if (!p) {
    p = (async () => {
      const pdf = await getDoc(source);
      const outline = await pdf.getOutline();
      if (!outline?.length) return [];
      type Item = (typeof outline)[number];
      const walk = (items: Item[]): Promise<OutlineNode[]> =>
        Promise.all(
          items.map(async (item) => {
            const target = item.dest ? await resolveDest(pdf, item.dest as Dest) : null;
            return { title: item.title ?? '', page: target?.page ?? null, top: target?.top ?? null, children: item.items?.length ? await walk(item.items) : [] };
          }),
        );
      return walk(outline);
    })().catch(() => []);
    outlines.set(source.id, p);
  }
  return p;
}

/** The file asks to open with its contents showing (Acrobat's "bookmarks panel and page"). */
export async function wantsContents(source: Source): Promise<boolean> {
  try {
    return (await (await getDoc(source)).getPageMode()) === 'UseOutlines';
  } catch {
    return false;
  }
}

const place = (p: { id: string; sourceId: string; pageIndex: number }): PagePlace => ({ id: p.id, sourceId: p.sourceId, pageIndex: p.pageIndex });

/** Where each page of a document came from (see `originsOf`). */
export function docOrigins(doc: Doc): PagePlace[] {
  return originsOf(doc.pages.map(place), doc.past.map((list) => list.map(place)));
}

/** A page of a file as an index in the document, or -1 if it isn't there any more. */
export function docPageOf(doc: Doc, sourceId: string, pageIndex: number): number {
  return pageLookup(doc.pages.map(place), docOrigins(doc))(sourceId, pageIndex);
}

/** The files a document's pages come from, in the order they first appear. */
function sourcesIn(origins: PagePlace[]): string[] {
  return [...new Set(origins.map((p) => p.sourceId))];
}

/** The document's contents list; null while it's being read. */
export function useContents(doc: Doc | undefined): ContentsItem[] | null {
  const sources = useStore((s) => s.sources);
  const origins = useMemo(() => (doc ? docOrigins(doc) : []), [doc?.pages, doc?.past]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = sourcesIn(origins).join('|');
  const [trees, setTrees] = useState<{ ids: string; list: { id: string; name: string; outline: OutlineNode[] }[] } | null>(null);
  useEffect(() => {
    let live = true;
    const list = sourcesIn(origins)
      .map((id) => sources.get(id))
      .filter((s): s is Source => !!s && s.kind === 'pdf');
    Promise.all(list.map(async (s) => ({ id: s.id, name: s.name, outline: await readOutline(s) }))).then((r) => live && setTrees({ ids, list: r }));
    return () => {
      live = false;
    };
    // Only a change in which files are in the document needs reading again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, sources]);
  return useMemo(() => {
    if (!doc || !trees || trees.ids !== ids) return null;
    return mapContents(doc.pages.map(place), origins, trees.list);
  }, [doc, trees, ids, origins]);
}
