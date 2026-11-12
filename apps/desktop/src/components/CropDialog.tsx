import { undoHint } from './ui';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { totalRotation, viewport } from '../lib/geometry';
import { contentBounds, flatSize, release, renderPage, toUrl, type Pt } from '../lib/imaging';
import { getPageInfo } from '../lib/thumbnails';
import { applyCrop, applyRotateCrop, applyStraighten, toolPages, type CropRect } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { fitRect, useBoxSize } from './Compare';
import { ChevronLeftIcon, ChevronRightIcon, CropIcon, PerspectiveIcon, WandIcon } from './icons';
import { Button, Dialog, IconButton, Segmented, cx } from './ui';

type Mode = 'crop' | 'straighten';
type Scope = 'page' | 'selected' | 'all';
type Handle = 'tl' | 't' | 'tr' | 'r' | 'br' | 'b' | 'bl' | 'l' | 'move' | 'new' | 0 | 1 | 2 | 3;

const FULL: CropRect = [0, 0, 1, 1];
const INSET = 0.04;
const START_QUAD: Pt[] = [
  [INSET, INSET],
  [1 - INSET, INSET],
  [1 - INSET, 1 - INSET],
  [INSET, 1 - INSET],
];
/** Smallest crop, as a fraction of the page. */
const MIN = 0.04;
/** Long side of the on-screen render. */
const RENDER_PX = 1600;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mm = (pt: number) => Math.round((pt * 25.4) / 72);

/**
 * Crop pages (rectangle, lossless; same area on several pages if you like) or straighten one
 * (drag each corner to the page's real corners; it's flattened into a rectangle, as an image).
 */
export function CropDialog() {
  const doc = useActiveDoc();
  const sources = useStore((s) => s.sources);
  const selected = useStore((s) => s.selected);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const pages = useMemo(() => doc?.pages ?? [], [doc]);
  const [start] = useState(() => toolPages(doc));
  const [index, setIndex] = useState(() => Math.max(0, pages.indexOf(start[0]!)));
  const [mode, setMode] = useState<Mode>('crop');
  const [scope, setScope] = useState<Scope>(start.length > 1 ? 'selected' : 'page');
  const [rect, setRectState] = useState<CropRect>(FULL);
  /** Small turn before cropping (degrees, clockwise as seen). */
  const [turn, setTurn] = useState(0);
  const [quad, setQuadState] = useState<Pt[]>(START_QUAD);
  // Live values for pointer handlers (pointer events can outpace renders).
  const rectRef = useRef(rect);
  const quadRef = useRef(quad);
  const setRect = (r: CropRect) => setRectState((rectRef.current = r));
  const setQuad = (q: Pt[]) => setQuadState((quadRef.current = q));

  const page = pages[Math.min(index, pages.length - 1)];
  const source = page ? sources.get(page.sourceId) : undefined;
  const [img, setImg] = useState<{ url: string; ratio: number; w: number; h: number; key: string } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Render the page as it's seen (with its rotation).
  useEffect(() => {
    if (!page || !source) return;
    let alive = true;
    const key = `${source.id}:${page.pageIndex}:${page.rotation}`;
    (async () => {
      const info = await getPageInfo(source, page.pageIndex);
      const vp = viewport(info, totalRotation(info, page.rotation));
      const { canvas } = await renderPage(source, page.pageIndex, RENDER_PX / Math.max(vp.width, vp.height), page.rotation);
      const url = await toUrl(canvas, 'image/jpeg', 0.9);
      if (!alive) {
        URL.revokeObjectURL(url);
        release(canvas);
        return;
      }
      if (canvasRef.current) release(canvasRef.current);
      canvasRef.current = canvas;
      setImg((old) => {
        if (old) setTimeout(() => URL.revokeObjectURL(old.url), 500);
        return { url, ratio: vp.width / vp.height, w: vp.width, h: vp.height, key };
      });
    })().catch((e) => useStore.getState().toast('error', String(e)));
    return () => {
      alive = false;
    };
  }, [page, source]);
  useEffect(
    () => () => {
      if (canvasRef.current) release(canvasRef.current);
    },
    [],
  );

  // Each page gets its own corners when straightening.
  useEffect(() => setQuad(START_QUAD), [index]); // eslint-disable-line react-hooks/exhaustive-deps

  const stage = useBoxSize<HTMLDivElement>();
  const fit = img ? fitRect(stage, img.ratio, 28) : { w: 0, h: 0 };
  const drag = useRef<{ handle: Handle; x: number; y: number; rect: CropRect; quad: Pt[]; anchor?: Pt } | null>(null);
  const [active, setActive] = useState<Handle | null>(null);
  const [pointer, setPointer] = useState<Pt | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const toFrac = (e: { clientX: number; clientY: number }): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };

  const down = (e: PointerEvent, handle: Handle) => {
    if (e.button !== 0 || !box.current) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      box.current.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    const at = toFrac(e);
    drag.current = { handle, x: e.clientX, y: e.clientY, rect: rectRef.current, quad: quadRef.current, anchor: at };
    setActive(handle);
    if (typeof handle === 'number') setPointer(quadRef.current[handle]!);
    if (handle === 'new') setRect([at[0], at[1], at[0], at[1]]);
  };

  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const dx = (e.clientX - d.x) / r.width;
    const dy = (e.clientY - d.y) / r.height;
    const h = d.handle;
    if (typeof h === 'number') {
      const q = d.quad.map((p) => [...p] as Pt);
      q[h] = [clamp(d.quad[h]![0] + dx), clamp(d.quad[h]![1] + dy)];
      setQuad(q);
      setPointer(q[h]!);
      return;
    }
    let [l, t, rr, b] = d.rect;
    if (h === 'move') {
      const w = rr - l;
      const hh = b - t;
      l = clamp(l + dx, 0, 1 - w);
      t = clamp(t + dy, 0, 1 - hh);
      setRect([l, t, l + w, t + hh]);
      return;
    }
    if (h === 'new') {
      const [ax, ay] = d.anchor!;
      const [px, py] = toFrac(e);
      setRect([Math.min(ax, px), Math.min(ay, py), Math.max(ax, px), Math.max(ay, py)]);
      return;
    }
    if (h.includes('l')) l = clamp(l + dx, 0, rr - MIN);
    if (h.includes('r')) rr = clamp(rr + dx, l + MIN, 1);
    if (h.includes('t')) t = clamp(t + dy, 0, b - MIN);
    if (h.includes('b')) b = clamp(b + dy, t + MIN, 1);
    setRect([l, t, rr, b]);
  };

  const up = () => {
    const d = drag.current;
    drag.current = null;
    setActive(null);
    setPointer(null);
    // A click without dragging on the page doesn't make a sliver.
    if (d?.handle === 'new') {
      const [l, t, r, b] = rectRef.current;
      if (r - l < MIN || b - t < MIN) setRect(d.rect);
    }
  };

  const autoDetect = () => {
    const c = canvasRef.current;
    const found = c && contentBounds(c);
    if (found) setRect(found);
    else useStore.getState().toast('info', 'No content found to crop to.');
  };

  if (!doc || !page) return null;
  const selCount = pages.filter((p) => selected.has(p.id)).length;
  const targets =
    mode === 'straighten' || scope === 'page' ? [page] : scope === 'all' ? pages : pages.filter((p) => selected.has(p.id));
  const isFull = rect.every((v, i) => Math.abs(v - FULL[i]!) < 0.001);
  const [l, t, r, b] = rect;
  const sizeText = img
    ? mode === 'crop'
      ? `${mm((r - l) * img.w)} × ${mm((b - t) * img.h)} mm`
      : (() => {
          const s = flatSize(quad.map(([x, y]) => [x * img.w, y * img.h] as Pt));
          return `${mm(s.w)} × ${mm(s.h)} mm`;
        })()
    : '';

  const apply = async (next: boolean) => {
    const ok =
      mode === 'straighten'
        ? await applyStraighten(page, quad)
        : turn
          ? await applyRotateCrop(targets, rect, turn)
          : await applyCrop(targets, rect);
    if (ok) setTurn(0);
    if (!ok) return;
    if (next && index < pages.length - 1) setIndex(index + 1);
    else close();
  };

  const pts = quad.map(([x, y]) => `${x * fit.w},${y * fit.h}`).join(' ');
  const hole =
    mode === 'crop'
      ? `M${l * fit.w} ${t * fit.h}H${r * fit.w}V${b * fit.h}H${l * fit.w}Z`
      : `M${quad.map(([x, y]) => `${x * fit.w} ${y * fit.h}`).join('L')}Z`;

  return (
    <Dialog
      title="Crop & straighten"
      width="max-w-[min(94vw,1500px)]"
      onClose={close}
      footer={
        <>
          <p className="mr-auto self-center text-xs text-ink-faint">
            {mode === 'crop'
              ? turn
                ? `Lossless: text stays sharp and selectable. Corners the turn uncovers become white. ${undoHint()}`
                : `Lossless: text stays sharp and selectable. ${undoHint()}`
              : `The page becomes an image (its text can’t be selected). ${undoHint()}`}
          </p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          {mode === 'straighten' && index < pages.length - 1 && (
            <Button variant="outline" onClick={() => apply(true)} title="Straighten this page and go to the next one">
              Apply &amp; next page
            </Button>
          )}
          <Button variant="primary" disabled={!img || (mode === 'crop' && ((isFull && !turn) || targets.length === 0))} onClick={() => apply(false)}>
            {mode === 'crop' ? <CropIcon width={15} height={15} /> : <PerspectiveIcon width={15} height={15} />}
            {mode === 'crop' ? (targets.length > 1 ? `Crop ${targets.length} pages` : 'Crop page') : 'Straighten page'}
          </Button>
        </>
      }
    >
      <div className="flex h-[calc(94vh-140px)] min-h-[440px] flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Segmented<Mode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'crop', label: <><CropIcon width={14} height={14} /> Crop</> },
              { value: 'straighten', label: <><PerspectiveIcon width={14} height={14} /> Straighten</> },
            ]}
          />
          {mode === 'crop' ? (
            <>
              <Button onClick={autoDetect} title="Crop to the content, trimming empty margins">
                <WandIcon width={15} height={15} className="text-teal-500" /> Trim margins
              </Button>
              <Button
                disabled={isFull && !turn}
                onClick={() => {
                  setRect(FULL);
                  setTurn(0);
                }}
              >
                Reset
              </Button>
              <span className="mx-1 h-5 w-px bg-line-strong" />
              <label className="flex items-center gap-2 text-xs text-ink-muted" title="Turn the page a little to straighten it (lossless)">
                Rotate
                <input
                  type="range"
                  min={-150}
                  max={150}
                  value={Math.round(turn * 10)}
                  onChange={(e) => setTurn(Number(e.target.value) / 10)}
                  onDoubleClick={() => setTurn(0)}
                  className="w-36 accent-accent-600"
                  aria-label="Rotate by a small angle"
                />
                <input
                  type="number"
                  step={0.1}
                  min={-15}
                  max={15}
                  value={turn}
                  onChange={(e) => setTurn(Math.max(-15, Math.min(15, Number(e.target.value) || 0)))}
                  className="h-7 w-16 rounded-md border border-line-strong bg-canvas px-1.5 text-xs text-ink tabular-nums"
                  aria-label="Angle in degrees"
                />
                °
              </label>
            </>
          ) : (
            <Button onClick={() => setQuad(START_QUAD)}>Reset corners</Button>
          )}
          <span className="flex-1" />
          <IconButton label="Previous page" disabled={index <= 0} onClick={() => setIndex(index - 1)}>
            <ChevronLeftIcon width={15} height={15} />
          </IconButton>
          <span className="min-w-20 text-center text-xs text-ink-muted tabular-nums">
            Page {index + 1} of {pages.length}
          </span>
          <IconButton label="Next page" disabled={index >= pages.length - 1} onClick={() => setIndex(index + 1)}>
            <ChevronRightIcon width={15} height={15} />
          </IconButton>
        </div>

        <div ref={stage.ref} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-sunken">
          {img && fit.w > 0 ? (
            <div
              ref={box}
              className={cx('relative touch-none select-none', mode === 'crop' && 'cursor-crosshair')}
              style={{ width: fit.w, height: fit.h }}
              onPointerDown={(e) => mode === 'crop' && down(e, 'new')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <div className="absolute inset-0 overflow-hidden bg-white shadow-md ring-1 ring-black/10">
                <img
                  key={img.key}
                  src={img.url}
                  alt=""
                  draggable={false}
                  className="anim-fade absolute inset-0 h-full w-full"
                  style={mode === 'crop' && turn ? { transform: `rotate(${turn}deg)` } : undefined}
                />
                {/* Level lines to line the page up against while turning it. */}
                {mode === 'crop' && turn !== 0 && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundImage: 'linear-gradient(to right, rgb(59 130 246 / 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgb(59 130 246 / 0.35) 1px, transparent 1px)',
                      backgroundSize: '40px 40px',
                    }}
                  />
                )}
              </div>
              <svg className="pointer-events-none absolute inset-0 overflow-visible" width={fit.w} height={fit.h}>
                <path d={`M0 0H${fit.w}V${fit.h}H0Z${hole}`} fill="rgba(0,0,0,0.5)" fillRule="evenodd" />
                {mode === 'crop' ? (
                  <g stroke="white" strokeOpacity={0.35} strokeWidth={1}>
                    {[1, 2].map((k) => (
                      <line key={`v${k}`} x1={(l + ((r - l) * k) / 3) * fit.w} x2={(l + ((r - l) * k) / 3) * fit.w} y1={t * fit.h} y2={b * fit.h} />
                    ))}
                    {[1, 2].map((k) => (
                      <line key={`h${k}`} y1={(t + ((b - t) * k) / 3) * fit.h} y2={(t + ((b - t) * k) / 3) * fit.h} x1={l * fit.w} x2={r * fit.w} />
                    ))}
                  </g>
                ) : (
                  <polygon points={pts} fill="none" stroke="var(--color-accent-500)" strokeWidth={2} strokeLinejoin="round" />
                )}
              </svg>

              {mode === 'crop' ? (
                <>
                  <div
                    className="absolute cursor-move border-2 border-accent-500 shadow-[0_0_0_1px_rgba(255,255,255,0.6)]"
                    style={{ left: l * fit.w, top: t * fit.h, width: (r - l) * fit.w, height: (b - t) * fit.h }}
                    onPointerDown={(e) => down(e, 'move')}
                  />
                  {(['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'] as const).map((h) => {
                    const x = h.includes('l') ? l : h.includes('r') ? r : (l + r) / 2;
                    const y = h.includes('t') ? t : h.includes('b') ? b : (t + b) / 2;
                    const corner = h.length === 2;
                    const horizontal = h === 't' || h === 'b';
                    const cursor = { tl: 'nwse', br: 'nwse', tr: 'nesw', bl: 'nesw', t: 'ns', b: 'ns', l: 'ew', r: 'ew' }[h];
                    return (
                      <span
                        key={h}
                        role="slider"
                        aria-label={`Crop edge ${h}`}
                        className={cx(
                          'absolute z-[2] -translate-x-1/2 -translate-y-1/2 rounded-sm bg-white shadow ring-2 ring-accent-500 transition-transform duration-100',
                          active === h && 'scale-125',
                        )}
                        style={{
                          left: x * fit.w,
                          top: y * fit.h,
                          width: corner ? 14 : horizontal ? 22 : 7,
                          height: corner ? 14 : horizontal ? 7 : 22,
                          cursor: `${cursor}-resize`,
                        }}
                        onPointerDown={(e) => down(e, h)}
                      />
                    );
                  })}
                </>
              ) : (
                quad.map(([x, y], k) => (
                  <span
                    key={k}
                    role="slider"
                    aria-label={['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'][k] + ' corner'}
                    className={cx(
                      'absolute z-[2] h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-accent-500 shadow-lg transition-transform duration-100 active:cursor-grabbing',
                      active === k && 'scale-125',
                    )}
                    style={{ left: x * fit.w, top: y * fit.h }}
                    onPointerDown={(e) => down(e, k as Handle)}
                  />
                ))
              )}

              {/* Magnifier while placing a corner precisely. */}
              {pointer && typeof active === 'number' && (
                <div
                  className="pointer-events-none absolute z-[3] h-32 w-32 overflow-hidden rounded-full border-2 border-white bg-white shadow-2xl ring-2 ring-accent-500"
                  style={{
                    left: pointer[0] < 0.5 ? fit.w - 140 : 12,
                    top: pointer[1] < 0.5 ? fit.h - 140 : 12,
                    backgroundImage: `url(${img.url})`,
                    backgroundSize: `${fit.w * 4}px ${fit.h * 4}px`,
                    backgroundPosition: `${64 - pointer[0] * fit.w * 4}px ${64 - pointer[1] * fit.h * 4}px`,
                    backgroundRepeat: 'no-repeat',
                  }}
                >
                  <span className="absolute top-1/2 left-0 h-px w-full bg-accent-500" />
                  <span className="absolute top-0 left-1/2 h-full w-px bg-accent-500" />
                </div>
              )}
            </div>
          ) : (
            <div className="h-3/4 w-1/2 animate-pulse rounded bg-elevated" />
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-ink-muted">
          {mode === 'crop' ? (
            <>
              <span>Apply to</span>
              <Segmented<Scope>
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'page', label: `This page` },
                  ...(selCount > 1 ? [{ value: 'selected' as const, label: `Selected (${selCount})` }] : []),
                  { value: 'all', label: `All ${pages.length} pages` },
                ]}
              />
              <span className="text-ink-faint">{scope !== 'page' && 'Same area of each page.'}</span>
            </>
          ) : (
            <span className="text-ink-faint">
              Drag each corner onto a corner of the paper. Everything inside is stretched into a straight, rectangular page.
            </span>
          )}
          <span className="flex-1" />
          {sizeText && <span className="tabular-nums">{mode === 'crop' ? 'New size' : 'Output'}: {sizeText}</span>}
        </div>
      </div>
    </Dialog>
  );
}
