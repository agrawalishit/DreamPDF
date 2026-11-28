import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjs from 'pdfjs-dist';
import { ERASER_CURSOR, toolCursor } from '../lib/toolCursor';
import { wheelZoomFactor } from '../lib/wheelZoom';
import { comboOf, pressesControl, matches, type ShortcutId } from '../lib/shortcuts';
import { newId, quadsOf, type Annotation, type HiddenLine, type PageNumberOptions, type PageRef, type Source, type WatermarkOptions } from '@dreampdf/engine';
import { MarkEditor, boxPoints, deselectedAt, startMove } from './MarkEditor';
import { DEFAULT_PAGE, toPdfPoint, totalRotation, viewport, type PageInfo, type Viewport } from '../lib/geometry';
import { isBoxMark } from '../lib/snap';
import { useOcrLines } from '../lib/ocr';
import { PAGE_ANNOTATIONS, getPage, getPageInfo, holdPage, peekThumbnail } from '../lib/thumbnails';
import { ZOOM_MAX, ZOOM_MIN, nextZoomStep, useStore, zoomOf, type Doc, type StrokeTool, type Tool } from '../store';
import { Mark, MarkPath, NumberOverlay, PageSvg, WatermarkOverlay, pathD } from './Annotations';
import { readerPlaces, readerReady } from '../lib/viewTransition';
import { SearchHits } from './SearchHits';
import { useDocTrim } from '../lib/trim';
import { useReading } from '../lib/reading';
import { fitZoom, pageNear, rowIndex, rowStart, rowsOf, stepRow, useSpread } from '../lib/spread';
import { trimSelection } from '../lib/trimSelection';
import { addBlankPage, copyPageImage, savePageImage, savePagePdf } from '../pageTools';
import { CopyIcon, CropIcon, DuplicateIcon, ExtractIcon, ImageDownIcon, PlusIcon, RotateLeftIcon, RotateRightIcon } from './icons';
import { Rulers, startGuideDrag } from './Rulers';
import { SpacePan } from './SpacePan';
import { IS_PHONE } from '../lib/phone';
import { haptic } from '../lib/haptics';
import { MenuList, cx, useDismiss } from './ui';
import { tip } from './parts/tip';
import { PageLinks } from './PageLinks';
import { BackChip, travel } from './ReaderBack';
import { noteJump, setTrail, trailOf, type Spot } from '../lib/readerHistory';

// Space around the pages (px). On a phone the pages use the width, and clear the bars over them.
const PAD = IS_PHONE ? 6 : 24;
const PADDING = IS_PHONE ? `64px ${PAD}px 76px` : `${PAD}px`;
const GAP = 12;
const ARROW_STEP = 56; // px per ↑/↓, like Acrobat's small scroll
const MAX_CANVAS_PIXELS = 16_000_000;

/** Pointer capture can throw for pointers the browser no longer tracks; drawing should still work. */
function capture(el: Element, pointerId: number) {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* ignore */
  }
}

/** Is Alt held? (Only watched while `watch`.) */
function useAltKey(watch: boolean) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!watch) return setHeld(false);
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Alt') return;
      e.preventDefault(); // Windows would put the focus on the window's menu
      setHeld(e.type === 'keydown');
    };
    const off = () => setHeld(false);
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('keyup', on);
      window.removeEventListener('blur', off);
    };
  }, [watch]);
  return held;
}

const infoKey = (p: PageRef) => `${p.sourceId}:${p.pageIndex}`;

// ---- fingers on the screen --------------------------------------------------
// One finger draws; a second one turns the gesture into scrolling and zooming, so whatever
// the first finger started is dropped.
const fingers = new Set<number>();
const onSecondFinger = new Set<() => void>();
let trackingFingers = false;
function trackFingers() {
  if (trackingFingers) return;
  trackingFingers = true;
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      // A first finger means no others are down. (A lift can go unseen, e.g. when Android's
      // file dialog takes over mid-tap; a stale finger would turn the next stroke into a pinch.)
      if (e.isPrimary) fingers.clear();
      fingers.add(e.pointerId);
      if (fingers.size > 1) onSecondFinger.forEach((fn) => fn());
    },
    true,
  );
  const up = (e: PointerEvent) => fingers.delete(e.pointerId);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  document.addEventListener('visibilitychange', () => fingers.clear());
}

/** Erase the marks under a spot on screen, on any page, as part of the undo step `merge`. */
function eraseAt(x: number, y: number, merge: string) {
  for (const el of document.elementsFromPoint(x, y)) {
    const id = el.getAttribute('data-erase-id');
    const pageId = el.getAttribute('data-erase-page');
    if (!id || !pageId) continue;
    el.removeAttribute('data-erase-id'); // once is enough, until it re-renders
    useStore.getState().setAnnotations(pageId, (list) => list.filter((a) => a.id !== id), merge);
    haptic.light();
  }
}

/** Tools where a finger on the page draws, frames or erases rather than scrolling. */
const fingerTools: Tool[] = ['pen', 'highlighter', 'line', 'eraser', 'text', 'shape'];

/** A page in the reader, for code following the pointer across pages. */
export interface PageContext {
  docId: string;
  pageId: string;
  vp: Viewport;
  /** Screen -> visible page points, not held inside the page. */
  toVisible(p: { clientX: number; clientY: number }): [number, number];
  toClient(x: number, y: number): [number, number];
}

/** Continuous, Acrobat-style reader for one document, with drawing tools. */
export function ReadView({ doc }: { doc: Doc }) {
  const docId = doc.id;
  const sources = useStore((s) => s.sources);
  const active = useStore((s) => s.activeId === doc.id);
  // Each file's own, whether or not it's the active one (split screen).
  const zoom = useStore((s) => zoomOf(s, doc.id).zoom);
  const fit = useStore((s) => zoomOf(s, doc.id).fit);
  const tool = useStore((s) => s.tool);
  const rulers = useStore((s) => s.rulers) && active;
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const pages = doc.pages;
  // Phone: "fit width" fits the text, the side margins trimmed (lib/trim.ts). Never set on a PC.
  const trim = useDocTrim(doc.id);
  // Page colour for reading (phone: normal, sepia or dark; index.css `.tone-*`).
  const tone = useReading((s) => s.tone);
  // One page under another, or two side by side (PC, per file; lib/spread.ts).
  const spread = useSpread(doc);
  const rows = useMemo(() => rowsOf(pages.length, spread), [pages.length, spread]);
  const rowOf = useMemo(() => rowIndex(rows), [rows]);
  const layout = useRef({ rows, rowOf, spread });
  layout.current = { rows, rowOf, spread };

  // ---- page geometry -----------------------------------------------------
  const [infos, setInfos] = useState<Record<string, PageInfo>>({});
  const seenSources = useRef(sources);
  useEffect(() => {
    // A rebuilt source (e.g. new image fit) has new geometry: forget what we knew about it.
    const prev = seenSources.current;
    seenSources.current = sources;
    const changed = [...sources].filter(([id, s]) => prev.has(id) && prev.get(id) !== s).map(([id]) => `${id}:`);
    if (changed.length) setInfos((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => !changed.some((c) => k.startsWith(c)))));
  }, [sources]);
  useEffect(() => {
    let alive = true;
    const missing = pages.filter((p) => !infos[infoKey(p)]);
    if (missing.length === 0) return;
    Promise.all(
      missing.map(async (p) => {
        const s = sources.get(p.sourceId);
        return [infoKey(p), s ? await getPageInfo(s, p.pageIndex).catch(() => DEFAULT_PAGE) : DEFAULT_PAGE] as const;
      }),
    ).then((entries) => alive && setInfos((cur) => ({ ...cur, ...Object.fromEntries(entries) })));
    return () => {
      alive = false;
    };
  }, [pages, sources, infos]);

  /** Every page's real size is known, so positions are final. */
  const ready = pages.every((p) => infos[infoKey(p)]);
  const fallback = Object.values(infos)[0] ?? DEFAULT_PAGE;
  const infoFor = (p: PageRef) => infos[infoKey(p)] ?? fallback;
  const sizes = pages.map((p) => {
    const info = infoFor(p);
    return viewport(info, totalRotation(info, p.rotation));
  });
  const maxWidth = Math.max(1, ...sizes.map((s) => s.width));
  const live = useRef({ pages, sizes, ready });
  const trimRef = useRef(trim);
  trimRef.current = trim;
  const fitRef = useRef(fit);
  fitRef.current = fit;
  live.current = { pages, sizes, ready };
  const infosRef = useRef(infos);
  infosRef.current = infos;

  // ---- navigation ---------------------------------------------------------
  const goTo = useCallback((i: number) => {
    const el = scrollRef.current;
    const target = pageEls.current[i];
    if (!el || !target) return;
    // Page top sits just below the top edge; the browser clamps the last page to the bottom.
    el.scrollTop = target.offsetTop - GAP;
    useStore.getState().setReadIndex(rowStart(layout.current.rows, layout.current.rowOf, i), doc.id);
  }, [doc.id]);

  /**
   * Page to (re)align to once layout settles: on open, and after fit-to-page/width.
   * Re-applied on every layout change (sizes arriving, fit zoom) until the user takes over.
   */
  const pending = useRef<number | null>(Math.min(doc.readIndex, pages.length - 1));
  // Coming back to the page we left: restore the exact scroll spot instead of the page top.
  const place = useRef(readerPlaces.get(doc.id)?.readIndex === doc.readIndex ? readerPlaces.get(doc.id)! : null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const release = () => {
      pending.current = null;
      place.current = null;
    };
    el.addEventListener('wheel', release, { passive: true });
    el.addEventListener('pointerdown', release);
    window.addEventListener('keydown', release, true);
    return () => {
      el.removeEventListener('wheel', release);
      el.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', release, true);
    };
  }, []);

  // ---- fit width / fit page -------------------------------------------------
  const fitPageIndex = useRef(place.current?.fitPage ?? doc.readIndex);

  // One page ⇄ two pages: the page being read stays in view (and is the one fitted).
  const shownSpread = useRef(spread);
  useLayoutEffect(() => {
    if (shownSpread.current === spread) return;
    shownSpread.current = spread;
    const i = useStore.getState().docs.find((d) => d.id === docId)?.readIndex ?? 0;
    fitPageIndex.current = i;
    pending.current = i;
    place.current = null;
    goTo(i);
  }, [spread, docId, goTo]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !fit || !ready) return;
    const apply = () => {
      const availW = el.clientWidth - PAD * 2;
      const page = sizes[Math.min(fitPageIndex.current, sizes.length - 1)];
      const z = spread !== 'single'
        // Two pages: the pair fills the room.
        ? fitZoom(fit, rows, sizes, { width: availW, height: el.clientHeight - GAP * 2 }, GAP, rowOf[fitPageIndex.current] ?? 0)
        : fit === 'width' || !page
          ? availW / (maxWidth * (fit === 'width' && trim ? trim.x1 - trim.x0 : 1))
          : Math.min(availW / page.width, (el.clientHeight - GAP * 2) / page.height);
      const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
      const s = useStore.getState();
      if (Math.abs(clamped - zoomOf(s, doc.id).zoom) <= 0.001) return;
      // The window or split was resized while reading: the line at the top stays there.
      if (!IS_PHONE && pending.current === null && !place.current) {
        const box = el.getBoundingClientRect();
        setAnchor(box.left + box.width / 2, box.top);
      }
      s.setFileZoom(doc.id, { zoom: clamped });
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
    // sizes are derived from infos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit, maxWidth, ready, infos, trim, rows]);

  // Trimmed margins: the text starts at the left edge.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || fit !== 'width' || !trim || !ready) return;
    el.scrollLeft = trim.x0 * maxWidth * zoom;
  }, [fit, trim, ready, zoom, maxWidth]);

  const fitTo = useCallback((mode: 'width' | 'page') => {
    const s = useStore.getState();
    const i = s.docs.find((d) => d.id === doc.id)?.readIndex ?? 0;
    fitPageIndex.current = i;
    pending.current = i;
    place.current = null;
    s.setFileZoom(doc.id, { fit: mode });
  }, [doc.id]);

  // ---- zoom keeping a point fixed ----------------------------------------
  /** Page under a viewport point plus where in that page it is, to restore after zooming. */
  const anchor = useRef<{ i: number; fx: number; fy: number; cx: number; cy: number } | null>(null);

  const setAnchor = (clientX: number, clientY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    let best = 0;
    if (layout.current.spread !== 'single') {
      best = pageNear(pageEls.current.map((p) => p?.getBoundingClientRect() ?? null), layout.current.rows, clientX, clientY);
    } else {
      pageEls.current.forEach((p, i) => {
        if (p && p.getBoundingClientRect().top <= clientY) best = i;
      });
    }
    const r = pageEls.current[best]?.getBoundingClientRect();
    if (!r) return;
    anchor.current = {
      i: best,
      fx: (clientX - r.left) / r.width,
      fy: (clientY - r.top) / r.height,
      cx: clientX - box.left,
      cy: clientY - box.top,
    };
  };

  const zoomAround = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    pending.current = null;
    place.current = null;
    setAnchor(clientX ?? box.left + box.width / 2, clientY ?? box.top + box.height / 2);
    useStore.getState().setFileZoom(doc.id, { zoom: next, fit: null });
  }, [doc.id]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const a = anchor.current;
    const p = a && pageEls.current[a.i];
    if (a && p) {
      anchor.current = null;
      el.scrollLeft = p.offsetLeft + a.fx * p.offsetWidth - a.cx;
      el.scrollTop = p.offsetTop + a.fy * p.offsetHeight - a.cy;
      return;
    }
    const pl = place.current;
    const top = pl && pageEls.current[pl.top];
    if (ready && pl && top) {
      el.scrollTop = top.offsetTop + pl.fy * top.offsetHeight;
      // Fitting the text's width: sideways, the text starts at the left, wherever it was left.
      const t = trimRef.current;
      el.scrollLeft = fitRef.current === 'width' && t ? t.x0 * maxWidth * zoom : pl.fx * el.scrollWidth;
      return;
    }
    if (ready && pending.current !== null) goTo(pending.current);
  }, [zoom, ready, infos, goTo]);

  // ---- back and forward (PC): every jump notes the exact spot it left -------------
  /** Where the reader is now, exactly (lib/readerHistory.ts). */
  const spotNow = useCallback((): Spot | null => {
    const el = scrollRef.current;
    const { pages } = live.current;
    if (!el || !pages.length) return null;
    // The page at the top, and the page being read (measured the way scrolling does).
    let top = 0;
    let read = 0;
    const probe = el.scrollTop + el.clientHeight * 0.35;
    pageEls.current.forEach((p, i) => {
      if (!p || i >= pages.length) return;
      if (p.offsetTop - GAP <= el.scrollTop + 1) top = i;
      if (p.offsetTop <= probe) read = i;
    });
    const t = pageEls.current[top];
    if (!t) return null;
    const z = zoomOf(useStore.getState(), docId);
    return {
      pageId: pages[top]!.id,
      fy: (el.scrollTop - t.offsetTop) / Math.max(1, t.offsetHeight),
      fx: (el.scrollLeft - t.offsetLeft) / Math.max(1, t.offsetWidth),
      zoom: z.zoom,
      fit: z.fit,
      readId: pages[rowStart(layout.current.rows, layout.current.rowOf, read)]?.id ?? pages[top]!.id,
    };
  }, [docId]);

  /** A jump is about to happen: remember where from. */
  const noteHere = useCallback(() => {
    if (IS_PHONE) return; // the phone keeps its own (components/phone/Navigate.tsx)
    const spot = spotNow();
    if (spot) setTrail(docId, noteJump(trailOf(docId), spot), 'back');
  }, [docId, spotNow]);

  /**
   * Jump to a page, or to a spot on it (PDF user space, from a link or the contents), noting
   * where the reader was so Back can return there.
   */
  const jumpTo = useCallback((i: number, at?: { top: number; left: number | null }) => {
    const el = scrollRef.current;
    const target = pageEls.current[i];
    const { pages, sizes, ready } = live.current;
    if (!el || !target || !pages[i]) return;
    const read = useStore.getState().docs.find((d) => d.id === docId)?.readIndex ?? 0;
    if (i !== read || at) noteHere();
    place.current = null;
    if (!IS_PHONE) readerPlaces.delete(docId);
    const vp = sizes[i];
    if (at && vp && ready) {
      // The spot goes to the top of the view, a little below the edge.
      const info = infosRef.current[infoKey(pages[i]!)] ?? DEFAULT_PAGE;
      const [, b = 0, , d = -1, , f = 0] = vp.transform;
      const y = b * (at.left ?? info.view[0] ?? 0) + d * at.top + f;
      pending.current = null;
      el.scrollTop = target.offsetTop + Math.max(0, Math.min(vp.height, y)) * (target.offsetHeight / vp.height) - GAP;
      useStore.getState().setReadIndex(rowStart(layout.current.rows, layout.current.rowOf, i), docId);
      return;
    }
    pending.current = i;
    goTo(i);
  }, [docId, goTo, noteHere]);

  /** Back to a noted spot: the same page, place on it and zoom. */
  const restore = useCallback((spot: Spot) => {
    const el = scrollRef.current;
    const { pages } = live.current;
    const i = pages.findIndex((p) => p.id === spot.pageId);
    const p = pageEls.current[i];
    if (!el || !p) return;
    pending.current = null;
    place.current = null;
    readerPlaces.delete(docId);
    const s = useStore.getState();
    const now = zoomOf(s, docId);
    if (Math.abs(now.zoom - spot.zoom) < 0.001) {
      el.scrollTop = p.offsetTop + spot.fy * p.offsetHeight;
      el.scrollLeft = p.offsetLeft + spot.fx * p.offsetWidth;
      if (now.fit !== spot.fit) s.setFileZoom(docId, { fit: spot.fit });
    } else {
      // Applied once the pages have their new size (the zoom layout effect).
      anchor.current = { i, fx: spot.fx, fy: spot.fy, cx: 0, cy: 0 };
      if (spot.fit) fitPageIndex.current = i;
      s.setFileZoom(docId, { zoom: spot.zoom, fit: spot.fit });
    }
  }, [docId]);

  // Pages are in place: the zoom-in from the grid can start.
  useEffect(() => {
    if (ready) requestAnimationFrame(readerReady);
  }, [ready]);

  // Track the current page (and remember the spot) while scrolling.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (pending.current !== null || place.current) return; // still settling on the requested spot
        const probe = el.scrollTop + el.clientHeight * 0.35;
        let current = 0;
        let topIdx = 0;
        pageEls.current.forEach((p, i) => {
          if (p && p.offsetTop <= probe) current = i;
          if (p && p.offsetTop <= el.scrollTop) topIdx = i;
        });
        // Of a pair, the left page is the one being read.
        current = rowStart(layout.current.rows, layout.current.rowOf, current);
        useStore.getState().setReadIndex(current, docId);
        const t = pageEls.current[topIdx];
        if (t) {
          readerPlaces.set(docId, {
            top: topIdx,
            fy: (el.scrollTop - t.offsetTop) / Math.max(1, t.offsetHeight),
            fx: el.scrollLeft / Math.max(1, el.scrollWidth),
            readIndex: current,
            fitPage: fitPageIndex.current,
          });
        }
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, [docId]);

  // Ctrl + mouse wheel / touchpad pinch zoom (non-passive so the page itself doesn't zoom).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      useStore.getState().activate(docId);
      const z = zoomOf(useStore.getState(), docId).zoom;
      zoomAround(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * wheelZoomFactor(e))), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAround, docId]);

  // Two-finger pinch on a touch screen. While the fingers move the pages are only scaled as a
  // picture (cheap, so it follows the fingers smoothly); lifting them applies the real zoom
  // at the same spot, and the pages re-render sharp.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let pinch: { dist: number; zoom: number; left: number; top: number; cx: number; cy: number; s: number; mx: number; my: number } | null = null;
    let raf = 0;
    const spread = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const mid = (t: TouchList) => [(t[0]!.clientX + t[1]!.clientX) / 2, (t[0]!.clientY + t[1]!.clientY) / 2] as const;
    const onStart = (e: TouchEvent) => {
      const inner = innerRef.current;
      if (e.touches.length !== 2 || !inner) return;
      useStore.getState().activate(docId);
      const r = inner.getBoundingClientRect();
      const [mx, my] = mid(e.touches);
      pinch = { dist: Math.max(1, spread(e.touches)), zoom: zoomOf(useStore.getState(), docId).zoom, left: r.left, top: r.top, cx: mx - r.left, cy: my - r.top, s: 1, mx, my };
      inner.style.transformOrigin = '0 0';
      inner.style.willChange = 'transform';
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const p = pinch;
      const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (p.zoom * spread(e.touches)) / p.dist));
      p.s = z / p.zoom;
      [p.mx, p.my] = mid(e.touches);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const inner = innerRef.current;
        if (!inner) return;
        // Keep the point that was between the fingers under them.
        inner.style.transform = `translate(${p.mx - p.left - p.cx * p.s}px, ${p.my - p.top - p.cy * p.s}px) scale(${p.s})`;
      });
    };
    const onEnd = (e: TouchEvent) => {
      const p = pinch;
      if (!p || e.touches.length >= 2) return;
      pinch = null;
      cancelAnimationFrame(raf);
      const inner = innerRef.current;
      if (!inner) return;
      inner.style.transform = `translate(${p.mx - p.left - p.cx * p.s}px, ${p.my - p.top - p.cy * p.s}px) scale(${p.s})`;
      // Measured while still scaled, so the spot under the fingers stays put.
      if (Math.abs(p.s - 1) > 0.001) zoomAround(p.zoom * p.s, p.mx, p.my);
      else {
        // Two fingers that only moved: scroll by as much.
        el.scrollLeft -= p.mx - (p.left + p.cx);
        el.scrollTop -= p.my - (p.top + p.cy);
      }
      inner.style.transform = '';
      inner.style.willChange = '';
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [zoomAround, docId]);

  // ---- keyboard -------------------------------------------------------------
  /** The next or previous page, or pair of pages. */
  const stepPage = useCallback((i: number, dir: 1 | -1, last: number) => {
    const { rows, rowOf, spread } = layout.current;
    return spread === 'single' ? Math.min(last, Math.max(0, i + dir)) : stepRow(rows, rowOf, i, dir);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const t = e.target as HTMLElement | null;
      if (s.activeId !== docId || s.place === 'home') return;
      if (s.dialog || s.busy || s.drag || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) || pressesControl(e)) return;
      const el = scrollRef.current;
      if (!el) return;
      const doc = s.docs.find((d) => d.id === s.activeId);
      const i = doc?.readIndex ?? 0;
      const last = (doc?.pages.length ?? 1) - 1;
      const c = comboOf(e);
      const is = (id: ShortcutId) => matches(c, id);
      const act = (fn: () => void) => {
        e.preventDefault();
        fn();
      };

      if (is('zoomIn')) act(() => zoomAround(nextZoomStep(s.zoom, 1)));
      else if (is('zoomOut')) act(() => zoomAround(nextZoomStep(s.zoom, -1)));
      else if (is('fitPage')) act(() => fitTo('page'));
      else if (is('actualSize')) act(() => zoomAround(1));
      else if (is('fitWidth')) act(() => fitTo('width'));
      else if (is('scrollDown')) act(() => (el.scrollTop += ARROW_STEP));
      else if (is('scrollUp')) act(() => (el.scrollTop -= ARROW_STEP));
      else if (is('nextPage')) act(() => goTo(stepPage(i, 1, last)));
      else if (is('prevPage')) act(() => goTo(stepPage(i, -1, last)));
      // Space waits until it's let go, in case it's held to drag the page (SpacePan).
      else if (!IS_PHONE && /Space$/.test(c ?? '') && (is('screenDown') || is('screenUp'))) return;
      else if (is('screenDown')) act(() => (el.scrollTop += el.clientHeight * 0.9));
      else if (is('screenUp')) act(() => (el.scrollTop -= el.clientHeight * 0.9));
      else if (is('firstPage')) act(() => jumpTo(0));
      else if (is('lastPage')) act(() => jumpTo(last));
      else if (!IS_PHONE && is('back')) act(() => travel(docId, 'back'));
      else if (!IS_PHONE && is('forward')) act(() => travel(docId, 'forward'));
      else if (is('toggleRulers')) act(() => s.setRulers(!s.rulers));
      else if (is('toolBack') && s.tool !== 'pointer') s.setTool('pointer');
      else if (is('toolBack') && s.selected.size) s.clearSelection();
      else if (is('toolHand')) s.setTool('hand');
      else if (is('toolPointer')) s.setTool('pointer');
      else if (is('toolText')) s.setTool('text');
      else if (is('toolShape')) s.setTool('shape');
      else if (is('toolPen')) s.setTool('pen');
      else if (is('toolHighlighter')) s.setTool('highlighter');
      else if (is('toolLine')) s.setTool('line');
      else if (is('toolEraser')) s.setTool('eraser');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, zoomAround, fitTo, jumpTo, docId, stepPage]);

  // Expose navigation to the toolbar/status bar (page box, zoom buttons).
  useEffect(() => {
    const api: Partial<ReaderApi> = {};
    apis.set(docId, api);
    api.goTo = (i) => {
      // Asked for from outside the pages (page box, pages panel): hold that page from here on,
      // not the spot the file was opened at. (On a phone, Navigate.tsx lets go of the spot itself.)
      if (!IS_PHONE) {
        // More than a page away (the page box, the pages panel): a jump, which Back undoes.
        const read = useStore.getState().docs.find((d) => d.id === docId)?.readIndex ?? i;
        if (Math.abs(i - read) > 1) noteHere();
        pending.current = i;
        place.current = null;
        readerPlaces.delete(docId);
      }
      goTo(i);
    };
    api.step = (dir) => {
      const d = useStore.getState().docs.find((x) => x.id === docId);
      if (d) api.goTo!(stepPage(d.readIndex, dir, d.pages.length - 1));
    };
    api.jumpTo = jumpTo;
    api.spot = spotNow;
    api.restore = restore;
    api.zoomTo = (z) => zoomAround(z);
    api.zoomAt = (z, x, y) => zoomAround(z, x, y);
    api.fitWidthZoom = () => {
      const el = scrollRef.current;
      if (!el) return null;
      const { sizes } = live.current;
      const w = Math.max(1, ...sizes.map((v) => v.width));
      return (el.clientWidth - PAD * 2) / (w * (trimRef.current ? trimRef.current.x1 - trimRef.current.x0 : 1));
    };
    api.fit = fitTo;
    api.scroller = () => scrollRef.current;
    api.reveal = (pageId, x, y) => {
      const el = scrollRef.current;
      const { pages, sizes, ready } = live.current;
      const i = pages.findIndex((p) => p.id === pageId);
      const target = pageEls.current[i];
      if (!el || !target || !sizes[i] || !ready) return false;
      pending.current = null;
      place.current = null;
      // From the layout, not from what's on screen: the reader may still be zooming open.
      const scale = target.offsetWidth / sizes[i].width;
      const top = target.offsetTop + y * scale - el.clientHeight * 0.4;
      const px = target.offsetLeft + x * scale;
      const seen = px > el.scrollLeft + 24 && px < el.scrollLeft + el.clientWidth - 24;
      // Nearby spots glide there; far ones jump, so it doesn't scroll through the whole file.
      const near = Math.abs(top - el.scrollTop) < el.clientHeight * 1.5;
      if (!near) noteHere();
      el.scrollTo({ top, left: seen ? el.scrollLeft : px - el.clientWidth / 2, behavior: near ? 'smooth' : 'instant' });
      return true;
    };
    // Something outside the reader moves it (the phone's fast-scroll handle, Go to page):
    // stop holding on to the spot it was opened at.
    api.release = () => {
      pending.current = null;
      place.current = null;
    };
    const contextOf = (i: number): PageContext | null => {
      const el = pageEls.current[i];
      const { pages, sizes } = live.current;
      const page = pages[i];
      const vp = sizes[i];
      if (!el || !page || !vp) return null;
      const scale = () => el.getBoundingClientRect().width / vp.width;
      return {
        docId,
        pageId: page.id,
        vp,
        toVisible: ({ clientX, clientY }) => {
          const r = el.getBoundingClientRect();
          return [(clientX - r.left) / scale(), (clientY - r.top) / scale()];
        },
        toClient: (x, y) => {
          const r = el.getBoundingClientRect();
          return [r.left + x * scale(), r.top + y * scale()];
        },
      };
    };
    api.pageContext = (id) => contextOf(live.current.pages.findIndex((p) => p.id === id));
    api.pageAt = (x, y) => {
      let best = -1;
      let bestGap = Infinity;
      pageEls.current.forEach((el, i) => {
        if (!el || i >= live.current.pages.length) return;
        const r = el.getBoundingClientRect();
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        // Pages side by side: across counts too.
        const dx = layout.current.spread === 'single' ? 0 : x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        const gap = Math.hypot(dx, dy);
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      });
      return best < 0 ? null : contextOf(best);
    };
    api.viewCenter = (i) => {
      const box = scrollRef.current?.getBoundingClientRect();
      const r = pageEls.current[i]?.getBoundingClientRect();
      if (!box || !r) return null;
      const z = zoomOf(useStore.getState(), docId).zoom;
      return [
        ((Math.max(box.left, r.left) + Math.min(box.right, r.right)) / 2 - r.left) / z,
        ((Math.max(box.top, r.top) + Math.min(box.bottom, r.bottom)) / 2 - r.top) / z,
      ];
    };
    return () => {
      apis.delete(docId);
    };
  }, [goTo, zoomAround, fitTo, docId, jumpTo, spotNow, restore, noteHere, stepPage]);

  // ---- hand and pointer tools: drag the page to pan --------------------------
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  // The eraser works anywhere in the reader: a drag that starts beside a page still erases
  // what it passes over (a touch stays with the element it started on).
  const erasing = useRef<{ merge: string; x: number; y: number } | null>(null);
  useEffect(() => {
    trackFingers();
    const cancel = () => (erasing.current = null);
    onSecondFinger.add(cancel);
    return () => {
      onSecondFinger.delete(cancel);
    };
  }, []);
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (tool === 'eraser' && e.button === 0) {
      if (e.pointerType === 'touch' && fingers.size > 1) return;
      erasing.current = { merge: `erase-${newId('g')}`, x: e.clientX, y: e.clientY };
      capture(scrollRef.current!, e.pointerId);
      eraseAt(e.clientX, e.clientY, erasing.current.merge);
      return;
    }
    if ((tool !== 'hand' && tool !== 'pointer') || e.button !== 0) return;
    // A finger scrolls the page the phone's own way (with momentum).
    if (e.pointerType === 'touch') return;
    // A press on text selects it; elsewhere the page pans.
    if (e.target instanceof Element && e.target.closest('.textLayer')) return;
    const el = scrollRef.current!;
    pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    capture(el, e.pointerId);
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const er = erasing.current;
    if (er) {
      // Every few pixels along the way, so a quick swipe doesn't skip a mark.
      const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - er.x, e.clientY - er.y) / 6));
      for (let i = 1; i <= steps; i++) eraseAt(er.x + ((e.clientX - er.x) * i) / steps, er.y + ((e.clientY - er.y) * i) / steps, er.merge);
      er.x = e.clientX;
      er.y = e.clientY;
      return;
    }
    const p = pan.current;
    if (!p) return;
    const el = scrollRef.current!;
    el.scrollLeft = p.left - (e.clientX - p.x);
    el.scrollTop = p.top - (e.clientY - p.y);
  };
  const endPan = () => {
    pan.current = null;
    erasing.current = null;
  };

  const [menu, setMenu] = useState<{ x: number; y: number; index: number; text: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuRef = useDismiss(!!menu, closeMenu);
  // Pages side by side: a blank page is added after the pair, not between its pages.
  const gapAfter = (i: number) => spread === 'single' || rows[rowOf[i] ?? 0]?.at(-1) === i;
  const openMenu = useCallback((e: RMouseEvent, index: number) => {
    e.preventDefault();
    // On a phone, holding a page means selecting text, not this menu.
    if (IS_PHONE) return;
    setMenu({ x: e.clientX, y: e.clientY, index, text: window.getSelection()?.toString() ?? '' });
  }, []);

  return (
    <div
      className={cx('relative h-full', rulers && 'grid grid-cols-[20px_minmax(0,1fr)] grid-rows-[20px_minmax(0,1fr)]')}
      // The mouse's back and forward buttons, as in a browser.
      onMouseUp={(e) => {
        if (IS_PHONE || (e.button !== 3 && e.button !== 4)) return;
        e.preventDefault();
        travel(doc.id, e.button === 3 ? 'back' : 'forward');
      }}
    >
    {rulers && <Rulers root={scrollRef} zoom={zoom} readIndex={doc.readIndex} />}
    <div
      ref={scrollRef}
      tabIndex={-1}
      className={cx('h-full overflow-auto bg-sunken outline-none', `tone-${tone}`, tool === 'hand' && 'cursor-grab active:cursor-grabbing')}
      // On a phone, one finger scrolls only with the hand; drawing tools scroll with two.
      style={{ ...(tool === 'eraser' && { cursor: ERASER_CURSOR }), ...(IS_PHONE && { touchAction: fingerTools.includes(tool) ? 'none' : 'pan-x pan-y' }) }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
    >
      <div
        ref={innerRef}
        className={cx('mx-auto flex w-fit min-w-full flex-col items-center transition-opacity duration-slow', ready ? 'opacity-100' : 'opacity-0')}
        style={{ padding: PADDING, gap: GAP }}
      >
        {spread === 'single'
          ? pages.map((p, i) => (
            <ReaderPage
              key={p.id}
              ref={(el) => {
                pageEls.current[i] = el;
              }}
              docId={doc.id}
              page={p}
              index={i}
              source={sources.get(p.sourceId)}
              info={infoFor(p)}
              zoom={zoom}
              tool={tool}
              root={scrollRef}
              numbers={doc.numbers}
              watermark={doc.watermark}
              count={pages.length}
              onMenu={openMenu}
              gapAfter={gapAfter(i)}
            />
            ))
          : rows.map((row) => (
              // A pair of pages side by side. Not positioned, so every page measures from the same parent.
              <div key={pages[row[0]!]!.id} className="flex items-start" style={{ gap: GAP }}>
                {row.map((i) => {
                  const p = pages[i]!;
                  return (
                  <ReaderPage
                    key={p.id}
                    ref={(el) => {
                      pageEls.current[i] = el;
                    }}
                    docId={doc.id}
                    page={p}
                    index={i}
                    source={sources.get(p.sourceId)}
                    info={infoFor(p)}
                    zoom={zoom}
                    tool={tool}
                    root={scrollRef}
                    numbers={doc.numbers}
                    watermark={doc.watermark}
                    count={pages.length}
                    onMenu={openMenu}
                    gapAfter={gapAfter(i)}
                  />
                  );
                })}
              </div>
            ))}
      </div>
    </div>
    {!IS_PHONE && <SpacePan scroller={scrollRef} docId={doc.id} />}
    {!IS_PHONE && <BackChip doc={doc} />}
    {menu && pages[menu.index] && createPortal(<PageMenu doc={doc} index={menu.index} x={menu.x} y={menu.y} text={menu.text} menuRef={menuRef} onClose={closeMenu} />, document.body)}
    </div>
  );
}

/** The reader's right-click menu, for the page clicked on. */
function PageMenu({
  doc,
  index,
  x,
  y,
  text,
  menuRef,
  onClose,
}: {
  doc: Doc;
  index: number;
  x: number;
  y: number;
  /** What's selected on the page. */
  text: string;
  menuRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const s = useStore.getState();
  const id = doc.pages[index]!.id;
  const one = new Set([id]);
  return (
    <div
      ref={menuRef}
      className="fixed z-50"
      style={{ left: Math.min(x, window.innerWidth - 250), top: Math.max(8, Math.min(y, window.innerHeight - 300)) }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuList
        onClose={onClose}
        items={[
          ...(text
            ? [
                {
                  label: 'Copy text',
                  icon: <CopyIcon width={16} height={16} />,
                  onSelect: () => void navigator.clipboard.writeText(text).catch(() => s.toast('error', "The text couldn't be copied.")),
                },
                'sep' as const,
              ]
            : []),
          {
            label: 'Crop & straighten…',
            icon: <CropIcon width={16} height={16} />,
            onSelect: () => {
              s.select(id, 'single');
              s.setDialog('crop');
            },
          },
          { label: 'Rotate left', icon: <RotateLeftIcon width={16} height={16} />, onSelect: () => s.rotate(one, -90) },
          { label: 'Rotate right', icon: <RotateRightIcon width={16} height={16} />, onSelect: () => s.rotate(one, 90) },
          { label: 'Duplicate', icon: <DuplicateIcon width={16} height={16} />, onSelect: () => s.duplicate(one) },
          'sep',
          { label: 'Copy image', icon: <CopyIcon width={16} height={16} />, onSelect: () => void copyPageImage(doc, index) },
          { label: 'Save page as image…', icon: <ImageDownIcon width={16} height={16} />, onSelect: () => void savePageImage(doc, index) },
          { label: 'Save page as PDF…', icon: <ExtractIcon width={16} height={16} />, onSelect: () => void savePagePdf(doc, index) },
        ]}
      />
    </div>
  );
}

/** Between pages and after the last: hovering shows a line with a button for a blank page. */
function PageGap({ at, height }: { at: number; height: number }) {
  return (
    <div
      className="group absolute top-full left-0 z-10 -right-9 flex items-center"
      style={{ height }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="h-0.5 flex-1 rounded-full bg-accent-500 opacity-0 transition-opacity duration-fast group-hover:opacity-100" />
      <button
        type="button"
        aria-label="Add a blank page here"
        {...tip('Add a blank page here')}
        onClick={() => addBlankPage(at)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-500 text-white opacity-0 shadow transition-opacity duration-fast group-hover:opacity-100 focus-visible:opacity-100"
      >
        <PlusIcon width={14} height={14} />
      </button>
    </div>
  );
}

/** Imperative hooks for the toolbar and status bar while the reader is mounted. */
interface ReaderApi {
  goTo: (i: number) => void;
  /** To the next or previous page, or pair of pages in two-page view. */
  step: (dir: 1 | -1) => void;
  zoomTo: (z: number) => void;
  /** Zoom keeping a point on screen where it is. */
  zoomAt: (z: number, clientX: number, clientY: number) => void;
  /** The zoom "fit width" would use now (margins trimmed if they are). */
  fitWidthZoom: () => number | null;
  fit: (mode: 'width' | 'page') => void;
  /** Middle of what's visible of a page, in visible page points. */
  viewCenter: (i: number) => [number, number] | null;
  scroller: () => HTMLDivElement | null;
  /** Bring a spot on a page (visible points) into view; false while the reader is still opening. */
  reveal: (pageId: string, x: number, y: number) => boolean;
  /** Stop re-aligning to the opening spot: the view is being moved from outside. */
  release: () => void;
  pageContext: (pageId: string) => PageContext | null;
  /** The page at this height on screen, or the nearest one. */
  pageAt: (x: number, y: number) => PageContext | null;
  /** Jump to a page or a spot on it (PDF user space), noting the way back (PC). */
  jumpTo: (i: number, at?: { top: number; left: number | null }) => void;
  /** Exactly where the reader is. */
  spot: () => Spot | null;
  /** Back to a spot from `spot`. */
  restore: (spot: Spot) => void;
}

/** One per reader on screen, by document: a split screen has two. */
const apis = new Map<string, Partial<ReaderApi>>();

/** The reader showing this document, if it's on screen. */
export const readerFor = (docId: string): Partial<ReaderApi> | undefined => apis.get(docId);

/** The page at a spot on screen, in whichever reader is there. */
export function pageUnder(x: number, y: number): PageContext | null {
  for (const api of apis.values()) {
    const r = api.scroller?.()?.getBoundingClientRect();
    if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return api.pageAt?.(x, y) ?? null;
  }
  return null;
}

/** The active document's reader. */
export const readerApi = new Proxy({} as Partial<ReaderApi>, {
  get: (_, key) => apis.get(useStore.getState().activeId ?? '')?.[key as keyof ReaderApi],
});


interface PageProps {
  ref: (el: HTMLDivElement | null) => void;
  docId: string;
  page: PageRef;
  index: number;
  source: Source | undefined;
  info: PageInfo;
  zoom: number;
  tool: Tool;
  root: React.RefObject<HTMLDivElement | null>;
  numbers?: PageNumberOptions;
  watermark?: WatermarkOptions;
  count: number;
  onMenu: (e: RMouseEvent, index: number) => void;
  /** Show the add-a-blank-page line below it. */
  gapAfter: boolean;
}

/** Top-left and size of a text box being dragged out, in visible page points. */
const HOVER_COLOR = '#8b3dff';
const DEFAULT_BOX = { width: 200, height: 70 };
const MIN_DRAG_PX = 8;

const ReaderPage = memo(function ReaderPage({ ref, docId, page, index, source, info, zoom, tool, root, numbers, watermark, count, onMenu, gapAfter }: PageProps) {
  const rotation = totalRotation(info, page.rotation);
  const vp = viewport(info, rotation);
  const width = vp.width * zoom;
  const height = vp.height * zoom;
  const canvasHost = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const lifted = useStore((s) => s.markDrag === page.id);
  // The highlighter follows the words, unless Alt is held.
  const freehand = useAltKey(tool === 'highlighter');

  // Only pages near the viewport keep a rendered canvas.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), {
      root: root.current,
      rootMargin: '100% 50%',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (visible && source) return holdPage(source, page.pageIndex);
  }, [visible, source, page.pageIndex]);

  // Render (debounced while zooming; the old canvas is CSS-scaled meanwhile).
  useEffect(() => {
    const host = canvasHost.current;
    if (!host) return;
    if (!visible || !source) {
      host.replaceChildren();
      return;
    }
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    const timer = setTimeout(async () => {
      try {
        const pdfPage = await getPage(source, page.pageIndex);
        if (cancelled) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const base = vp.width * vp.height;
        const scale = Math.min(zoom * dpr, Math.sqrt(MAX_CANVAS_PIXELS / base));
        const pv = pdfPage.getViewport({ scale, rotation });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(pv.width);
        canvas.height = Math.ceil(pv.height);
        canvas.className = 'absolute inset-0 h-full w-full';
        task = pdfPage.render({ canvas, viewport: pv, annotationMode: PAGE_ANNOTATIONS });
        await task.promise;
        if (!cancelled) host.replaceChildren(canvas);
      } catch {
        /* cancelled or failed; keep whatever is shown */
      }
    }, host.childElementCount ? 140 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
    // vp is derived from info+rotation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, source, page.pageIndex, rotation, zoom, info]);

  return (
    <div
      ref={(el) => {
        boxRef.current = el;
        ref(el);
      }}
      data-index={index}
      data-reader-page={page.id}
      className="relative shrink-0 bg-white shadow-md ring-1 ring-black/10"
      style={{ width, height, zIndex: lifted ? 5 : undefined }}
      onContextMenu={(e) => onMenu(e, index)}
    >
      <Placeholder page={page} info={info} zoom={zoom} />
      <div ref={canvasHost} className="absolute inset-0" />
      {visible && <SearchHits pageId={page.id} info={info} rotation={rotation} zoom={zoom} />}
      <PageText source={source} pageIndex={page.pageIndex} rotation={rotation} zoom={zoom} visible={visible} selectable={tool === 'pointer' || (tool === 'highlighter' && !freehand)} marking={tool === 'highlighter'} />
      <PageLinks docId={docId} source={source} pageIndex={page.pageIndex} index={index} info={info} rotation={rotation} zoom={zoom} on={visible && tool === 'pointer' && !IS_PHONE} />
      {numbers && <NumberOverlay opts={numbers} index={index} count={count} width={vp.width} height={vp.height} />}
      <DrawLayer page={page} info={info} rotation={rotation} zoom={zoom} tool={tool} root={root} />
      {watermark && <WatermarkOverlay opts={watermark} width={vp.width} height={vp.height} />}
      {gapAfter && <PageGap at={index + 1} height={GAP} />}
    </div>
  );
});

const measure = document.createElement('canvas').getContext('2d')!;

/** Invisible spans for text read from a scan, each stretched to cover its line. */
function appendReadLines(host: HTMLElement, lines: HiddenLine[], vp: { convertToViewportPoint(x: number, y: number): number[]; scale: number }) {
  lines.forEach((line, n) => {
    const [ax = 0, ay = 0] = vp.convertToViewportPoint(line.x0, line.y0);
    const [bx = 0, by = 0] = vp.convertToViewportPoint(line.x1, line.y1);
    const size = line.height * vp.scale;
    const angle = Math.atan2(by - ay, bx - ax);
    const length = Math.hypot(bx - ax, by - ay);
    measure.font = `${size}px sans-serif`;
    const add = (text: string, from: number, to: number) => {
      const span = document.createElement('span');
      span.textContent = text;
      span.style.fontFamily = 'sans-serif';
      // Turned about its top-left corner, so that corner is above the baseline along the line's own up.
      span.style.left = `${ax + (bx - ax) * from + Math.sin(angle) * size * 0.8}px`;
      span.style.top = `${ay + (by - ay) * from - Math.cos(angle) * size * 0.8}px`;
      span.style.setProperty('--font-height', `${line.height}px`);
      span.style.setProperty('--scale-x', String((length * (to - from)) / Math.max(1, measure.measureText(text).width)));
      span.style.setProperty('--rotate', `${angle}rad`);
      host.append(span);
    };
    // Word by word, each over its own place, with the space up to the next.
    const words = line.words ?? [];
    if (!words.length) add(line.text, 0, 1);
    words.forEach((w, i) => {
      const next = words[i + 1];
      add(next ? `${w.text} ` : w.text, w.from, next ? next.from : w.to);
    });
    // Pieces of one row stay on one line when copied, with a tab between a table's cells (so
    // they land in columns in Excel). It fills the gap, so the selection has no holes.
    const after = lines[n + 1];
    if (after && onSameRow(line, after)) {
      const [cx = 0, cy = 0] = vp.convertToViewportPoint(after.x0, after.y0);
      const gap = Math.hypot(cx - bx, cy - by);
      add(gap > size * 1.5 ? '\t' : ' ', 1, 1);
      const span = host.lastElementChild as HTMLElement;
      span.style.setProperty('--scale-x', '1');
      span.style.width = `${gap}px`;
      span.style.overflow = 'hidden';
      span.style.pointerEvents = 'none';
    } else {
      const br = document.createElement('br');
      br.setAttribute('role', 'presentation');
      host.append(br);
    }
  });
}

/** The next line carries straight on from this one, at the same level. */
function onSameRow(a: HiddenLine, b: HiddenLine) {
  const len = Math.hypot(a.x1 - a.x0, a.y1 - a.y0) || 1;
  const [ux, uy] = [(a.x1 - a.x0) / len, (a.y1 - a.y0) / len];
  const along = (b.x0 - a.x1) * ux + (b.y0 - a.y1) * uy;
  const across = Math.abs((b.y0 - a.y1) * ux - (b.x0 - a.x1) * uy);
  return along > 0 && across < Math.min(a.height, b.height) * 0.6;
}

/**
 * The page's real text, invisible and laid exactly over it, so it can be selected and copied.
 * It's the text stored in the PDF, or what OCR read from a scan.
 */
function PageText({
  source,
  pageIndex,
  rotation,
  zoom,
  visible,
  selectable,
  marking,
}: {
  source: Source | undefined;
  pageIndex: number;
  rotation: number;
  zoom: number;
  visible: boolean;
  selectable: boolean;
  /** The highlighter marks what is selected, so the words come before the drawing layer. */
  marking: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const read = useOcrLines(source?.id, pageIndex);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    if (!visible || !source) {
      el.replaceChildren();
      return;
    }
    let cancelled = false;
    let layer: pdfjs.TextLayer | null = null;
    const timer = setTimeout(async () => {
      try {
        const pdfPage = await getPage(source, pageIndex);
        if (cancelled) return;
        const next = document.createElement('div');
        next.className = 'textLayer';
        next.style.setProperty('--total-scale-factor', String(zoom));
        next.style.setProperty('--scale-round-x', '1px');
        next.style.setProperty('--scale-round-y', '1px');
        layer = new pdfjs.TextLayer({
          textContentSource: pdfPage.streamTextContent({ includeMarkedContent: true }),
          container: next,
          viewport: pdfPage.getViewport({ scale: zoom, rotation }),
        });
        await layer.render();
        // A scan: lay what was read over the words, the way pdf.js lays real text.
        // (The layer is laid out unturned, and turned as a whole by index.css.)
        if (read) appendReadLines(next, read, pdfPage.getViewport({ scale: zoom, rotation: 0 }));
        if (!cancelled) el.replaceChildren(next);
      } catch {
        /* cancelled or failed; the page still reads fine */
      }
    }, el.childElementCount ? 140 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      layer?.cancel();
    };
  }, [visible, source, pageIndex, rotation, zoom, read]);
  // While selecting, the blank parts of the text layer count too, or the selection stops
  // updating as soon as the pointer leaves a word.
  const startSelecting = (e: RPointerEvent) => {
    if (e.button !== 0 || !(e.target instanceof Element) || !e.target.closest('.textLayer')) return;
    document.body.classList.add('selecting-text');
    const end = () => {
      document.body.classList.remove('selecting-text');
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  // A double-click takes the word without the space after it: at once, and again on release,
  // because dragging on from a double-click selects whole words.
  const trimWord = (e: RMouseEvent) => {
    if (e.button !== 0 || e.detail < 2) return;
    setTimeout(trimSelection);
    window.addEventListener('mouseup', trimSelection, { once: true });
  };
  const highlight = useStore((s) => s.highlightColor);
  const on = selectable && !IS_PHONE;
  return (
    <div
      ref={host}
      onPointerDown={startSelecting}
      onMouseDown={trimWord}
      className={cx('absolute inset-0 overflow-hidden', on && 'page-text', (!on || marking) && 'pointer-events-none', on && marking && 'marking z-10')}
      style={on && marking ? ({ '--mark': highlight } as React.CSSProperties) : undefined}
    />
  );
}

/**
 * The grid's thumbnail (if one was rendered), stretched to the page until the sharp
 * canvas is ready, so pages never flash blank. Thumbnails are at the page's own
 * rotation; the extra rotation is applied here.
 */
function Placeholder({ page, info, zoom }: { page: PageRef; info: PageInfo; zoom: number }) {
  const url = peekThumbnail(page.sourceId, page.pageIndex);
  if (!url) return null;
  const own = viewport(info, info.rotate, zoom);
  const vis = viewport(info, totalRotation(info, page.rotation), zoom);
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      className="pointer-events-none absolute max-w-none"
      style={{
        width: own.width,
        height: own.height,
        left: (vis.width - own.width) / 2,
        top: (vis.height - own.height) / 2,
        transform: page.rotation ? `rotate(${page.rotation}deg)` : undefined,
      }}
    />
  );
}

/** The outline of the mark under the pointer. */
function HoverOutline({ a }: { a: Annotation }) {
  const look = { fill: 'none', stroke: HOVER_COLOR, strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke', pointerEvents: 'none' } as const;
  if (isBoxMark(a)) {
    const [x = 0, y = 0, rx = 0, ry = 0, bx = 0, by = 0] = a.points;
    return <polygon points={`${x},${y} ${rx},${ry} ${rx + bx - x},${ry + by - y} ${bx},${by}`} {...look} />;
  }
  return <path d={pathD(a.points)} {...look} />;
}

/** A guide: drag to move it, drag it onto a ruler to remove it. */
function GuideLine({ pageId, axis, index, at }: { pageId: string; axis: 'x' | 'y'; index: number; at: number }) {
  const onDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    startGuideDrag(axis, { pageId, index });
  };
  return axis === 'x' ? (
    <div className="absolute inset-y-0 z-10 w-[7px] -translate-x-[3px] cursor-ew-resize" data-mark-ui style={{ left: at }} onPointerDown={onDown}>
      <div className="mx-auto h-full w-px bg-[#00a3c4]" />
    </div>
  ) : (
    <div className="absolute inset-x-0 z-10 h-[7px] -translate-y-[3px] cursor-ns-resize" data-mark-ui style={{ top: at }} onPointerDown={onDown}>
      <div className="mt-[3px] h-px w-full bg-[#00a3c4]" />
    </div>
  );
}

/** Marks on a page plus pointer input: drawing, text boxes, erasing and selecting. */
function DrawLayer({
  page,
  info,
  rotation,
  zoom,
  tool,
  root,
}: {
  page: PageRef;
  info: PageInfo;
  rotation: number;
  zoom: number;
  tool: Tool;
  root: React.RefObject<HTMLDivElement | null>;
}) {
  const penColor = useStore((s) => s.penColor);
  const highlightColor = useStore((s) => s.highlightColor);
  const strokeWidths = useStore((s) => s.strokeWidths);
  const shapeStyle = useStore((s) => s.shapeStyle);
  // The live stroke lives in a ref: pointer events can arrive faster than React re-renders.
  const draftRef = useRef<number[] | null>(null);
  const [draft, setDraftState] = useState<number[] | null>(null);
  const setDraft = (d: number[] | null) => {
    draftRef.current = d;
    setDraftState(d);
  };
  // A text box being dragged out, in visible page points.
  const rectRef = useRef<{ x0: number; y0: number; x1: number; y1: number; tap: boolean } | null>(null);
  const [rect, setRectState] = useState<typeof rectRef.current>(null);
  const setRect = (r: typeof rectRef.current) => {
    rectRef.current = r;
    setRectState(r);
  };
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    trackFingers();
    const cancel = () => {
      if (draftRef.current) setDraft(null);
      if (rectRef.current) setRect(null);
    };
    onSecondFinger.add(cancel);
    return () => {
      onSecondFinger.delete(cancel);
    };
  }, []);
  const sel = useStore((s) => (s.markSel?.pageId === page.id ? s.markSel : null));
  const snap = useStore((s) => (s.snap?.pageId === page.id ? s.snap : null));
  const lifted = useStore((s) => s.markDrag === page.id);
  const guides = useStore((s) => (s.rulers ? s.docs.find((d) => d.id === s.activeId)?.guides?.[page.id] : undefined));
  const [hover, setHover] = useState<string | null>(null);
  const saved = page.annotations ?? [];
  const marks = sel?.pending ? [...saved, sel.pending] : saved;
  const selected = sel && marks.find((a) => a.id === sel.id);
  const drawing = tool === 'pen' || tool === 'highlighter' || tool === 'line';
  /** Tools that drag out a box. */
  const framing = tool === 'text' || tool === 'shape';
  const vp = viewport(info, rotation);

  /** A point on this page in visible points, held inside the page. */
  const toVisible = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    return [Math.min(vp.width, Math.max(0, (e.clientX - r.left) / zoom)), Math.min(vp.height, Math.max(0, (e.clientY - r.top) / zoom))];
  };
  const toPagePdf = (e: { clientX: number; clientY: number }) => toPdfPoint(vp, ...toVisible(e));

  /** A point in visible points, also past the page's edge. */
  const toFreeVisible = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  };
  const toPdf = (e: { clientX: number; clientY: number }) => toPdfPoint(vp, ...toFreeVisible(e));

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if ((!drawing && !framing) || e.button !== 0) return;
    // A second finger: it's a scroll or a zoom, not a stroke.
    if (e.pointerType === 'touch' && fingers.size > 1) return;
    e.preventDefault();
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    if (framing) {
      const [x, y] = toVisible(e);
      // The click that closes one box doesn't open another; a drag does.
      setRect({ x0: x, y0: y, x1: x, y1: y, tap: deselectedAt.time !== e.timeStamp });
      return;
    }
    const [x, y] = toPdf(e);
    setDraft(tool === 'line' ? [x, y, x, y] : [x, y]);
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (rectRef.current) {
      const r = rectRef.current;
      let [x1, y1] = toVisible(e);
      if (tool === 'shape' && e.shiftKey) {
        // Shift makes it as wide as it is tall, staying on the page.
        const side = Math.min(Math.max(Math.abs(x1 - r.x0), Math.abs(y1 - r.y0)), x1 < r.x0 ? r.x0 : vp.width - r.x0, y1 < r.y0 ? r.y0 : vp.height - r.y0);
        x1 = r.x0 + Math.sign(x1 - r.x0 || 1) * side;
        y1 = r.y0 + Math.sign(y1 - r.y0 || 1) * side;
      }
      setRect({ ...r, x1, y1 });
      return;
    }
    const draft = draftRef.current;
    if (!draft) return;
    let [x, y] = toPdf(e);
    if (tool === 'line') {
      const [x0, y0] = draft as [number, number];
      if (e.shiftKey) {
        // Snap to 45° steps.
        const ang = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(x - x0, y - y0);
        [x, y] = [x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len];
      }
      setDraft([x0, y0, x, y]);
      return;
    }
    const lx = draft[draft.length - 2]!;
    const ly = draft[draft.length - 1]!;
    // Skip points closer than ~1.5 screen px.
    if (Math.hypot(x - lx, y - ly) * zoom < 1.5) return;
    setDraft([...draft, x, y]);
  };

  /** A shape in the box dragged out so far, to draw and to keep. */
  const shapeIn = (r: NonNullable<typeof rect>): Annotation => ({
    id: newId('a'),
    kind: 'shape',
    color: shapeStyle.color,
    width: strokeWidths.shape,
    points: boxPoints(vp, Math.min(r.x0, r.x1), Math.min(r.y0, r.y1), Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0)),
    shape: { type: shapeStyle.type, fill: shapeStyle.fill, fillOpacity: shapeStyle.fillOpacity },
  });

  const finishRect = (r: NonNullable<typeof rect>) => {
    setRect(null);
    if (tool === 'shape') {
      if (Math.abs(r.x1 - r.x0) * zoom < MIN_DRAG_PX || Math.abs(r.y1 - r.y0) * zoom < MIN_DRAG_PX) return;
      const shape = shapeIn(r);
      const s = useStore.getState();
      s.setAnnotations(page.id, (list) => [...list, shape]);
      // Selected straight away, so it can be resized before drawing the next.
      s.selectMark({ pageId: page.id, id: shape.id, editing: false, session: newId('s') });
      return;
    }
    let x = Math.min(r.x0, r.x1);
    let y = Math.min(r.y0, r.y1);
    let w = Math.abs(r.x1 - r.x0);
    let h = Math.abs(r.y1 - r.y0);
    if (w * zoom < MIN_DRAG_PX && h * zoom < MIN_DRAG_PX) {
      if (!r.tap) return;
      // A plain click: a box of the usual size, kept on the page.
      w = Math.min(DEFAULT_BOX.width, vp.width);
      h = Math.min(DEFAULT_BOX.height, vp.height);
      x = Math.min(x, vp.width - w);
      y = Math.min(y, vp.height - h);
    }
    w = Math.max(w, 28);
    h = Math.max(h, 16);
    const s = useStore.getState();
    const { font, align, color, size } = s.textStyle;
    const pending: Annotation = {
      id: newId('a'),
      kind: 'text',
      color,
      width: 0,
      points: boxPoints(vp, x, y, w, h),
      text: { text: '', font, align, size, bg: null, bgOpacity: 0 },
    };
    s.selectMark({ pageId: page.id, id: pending.id, editing: true, session: newId('s'), pending });
  };

  const onUp = () => {
    if (rectRef.current) return finishRect(rectRef.current);
    const draft = draftRef.current;
    if (!draft || !drawing) return;
    const kind = tool as StrokeTool;
    const a: Annotation = {
      id: newId('a'),
      kind,
      color: kind === 'highlighter' ? highlightColor : penColor,
      width: strokeWidths[kind],
      points: draft.map((v) => Math.round(v * 100) / 100),
    };
    setDraft(null);
    useStore.getState().setAnnotations(page.id, (list) => [...list, a]);
  };


  const pick = (e: RPointerEvent, a: Annotation) => {
    e.stopPropagation();
    e.preventDefault();
    const s = useStore.getState();
    const editing = tool === 'text';
    s.selectMark({ pageId: page.id, id: a.id, editing, session: newId('s') });
    if (!editing) startMove(e, a, page.id);
  };

  // What each tool can reach. Hit areas are wide so thin strokes are easy to catch.
  // (Marked text is clicked through `TextMarkup`, so it never gets in the way of selecting text.)
  const reachable = tool === 'eraser' ? saved : tool === 'pointer' ? saved.filter((a) => a.kind !== 'markup') : tool === 'text' ? saved.filter((a) => a.kind === 'text') : [];
  const hitProps = (a: Annotation) =>
    tool === 'eraser'
      ? // The page itself erases what's under the pointer as it moves (touch keeps the pointer
        // on the element it started on, so marks can't erase themselves on enter).
        // (the reader handles the drag; see `eraseAt`).
        { 'data-erase-id': a.id, 'data-erase-page': page.id }
      : {
          onPointerDown: (e: RPointerEvent) => e.button === 0 && pick(e, a),
          onPointerEnter: () => setHover(a.id),
          onPointerLeave: () => setHover((h) => (h === a.id ? null : h)),
          style: { cursor: tool === 'text' ? 'text' : 'move' },
        };
  const hovered = tool === 'pointer' && hover !== sel?.id ? saved.find((a) => a.id === hover) : undefined;

  const draftMark =
    draft && drawing
      ? {
          kind: tool as StrokeTool,
          color: tool === 'highlighter' ? highlightColor : penColor,
          width: strokeWidths[tool as StrokeTool],
          points: draft,
        }
      : null;

  return (
    <>
      <PageSvg
        ref={svgRef}
        info={info}
        rotation={rotation}
        className={cx('absolute inset-0 h-full w-full touch-none', !drawing && !framing && 'pointer-events-none')}
        style={{
          ...(drawing
            ? { cursor: toolCursor(tool, tool === 'highlighter' ? highlightColor : penColor, strokeWidths[tool as StrokeTool] * zoom) }
            : framing
              ? { cursor: 'crosshair' }
              : undefined),
          overflow: lifted ? 'visible' : undefined,
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          setDraft(null);
          setRect(null);
        }}
      >
        {marks.map((a) => (
          <Mark key={a.id} a={a} hideText={sel?.editing && a.id === sel.id} />
        ))}
        {reachable.map((a) => {
          if (a.kind === 'markup') {
            return quadsOf(a.points).map(({ tl, tr, bl, br }, i) => (
              <polygon key={`hit-${a.id}-${i}`} points={[tl, tr, br, bl].join(' ')} fill="transparent" pointerEvents="all" {...hitProps(a)} />
            ));
          }
          if (isBoxMark(a)) {
            const [x = 0, y = 0, rx = 0, ry = 0, bx = 0, by = 0] = a.points;
            return <polygon key={`hit-${a.id}`} points={`${x},${y} ${rx},${ry} ${rx + bx - x},${ry + by - y} ${bx},${by}`} fill="transparent" pointerEvents="all" {...hitProps(a)} />;
          }
          const { style, ...handlers } = hitProps(a);
          return (
            <path
              key={`hit-${a.id}`}
              d={pathD(a.points)}
              fill="none"
              stroke="transparent"
              strokeWidth={Math.max(a.width, 14 / zoom)}
              strokeLinecap="round"
              style={{ pointerEvents: 'stroke', ...style }}
              {...handlers}
            />
          );
        })}
        {draftMark && <MarkPath a={draftMark} />}
        {rect && tool === 'shape' && Math.abs(rect.x1 - rect.x0) > 0 && Math.abs(rect.y1 - rect.y0) > 0 && <Mark a={shapeIn(rect)} />}
        {hovered && <HoverOutline a={hovered} />}
      </PageSvg>
      {guides?.x.map((x, i) => <GuideLine key={`x${i}`} pageId={page.id} axis="x" index={i} at={x * zoom} />)}
      {guides?.y.map((y, i) => <GuideLine key={`y${i}`} pageId={page.id} axis="y" index={i} at={y * zoom} />)}
      {snap?.x.map((x) => <div key={`sx${x}`} className="pointer-events-none absolute inset-y-0 z-30 w-px bg-[#e100e1]" style={{ left: x * zoom }} />)}
      {snap?.y.map((y) => <div key={`sy${y}`} className="pointer-events-none absolute inset-x-0 z-30 h-px bg-[#e100e1]" style={{ top: y * zoom }} />)}
      {rect && tool === 'text' && (
        <div
          className="pointer-events-none absolute border border-dashed border-accent-500"
          style={{
            left: Math.min(rect.x0, rect.x1) * zoom,
            top: Math.min(rect.y0, rect.y1) * zoom,
            width: Math.abs(rect.x1 - rect.x0) * zoom,
            height: Math.abs(rect.y1 - rect.y0) * zoom,
          }}
        />
      )}
      {sel && selected && <MarkEditor key={sel.id} mark={selected} sel={sel} vp={vp} zoom={zoom} root={root} toPdf={toPagePdf} toVisible={toFreeVisible} />}
    </>
  );
}

