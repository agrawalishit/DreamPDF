/**
 * Zoom transition between the page grid and the reader: opening a page zooms in from
 * its card, going back zooms out onto the card of the page that was being read.
 */

import { EASE_OUT, SPEED, reducedMotion } from '../components/parts/motion';

type Pending = { to: 'read'; rect: DOMRect } | { to: 'open'; rect: DOMRect } | { to: 'pages'; pageId: string };

let pending: Pending | null = null;

/**
 * Where each document was left in each view, so switching views (or tabs) comes back
 * to the same spot. Reader: the page at the top edge and how far into it (fraction, so
 * it survives zoom changes), plus the page the reader was "on".
 */
export const gridPlaces = new Map<string, number>();
export const readerPlaces = new Map<string, ReaderPlace>();

export interface ReaderPlace {
  top: number;
  fy: number;
  fx: number;
  readIndex: number;
  /** The page "fit page" fits (pages can differ in size), so coming back fits the same one. */
  fitPage?: number;
}


/** Called by the store just before the view switches (the old view is still on screen). */
export function noteTransition(to: 'pages' | 'read', pageId: string): void {
  if (to === 'read') {
    const card = document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(pageId)}"]`);
    pending = card ? { to, rect: card.getBoundingClientRect() } : null;
  } else {
    pending = { to, pageId };
  }
}

/** A file is being opened from its picture on Home: it grows out of that, in whichever view it opens. */
export function noteOpening(rect: DOMRect): void {
  pending = { to: 'open', rect };
}
/** It didn't open after all. */
export function dropOpening(): void {
  if (pending?.to === 'open') pending = null;
}

let readStart: (() => void) | null = null;

/** The reader calls this once its pages are positioned; starts the pending zoom-in. */
export function readerReady(): void {
  const start = readStart;
  readStart = null;
  start?.();
}

/** Run from a layout effect when a view's container mounts. */
export function playViewEnter(container: HTMLElement, view: 'pages' | 'read'): void {
  const p = pending;
  pending = null;
  const box = container.getBoundingClientRect();
  const fade = () => container.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SPEED.fast, easing: EASE_OUT });
  if (!p || (p.to !== view && p.to !== 'open') || box.width === 0) {
    fade();
    return;
  }

  if (p.to === 'read' || p.to === 'open') {
    if (reducedMotion()) return void fade();
    // Grow out of the card that was opened, once the reader has laid out its pages
    // (otherwise an empty backdrop zooms in and the pages pop in afterwards).
    const ox = p.rect.left + p.rect.width / 2 - box.left;
    const oy = p.rect.top + p.rect.height / 2 - box.top;
    const s = Math.min(0.6, Math.max(0.12, p.rect.height / box.height));
    container.style.opacity = '0';
    readStart = () => {
      container.style.opacity = '';
      container.animate(
        [
          { transformOrigin: `${ox}px ${oy}px`, transform: `scale(${s})`, opacity: 0 },
          { transformOrigin: `${ox}px ${oy}px`, transform: 'none', opacity: 1 },
        ],
        { duration: SPEED.slow, easing: EASE_OUT },
      );
    };
    if (view === 'pages') readerReady();
    else setTimeout(readerReady, 400); // never wait longer than this
    return;
  }

  // Back to the grid (scrolled to where it was left): bring the page's card into view only
  // if it isn't already, then shrink the grid down onto it.
  const card = container.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(p.pageId)}"]`);
  const scroller = card?.closest<HTMLElement>('[data-page-scroller]');
  if (!card || !scroller) return void fade();
  const sr = scroller.getBoundingClientRect();
  const cr = card.getBoundingClientRect();
  const margin = 16;
  if (cr.top < sr.top + margin) scroller.scrollTop += cr.top - sr.top - margin;
  else if (cr.bottom > sr.bottom - margin) scroller.scrollTop += cr.bottom - sr.bottom + margin;
  if (reducedMotion()) return void fade();
  const r = card.getBoundingClientRect();
  const ox = r.left + r.width / 2 - box.left;
  const oy = r.top + r.height / 2 - box.top;
  const s = Math.min(4, Math.max(1.6, box.height / Math.max(1, r.height)));
  container.animate(
    [
      { transformOrigin: `${ox}px ${oy}px`, transform: `scale(${s})`, opacity: 0 },
      { transformOrigin: `${ox}px ${oy}px`, transform: 'none', opacity: 1 },
    ],
    { duration: SPEED.mid, easing: EASE_OUT },
  );
}
