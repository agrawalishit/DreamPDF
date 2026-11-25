import { useEffect, useLayoutEffect, useRef, type PointerEvent as RPointerEvent } from 'react';
import { useStore } from '../store';
import { readerApi } from './ReadView';
import { tip } from './parts/tip';

const THICKNESS = 20;
const PT_PER_CM = 72 / 2.54;

type Axis = 'x' | 'y';

/** Remove a guide from a page's list. */
const without = (list: number[], i: number) => list.filter((_, k) => k !== i);

/**
 * Drag a guide. `from` is an existing guide, otherwise one is made under the pointer. It
 * lives on whichever page the pointer is at, and is gone if let go over a ruler.
 */
export function startGuideDrag(axis: Axis, from?: { pageId: string; index: number }) {
  const { setGuides } = useStore.getState();
  const rulerRect = () => readerApi.scroller?.()?.getBoundingClientRect();
  let cur = from ?? null;

  const take = () => {
    if (!cur) return;
    const { pageId, index } = cur;
    setGuides(pageId, (g) => ({ ...g, [axis]: without(g[axis], index) }));
    cur = null;
  };
  const onMove = (e: PointerEvent) => {
    const page = readerApi.pageAt?.(e.clientX, e.clientY);
    if (!page) return;
    const [x, y] = page.toVisible(e);
    const size = axis === 'x' ? page.vp.width : page.vp.height;
    const at = Math.min(size, Math.max(0, axis === 'x' ? x : y));
    const place = (list: number[], index: number) => list.map((v, k) => (k === index ? at : v));
    if (cur?.pageId === page.pageId) {
      const { index } = cur;
      setGuides(page.pageId, (g) => ({ ...g, [axis]: place(g[axis], index) }));
      return;
    }
    take();
    let index = 0;
    setGuides(page.pageId, (g) => {
      index = g[axis].length;
      return { ...g, [axis]: [...g[axis], at] };
    });
    cur = { pageId: page.pageId, index };
  };
  const onUp = (e: PointerEvent) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    const r = rulerRect();
    if (r && (axis === 'x' ? e.clientX < r.left : e.clientY < r.top)) take();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

/** Tick spacing in cm for this many pixels per cm: labelled, then the smallest shown. */
function ticksFor(perCm: number): { label: number; minor: number } {
  if (perCm >= 60) return { label: 1, minor: 0.1 };
  if (perCm >= 24) return { label: 1, minor: 0.5 };
  if (perCm >= 10) return { label: 5, minor: 1 };
  return { label: 10, minor: 5 };
}

function draw(canvas: HTMLCanvasElement, axis: Axis, zoom: number, origin: number, length: number) {
  const box = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const style = getComputedStyle(canvas);
  const along = axis === 'x' ? box.width : box.height;

  // The page's own stretch is lighter, so its edges read at a glance.
  ctx.fillStyle = style.borderColor;
  const [from, to] = [Math.max(0, origin), Math.min(along, origin + length)];
  if (to > from) {
    if (axis === 'x') ctx.fillRect(from, 0, to - from, THICKNESS);
    else ctx.fillRect(0, from, THICKNESS, to - from);
  }

  const perCm = zoom * PT_PER_CM;
  const { label, minor } = ticksFor(perCm);
  ctx.strokeStyle = ctx.fillStyle = style.color;
  ctx.lineWidth = 1;
  ctx.font = `10px ${style.fontFamily}`;
  ctx.textBaseline = 'top';
  const first = Math.ceil(-origin / (perCm * minor));
  const last = Math.floor((along - origin) / (perCm * minor));
  ctx.beginPath();
  for (let i = first; i <= last; i++) {
    const cm = Math.round(i * minor * 10) / 10;
    const p = Math.round(origin + cm * perCm) + 0.5;
    const labelled = Number.isInteger(cm / label);
    const half = Number.isInteger(cm);
    const tick = labelled ? THICKNESS : half ? 9 : 5;
    if (axis === 'x') {
      ctx.moveTo(p, THICKNESS);
      ctx.lineTo(p, THICKNESS - tick);
    } else {
      ctx.moveTo(THICKNESS, p);
      ctx.lineTo(THICKNESS - tick, p);
    }
    if (labelled) {
      if (axis === 'x') ctx.fillText(String(cm), p + 3, 2);
      else {
        ctx.save();
        ctx.translate(2, p + 3);
        ctx.rotate(Math.PI / 2);
        ctx.fillText(String(cm), 0, -10);
        ctx.restore();
      }
    }
  }
  ctx.stroke();
}

/** Rulers in cm along the reader, from the top-left of the page being read. */
export function Rulers({ root, zoom, readIndex }: { root: React.RefObject<HTMLDivElement | null>; zoom: number; readIndex: number }) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const pages = useStore((s) => s.docs.find((d) => d.id === s.activeId)?.pages);

  const paint = useRef(() => {});
  paint.current = () => {
    const scroller = root.current;
    const page = pages?.[readIndex];
    const ctx = page && readerApi.pageContext?.(page.id);
    if (!scroller || !ctx || !top.current || !left.current) return;
    const r = scroller.getBoundingClientRect();
    const [x, y] = ctx.toClient(0, 0);
    draw(top.current, 'x', zoom, x - r.left, ctx.vp.width * zoom);
    draw(left.current, 'y', zoom, y - r.top, ctx.vp.height * zoom);
  };

  useLayoutEffect(() => paint.current());
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let raf = 0;
    const later = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => paint.current());
    };
    el.addEventListener('scroll', later, { passive: true });
    const ro = new ResizeObserver(later);
    ro.observe(el);
    // Page sizes can arrive after the first paint, and pdf.js doesn't say when layout settles.
    later();
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', later);
      ro.disconnect();
    };
  }, [root]);

  const press = (axis: Axis) => (e: RPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startGuideDrag(axis);
  };

  const bar = 'h-full w-full touch-none border-line bg-panel text-ink-muted';
  return (
    <>
      <div className="border-r border-b border-line bg-panel" />
      <canvas ref={top} data-mark-ui {...tip('Drag down for a guide')} aria-hidden className={`${bar} cursor-ns-resize border-b`} onPointerDown={press('y')} />
      <canvas ref={left} data-mark-ui {...tip('Drag right for a guide')} aria-hidden className={`${bar} cursor-ew-resize border-r`} onPointerDown={press('x')} />
    </>
  );
}
