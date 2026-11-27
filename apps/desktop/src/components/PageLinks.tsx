import { useEffect, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Source } from '@dreampdf/engine';
import { invoke } from '@tauri-apps/api/core';
import { ask } from '../lib/confirm';
import { isTauri } from '../lib/fileAccess';
import { viewport, type PageInfo } from '../lib/geometry';
import { docPageOf, resolveDest } from '../lib/outline';
import { getDoc, getPage } from '../lib/thumbnails';
import { useStore } from '../store';
import { tip } from './parts/tip';
import { readerFor } from './ReadView';

/**
 * The links in a PDF page (pdf.js link annotations), clickable with the pointer tool: a link to
 * another page jumps there (and Back returns), a web address opens in the browser after asking,
 * because the app never goes online by itself. Only the link's own rectangle takes the click, and
 * a drag that starts on a link still pans the page.
 */

type LinkTarget =
  | { kind: 'page'; page: number; top: number | null; left: number | null }
  | { kind: 'web'; url: string }
  | { kind: 'step'; action: 'NextPage' | 'PrevPage' | 'FirstPage' | 'LastPage' };

interface PageLink {
  rect: [number, number, number, number];
  target: LinkTarget;
}

const STEPS = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage']);
const links = new Map<string, Promise<PageLink[]>>();

/** Web and mail addresses only: nothing that would run or open a file. */
function safeUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null;
  } catch {
    return null;
  }
}

function linksOf(source: Source, pageIndex: number): Promise<PageLink[]> {
  const key = `${source.id}:${pageIndex}`;
  let p = links.get(key);
  if (!p) {
    p = (async () => {
      const [page, pdf] = await Promise.all([getPage(source, pageIndex), getDoc(source)]);
      const all = (await page.getAnnotations({ intent: 'display' })) as {
        subtype?: string;
        rect?: number[];
        url?: string;
        unsafeUrl?: string;
        dest?: string | unknown[];
        action?: string;
      }[];
      const out: PageLink[] = [];
      for (const a of all) {
        if (a.subtype !== 'Link' || !a.rect || a.rect.length !== 4) continue;
        const rect = a.rect as PageLink['rect'];
        const url = safeUrl(a.url ?? a.unsafeUrl);
        if (url) out.push({ rect, target: { kind: 'web', url } });
        else if (a.dest) {
          const t = await resolveDest(pdf, a.dest);
          const left = Array.isArray(a.dest) && (a.dest[1] as { name?: string })?.name === 'XYZ' && typeof a.dest[2] === 'number' ? a.dest[2] : null;
          if (t) out.push({ rect, target: { kind: 'page', page: t.page, top: t.top, left } });
        } else if (a.action && STEPS.has(a.action)) out.push({ rect, target: { kind: 'step', action: a.action as 'NextPage' } });
      }
      return out;
    })().catch(() => []);
    links.set(key, p);
  }
  return p;
}

/** Open a web address in the browser, once the person has seen where it goes. */
export async function openWebLink(url: string) {
  const choice = await ask({
    title: 'Open this link in your browser?',
    body: url,
    choices: [
      { id: 'open', label: 'Open in browser' },
      { id: 'copy', label: 'Copy address' },
    ],
  });
  const s = useStore.getState();
  if (choice === 'copy') {
    navigator.clipboard.writeText(url).then(
      () => s.toast('success', 'Address copied.'),
      () => s.toast('error', "The address couldn't be copied."),
    );
  } else if (choice === 'open') {
    try {
      if (isTauri()) await invoke('open_web_link', { url });
      else window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      s.toast('error', "The link couldn't be opened. Copy the address and paste it into your browser.");
    }
  }
}

function follow(docId: string, sourceId: string, target: LinkTarget, from: number) {
  const s = useStore.getState();
  const doc = s.docs.find((d) => d.id === docId);
  const api = readerFor(docId);
  if (!doc || !api) return;
  if (target.kind === 'web') return void openWebLink(target.url);
  if (target.kind === 'step') {
    const last = doc.pages.length - 1;
    const to = { NextPage: Math.min(last, from + 1), PrevPage: Math.max(0, from - 1), FirstPage: 0, LastPage: last }[target.action];
    return api.jumpTo?.(to);
  }
  const at = docPageOf(doc, sourceId, target.page);
  if (at < 0) return s.toast('info', "That page isn't in this file any more.");
  api.jumpTo?.(at, target.top === null ? undefined : { top: target.top, left: target.left });
}

function describe(target: LinkTarget, docId: string, sourceId: string): string {
  if (target.kind === 'web') return target.url.replace(/^mailto:/, 'Email ');
  if (target.kind === 'step') return { NextPage: 'Next page', PrevPage: 'Previous page', FirstPage: 'First page', LastPage: 'Last page' }[target.action];
  const doc = useStore.getState().docs.find((d) => d.id === docId);
  const at = doc ? docPageOf(doc, sourceId, target.page) : -1;
  return at < 0 ? 'A page no longer in this file' : `Go to page ${at + 1}`;
}

export function PageLinks({
  docId,
  source,
  pageIndex,
  index,
  info,
  rotation,
  zoom,
  on,
}: {
  docId: string;
  source: Source | undefined;
  pageIndex: number;
  /** The page's place in the document. */
  index: number;
  info: PageInfo;
  rotation: number;
  zoom: number;
  /** Near the view, with the pointer tool. */
  on: boolean;
}) {
  const [list, setList] = useState<PageLink[]>([]);
  useEffect(() => {
    if (!on || !source) return;
    let live = true;
    linksOf(source, pageIndex).then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, [on, source, pageIndex]);
  if (!on || !source || !list.length) return null;
  const vp = viewport(info, rotation, zoom);
  const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
  const at = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f] as const;

  // A press that comes back up without moving is a click (a drag pans, and the reader then holds
  // the pointer, so the button's own click never comes).
  const press = (ev: RPointerEvent, target: LinkTarget) => {
    if (ev.button !== 0 || ev.ctrlKey || ev.shiftKey) return;
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    const up = (u: PointerEvent) => {
      window.removeEventListener('pointerup', up, true);
      if (u.button === 0 && Math.hypot(u.clientX - x0, u.clientY - y0) < 5) follow(docId, source.id, target, index);
    };
    window.addEventListener('pointerup', up, true);
  };

  return (
    <div className="pointer-events-none absolute inset-0" data-page-links>
      {list.map((l, i) => {
        const [x1, y1] = at(l.rect[0], l.rect[1]);
        const [x2, y2] = at(l.rect[2], l.rect[3]);
        const label = describe(l.target, docId, source.id);
        return (
          <button
            key={i}
            type="button"
            aria-label={label}
            {...tip(label, { side: 'bottom' })}
            className="pointer-events-auto absolute cursor-pointer rounded-sm transition-colors duration-fast outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-500"
            style={{ left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.max(4, Math.abs(x2 - x1)), height: Math.max(4, Math.abs(y2 - y1)) }}
            onPointerDown={(ev) => press(ev, l.target)}
            // Enter or Space on a focused link (a mouse click goes through `press`).
            onClick={(ev) => ev.detail === 0 && follow(docId, source.id, l.target, index)}
          />
        );
      })}
    </div>
  );
}
