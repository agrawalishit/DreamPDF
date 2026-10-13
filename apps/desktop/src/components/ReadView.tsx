import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { newId, type Annotation, type PageNumberOptions, type PageRef, type Source } from '@dreampdf/engine';
import { DEFAULT_PAGE, toPdfPoint, totalRotation, viewport, type PageInfo } from '../lib/geometry';
import { getPage, getPageInfo, peekThumbnail } from '../lib/thumbnails';
import { STROKE_WIDTH, ZOOM_MAX, ZOOM_MIN, nextZoomStep, useStore, type Doc, type Tool } from '../store';
import { MarkPath, NumberOverlay, PageSvg, pathD } from './Annotations';
import { readerPlaces, readerReady } from '../lib/viewTransition';
import { cx } from './ui';

const PAD = 24; // space around and between pages (px)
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

const infoKey = (p: PageRef) => `${p.sourceId}:${p.pageIndex}`;

/** Continuous, Acrobat-style reader for one document, with drawing tools. */
export function ReadView({ doc }: { doc: Doc }) {
  const sources = useStore((s) => s.sources);
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.fit);
  const tool = useStore((s) => s.tool);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const pages = doc.pages;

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

  // ---- navigation ---------------------------------------------------------
  const goTo = useCallback((i: number) => {
    const el = scrollRef.current;
    const target = pageEls.current[i];
    if (!el || !target) return;
    // Page top sits just below the top edge; the browser clamps the last page to the bottom.
    el.scrollTop = target.offsetTop - GAP;
    useStore.getState().setReadIndex(i);
  }, []);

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
  const fitPageIndex = useRef(doc.readIndex);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !fit || !ready) return;
    const apply = () => {
      const availW = el.clientWidth - PAD * 2;
      const page = sizes[Math.min(fitPageIndex.current, sizes.length - 1)];
      const z =
        fit === 'width' || !page ? availW / maxWidth : Math.min(availW / page.width, (el.clientHeight - GAP * 2) / page.height);
      const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
      if (Math.abs(clamped - useStore.getState().zoom) > 0.001) useStore.setState({ zoom: clamped });
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
    // sizes are derived from infos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit, maxWidth, ready, infos]);

  const fitTo = useCallback((mode: 'width' | 'page') => {
    const i = useStore.getState().docs.find((d) => d.id === useStore.getState().activeId)?.readIndex ?? 0;
    fitPageIndex.current = i;
    pending.current = i;
    useStore.getState().setFit(mode);
  }, []);

  // ---- zoom keeping a point fixed ----------------------------------------
  /** Page under a viewport point plus where in that page it is, to restore after zooming. */
  const anchor = useRef<{ i: number; fx: number; fy: number; cx: number; cy: number } | null>(null);

  const setAnchor = (clientX: number, clientY: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    let best = 0;
    pageEls.current.forEach((p, i) => {
      if (p && p.getBoundingClientRect().top <= clientY) best = i;
    });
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
    setAnchor(clientX ?? box.left + box.width / 2, clientY ?? box.top + box.height / 2);
    useStore.getState().setZoom(next);
  }, []);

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
      el.scrollLeft = pl.fx * el.scrollWidth;
      return;
    }
    if (ready && pending.current !== null) goTo(pending.current);
  }, [zoom, ready, infos, goTo]);

  // Pages are in place: the zoom-in from the grid can start.
  useEffect(() => {
    if (ready) requestAnimationFrame(readerReady);
  }, [ready]);

  // Track the current page (and remember the spot) while scrolling.
  const docId = doc.id;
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
        useStore.getState().setReadIndex(current);
        const t = pageEls.current[topIdx];
        if (t) {
          readerPlaces.set(docId, {
            top: topIdx,
            fy: (el.scrollTop - t.offsetTop) / Math.max(1, t.offsetHeight),
            fx: el.scrollLeft / Math.max(1, el.scrollWidth),
            readIndex: current,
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

  // Ctrl + mouse wheel zoom (non-passive so the page itself doesn't zoom).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const z = useStore.getState().zoom;
      zoomAround(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * Math.exp(-e.deltaY * 0.0015))), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAround]);

  // ---- keyboard -------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const t = e.target as HTMLElement | null;
      if (s.dialog || s.busy || s.drag || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) return;
      const el = scrollRef.current;
      if (!el) return;
      const doc = s.docs.find((d) => d.id === s.activeId);
      const i = doc?.readIndex ?? 0;
      const last = (doc?.pages.length ?? 1) - 1;
      const handled = () => e.preventDefault();

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') (handled(), zoomAround(nextZoomStep(s.zoom, 1)));
        else if (e.key === '-') (handled(), zoomAround(nextZoomStep(s.zoom, -1)));
        else if (e.key === '0') (handled(), fitTo('page'));
        else if (e.key === '1') (handled(), zoomAround(1));
        else if (e.key === '2') (handled(), fitTo('width'));
        return;
      }
      switch (e.key) {
        case 'ArrowDown':
          handled();
          el.scrollTop += ARROW_STEP;
          break;
        case 'ArrowUp':
          handled();
          el.scrollTop -= ARROW_STEP;
          break;
        case 'ArrowRight':
          handled();
          goTo(Math.min(last, i + 1));
          break;
        case 'ArrowLeft':
          handled();
          goTo(Math.max(0, i - 1));
          break;
        case 'PageDown':
          handled();
          el.scrollTop += el.clientHeight * 0.9;
          break;
        case 'PageUp':
          handled();
          el.scrollTop -= el.clientHeight * 0.9;
          break;
        case 'Home':
          handled();
          goTo(0);
          break;
        case 'End':
          handled();
          goTo(last);
          break;
        case ' ': {
          // Space switches back to the page grid (the page just read glows there).
          handled();
          s.setView('pages');
          break;
        }
        case 'Escape':
          if (s.tool !== 'hand') s.setTool('hand');
          break;
        default: {
          const shortcut: Record<string, Tool> = { h: 'hand', p: 'pen', l: 'line', e: 'eraser' };
          const k = e.key.toLowerCase();
          if (k === 'm') s.setTool('highlighter');
          else if (shortcut[k]) s.setTool(shortcut[k]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, zoomAround, fitTo]);

  // Expose navigation to the toolbar/status bar (page box, zoom buttons).
  useEffect(() => {
    readerApi.goTo = goTo;
    readerApi.zoomTo = (z) => zoomAround(z);
    readerApi.fit = fitTo;
    return () => {
      readerApi.goTo = undefined;
      readerApi.zoomTo = undefined;
      readerApi.fit = undefined;
    };
  }, [goTo, zoomAround, fitTo]);

  // ---- hand tool: drag to pan ----------------------------------------------
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (tool !== 'hand' || e.button !== 0) return;
    const el = scrollRef.current!;
    pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    capture(el, e.pointerId);
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    if (!p) return;
    const el = scrollRef.current!;
    el.scrollLeft = p.left - (e.clientX - p.x);
    el.scrollTop = p.top - (e.clientY - p.y);
  };
  const endPan = () => (pan.current = null);

  return (
    <div
      ref={scrollRef}
      tabIndex={-1}
      className={cx('h-full overflow-auto bg-sunken outline-none', tool === 'hand' && 'cursor-grab active:cursor-grabbing')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
    >
      <div
        className={cx('mx-auto flex w-fit min-w-full flex-col items-center transition-opacity duration-300', ready ? 'opacity-100' : 'opacity-0')}
        style={{ padding: PAD, gap: GAP }}
      >
        {pages.map((p, i) => (
          <ReaderPage
            key={p.id}
            ref={(el) => {
              pageEls.current[i] = el;
            }}
            page={p}
            index={i}
            source={sources.get(p.sourceId)}
            info={infoFor(p)}
            zoom={zoom}
            tool={tool}
            root={scrollRef}
            numbers={doc.numbers}
            count={pages.length}
          />
        ))}
      </div>
    </div>
  );
}

/** Imperative hooks for the toolbar and status bar while the reader is mounted. */
export const readerApi: {
  goTo?: (i: number) => void;
  zoomTo?: (z: number) => void;
  fit?: (mode: 'width' | 'page') => void;
} = {};


interface PageProps {
  ref: (el: HTMLDivElement | null) => void;
  page: PageRef;
  index: number;
  source: Source | undefined;
  info: PageInfo;
  zoom: number;
  tool: Tool;
  root: React.RefObject<HTMLDivElement | null>;
  numbers?: PageNumberOptions;
  count: number;
}

const ReaderPage = memo(function ReaderPage({ ref, page, index, source, info, zoom, tool, root, numbers, count }: PageProps) {
  const rotation = totalRotation(info, page.rotation);
  const vp = viewport(info, rotation);
  const width = vp.width * zoom;
  const height = vp.height * zoom;
  const canvasHost = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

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
        task = pdfPage.render({ canvas, viewport: pv });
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
      className="relative shrink-0 bg-white shadow-md ring-1 ring-black/10"
      style={{ width, height }}
    >
      <Placeholder page={page} info={info} zoom={zoom} />
      <div ref={canvasHost} className="absolute inset-0" />
      {numbers && <NumberOverlay opts={numbers} index={index} count={count} width={vp.width} height={vp.height} />}
      <DrawLayer page={page} info={info} rotation={rotation} zoom={zoom} tool={tool} />
    </div>
  );
});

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

/** Marks on a page plus pointer drawing for pen / highlighter / line / eraser. */
function DrawLayer({
  page,
  info,
  rotation,
  zoom,
  tool,
}: {
  page: PageRef;
  info: PageInfo;
  rotation: number;
  zoom: number;
  tool: Tool;
}) {
  const penColor = useStore((s) => s.penColor);
  const highlightColor = useStore((s) => s.highlightColor);
  // The live stroke lives in a ref: pointer events can arrive faster than React re-renders.
  const draftRef = useRef<number[] | null>(null);
  const [draft, setDraftState] = useState<number[] | null>(null);
  const setDraft = (d: number[] | null) => {
    draftRef.current = d;
    setDraftState(d);
  };
  const svgRef = useRef<SVGSVGElement>(null);
  const marks = page.annotations ?? [];
  const drawing = tool === 'pen' || tool === 'highlighter' || tool === 'line';
  const vp = viewport(info, rotation);

  const toPdf = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    return toPdfPoint(vp, (e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom);
  };

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drawing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    capture(e.currentTarget, e.pointerId);
    const [x, y] = toPdf(e);
    setDraft(tool === 'line' ? [x, y, x, y] : [x, y]);
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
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

  const onUp = () => {
    const draft = draftRef.current;
    if (!draft || !drawing) return;
    const kind = tool as Annotation['kind'];
    const a: Annotation = {
      id: newId('a'),
      kind,
      color: kind === 'highlighter' ? highlightColor : penColor,
      width: STROKE_WIDTH[kind],
      points: draft.map((v) => Math.round(v * 100) / 100),
    };
    setDraft(null);
    useStore.getState().setAnnotations(page.id, (list) => [...list, a]);
  };

  const erase = (id: string) => useStore.getState().setAnnotations(page.id, (list) => list.filter((a) => a.id !== id));

  const draftMark =
    draft && drawing
      ? {
          kind: tool as Annotation['kind'],
          color: tool === 'highlighter' ? highlightColor : penColor,
          width: STROKE_WIDTH[tool as Annotation['kind']],
          points: draft,
        }
      : null;

  return (
    <PageSvg
      ref={svgRef}
      info={info}
      rotation={rotation}
      className={cx('absolute inset-0 h-full w-full touch-none', drawing ? 'cursor-crosshair' : 'pointer-events-none')}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDraft(null)}
    >
      {marks.map((a) => (
        <MarkPath key={a.id} a={a} />
      ))}
      {tool === 'eraser' &&
        marks.map((a) => (
          // Wide invisible hit area so thin strokes are easy to erase.
          <path
            key={`hit-${a.id}`}
            d={pathD(a.points)}
            fill="none"
            stroke="transparent"
            strokeWidth={Math.max(a.width, 14 / zoom)}
            strokeLinecap="round"
            className="cursor-pointer"
            style={{ pointerEvents: 'stroke' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              erase(a.id);
            }}
            onPointerEnter={(e) => e.buttons === 1 && erase(a.id)}
          />
        ))}
      {draftMark && <MarkPath a={draftMark} />}
    </PageSvg>
  );
}

