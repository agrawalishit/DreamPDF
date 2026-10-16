import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cx } from './ui';

/** Size of `el`'s content box (live). */
export function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/** Largest w x h with aspect `ratio` (w / h) that fits in `box` minus `pad` on each side. */
export function fitRect(box: { w: number; h: number }, ratio: number, pad = 12) {
  const bw = Math.max(1, box.w - 2 * pad);
  const bh = Math.max(1, box.h - 2 * pad);
  return bw / bh > ratio ? { w: bh * ratio, h: bh } : { w: bw, h: bw / ratio };
}

/**
 * Before/after view of a page: the "after" image covers the right side of a draggable divider.
 * `zoom` > 1 shows it larger in a scrollable box (drag the image to pan).
 */
export function Compare({
  before,
  after,
  ratio,
  zoom = 1,
  busy,
  labels = ['Before', 'After'],
  footer,
}: {
  before: string | null;
  after: string | null;
  /** width / height of the page */
  ratio: number;
  zoom?: number;
  busy?: boolean;
  labels?: [string, string];
  footer?: ReactNode;
}) {
  const box = useBoxSize<HTMLDivElement>();
  const [pos, setPos] = useState(0.5);
  const wrap = useRef<HTMLDivElement>(null);
  const mode = useRef<'split' | 'pan' | null>(null);
  const pan = useRef({ x: 0, y: 0, sl: 0, st: 0 });
  const fit = fitRect(box, ratio);
  const w = fit.w * zoom;
  const h = fit.h * zoom;

  const setFrom = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (r) setPos(Math.min(1, Math.max(0, (clientX - r.left) / r.width)));
  };
  const down = (e: PointerEvent, m: 'split' | 'pan') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    mode.current = m;
    e.currentTarget.setPointerCapture(e.pointerId);
    const sc = box.ref.current!;
    pan.current = { x: e.clientX, y: e.clientY, sl: sc.scrollLeft, st: sc.scrollTop };
    if (m === 'split') setFrom(e.clientX);
  };
  const move = (e: PointerEvent) => {
    if (mode.current === 'split') setFrom(e.clientX);
    else if (mode.current === 'pan') {
      const sc = box.ref.current!;
      sc.scrollLeft = pan.current.sl - (e.clientX - pan.current.x);
      sc.scrollTop = pan.current.st - (e.clientY - pan.current.y);
    }
  };
  const up = () => (mode.current = null);

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-sunken">
      <div ref={box.ref} className="relative min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full min-w-full place-items-center p-3" style={{ width: zoom > 1 ? w + 24 : undefined }}>
          {before && w > 0 ? (
            <div
              ref={wrap}
              className={cx('relative bg-white shadow-md ring-1 ring-black/10 select-none', zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize')}
              style={{ width: w, height: h }}
              onPointerDown={(e) => down(e, zoom > 1 ? 'pan' : 'split')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <img src={before} alt="" draggable={false} className="absolute inset-0 h-full w-full" />
              {after && (
                <img
                  src={after}
                  alt=""
                  draggable={false}
                  className="absolute inset-0 h-full w-full"
                  style={{ clipPath: `inset(0 0 0 ${pos * 100}%)` }}
                />
              )}
              {after && (
                <div
                  className="absolute top-0 bottom-0 z-[1] w-6 -translate-x-1/2 cursor-ew-resize"
                  style={{ left: `${pos * 100}%` }}
                  onPointerDown={(e) => down(e, 'split')}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                  role="slider"
                  aria-label="Before / after divider"
                  aria-valuenow={Math.round(pos * 100)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, p - 0.05));
                    if (e.key === 'ArrowRight') setPos((p) => Math.min(1, p + 0.05));
                  }}
                >
                  <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent-500 shadow-[0_0_0_1px_rgba(255,255,255,0.7)]" />
                  <span className="absolute top-1/2 left-1/2 grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-accent-600 text-white shadow-lg ring-2 ring-white">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m9 6-6 6 6 6M15 6l6 6-6 6" />
                    </svg>
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="animate-pulse rounded bg-elevated" style={{ width: fit.w || 200, height: fit.h || 280 }} />
          )}
        </div>
      </div>
      {after && (
        <>
          <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 text-xs font-medium text-white">
            {labels[0]}
          </span>
          <span className="pointer-events-none absolute top-2.5 right-2.5 rounded-md bg-accent-600 px-2 py-0.5 text-xs font-medium text-white">
            {labels[1]}
          </span>
        </>
      )}
      {busy && (
        <div className="pointer-events-none absolute right-3 bottom-3 flex items-center gap-2 rounded-md bg-black/70 px-2.5 py-1 text-xs text-white">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" /> Updating preview…
        </div>
      )}
      {footer}
    </div>
  );
}
