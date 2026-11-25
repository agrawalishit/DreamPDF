import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { IS_PHONE } from '../lib/phone';
import { createPortal } from 'react-dom';
import {
  TEXT_CSS_FEATURES,
  TEXT_FONTS,
  TEXT_LINE_HEIGHT,
  TEXT_MAX_SIZE,
  TEXT_MIN_SIZE,
  boxFrame,
  layoutTextBox,
  newId,
  textBoxHeightFor,
  textPadding,
  type Annotation,
  type MarkOutline,
  type TextAlign,
  type TextContent,
} from '@dreampdf/engine';
import { toPdfPoint, type Viewport } from '../lib/geometry';
import { boxPlace, isBoxMark, placeCorners, project as projectPoint, snapAxis, snapTargets, visibleBounds, type BoxPlace, type SnapTargets } from '../lib/snap';
import { fontFamilyOf, useTextFontsReady } from '../lib/textFonts';
import { STROKE_RANGE, TEXT_BG_OPACITY, getActiveDoc, useStore, type MarkSelection } from '../store';
import { ColorPicker, NO_COLOR } from './ColorPicker';
import { AlignCenterIcon, AlignLeftIcon, AlignRightIcon, ChevronDownIcon, CropIcon, LockIcon, MinusIcon, OutlineIcon, PlusIcon, PositionIcon, RotateRightIcon, UnlockIcon } from './icons';
import { pageUnder, readerApi, type PageContext } from './ReadView';
import { Divider, cx, useDismiss } from './ui';
import { tip } from './parts/tip';

/** Smallest box side, in points. */
const MIN_SIDE = 12;
/** A press has to move this far (px) to count as a drag, so clicks leave no undo step. */
const DRAG_PX = 3;
/** Marks snap within this many screen pixels. */
const SNAP_PX = 6;
/** Within this many degrees of a multiple of 45, a turning box settles on it. */
const SNAP_ANGLE = 2;
/** Dragging this close (px) to the reader's top or bottom scrolls it, this fast at most (px per frame). */
const SCROLL_EDGE = 44;
const SCROLL_SPEED = 16;
const CM_TO_PT = 72 / 2.54;
const MAX_OUTLINE = 20;

type ClientPoint = { clientX: number; clientY: number };
type ToPdf = (e: ClientPoint) => [number, number];
type PageSnap = Pick<PageContext, 'pageId' | 'vp'>;

const round = (v: number) => Math.round(v * 100) / 100;


/** The three corners of an upright box given in visible page points. */
export function boxPoints(vp: Viewport, x: number, y: number, w: number, h: number): number[] {
  return [...toPdfPoint(vp, x, y), ...toPdfPoint(vp, x + w, y), ...toPdfPoint(vp, x, y + h)].map(round);
}

/** When a press outside last closed a selection (the event's timestamp). */
export const deselectedAt = { time: -1 };

/** Follow the pointer until release. Window listeners, so nothing unmounting can end it. */
function follow(onMove: (e: PointerEvent) => void, onEnd?: () => void) {
  const end = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd?.();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/** A press that may become a drag; each drag is one undo step. */
function drag(start: ClientPoint, onDrag: (e: PointerEvent, merge: string) => void, onEnd?: () => void) {
  const merge = newId('drag');
  let moved = false;
  follow((e) => {
    moved ||= Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= DRAG_PX;
    if (moved) onDrag(e, merge);
  }, onEnd);
}

const setPoints = (points: number[], merge: string) => useStore.getState().updateMark((a) => ({ ...a, points: points.map(round) }), merge);

/** What a mark on this page lines up with while it's dragged. */
function targetsOn(pageId: string, markId: string, vp: Viewport): SnapTargets {
  const { rulers } = useStore.getState();
  const doc = getActiveDoc();
  const others = doc?.pages.find((p) => p.id === pageId)?.annotations?.filter((a) => a.id !== markId) ?? [];
  return snapTargets(vp, others, rulers ? doc?.guides?.[pageId] : undefined);
}

/** A point given in one page's visible points, as coordinates of the same screen spot on another. */
function onOtherPage(from: PageContext, to: PageContext, x: number, y: number): [number, number] {
  const [clientX, clientY] = from.toClient(x, y);
  return to.toVisible({ clientX, clientY });
}

/** The same place on screen, in another page's PDF space. */
function pointsOnPage(points: number[], from: PageContext, to: PageContext): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [x, y] = projectPoint(from.vp, points[i]!, points[i + 1]!);
    out.push(...toPdfPoint(to.vp, ...onOtherPage(from, to, x, y)));
  }
  return out;
}

/** Shift points by an amount given in visible page points. */
function shifted(points: number[], vp: Viewport, dx: number, dy: number): number[] {
  const [ox, oy] = toPdfPoint(vp, 0, 0);
  const [px, py] = toPdfPoint(vp, dx, dy);
  return points.map((v, i) => v + (i % 2 ? py - oy : px - ox));
}

/**
 * Drag the selected mark: it snaps (Ctrl turns that off), Shift holds it to one axis, the
 * reader scrolls at its edges, and the mark changes page as its centre crosses onto another.
 */
export function startMove(start: ClientPoint, mark: Annotation, pageId: string) {
  let page = readerApi.pageContext?.(pageId);
  let scroller = readerApi.scroller?.();
  if (!page || !scroller) return;
  const store = useStore.getState;
  const merge = newId('drag');
  let base = mark.points;
  let [sx, sy] = page.toVisible(start);
  let targets = targetsOn(pageId, mark.id, page.vp);
  let last: PointerEvent | null = null;
  let frame = 0;

  const moveTo = (e: PointerEvent) => {
    const cur = page!;
    const [x, y] = cur.toVisible(e);
    let [dx, dy] = [x - sx, y - sy];
    const held = !e.shiftKey ? null : Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    if (held === 'x') dy = 0;
    if (held === 'y') dx = 0;
    const b = visibleBounds({ kind: mark.kind, points: base }, cur.vp);
    const lines = { x: [] as number[], y: [] as number[] };
    if (!e.ctrlKey) {
      const reach = SNAP_PX / store().zoom;
      if (held !== 'y') {
        const s = snapAxis([b.x0 + dx, (b.x0 + b.x1) / 2 + dx, b.x1 + dx], targets.xs, reach);
        dx += s.delta;
        lines.x = s.lines;
      }
      if (held !== 'x') {
        const s = snapAxis([b.y0 + dy, (b.y0 + b.y1) / 2 + dy, b.y1 + dy], targets.ys, reach);
        dy += s.delta;
        lines.y = s.lines;
      }
    }
    const points = shifted(base, cur.vp, dx, dy);
    const [cx, cy] = cur.toClient((b.x0 + b.x1) / 2 + dx, (b.y0 + b.y1) / 2 + dy);
    // In a split screen the other file's reader takes it too.
    const over = pageUnder(cx, cy) ?? readerApi.pageAt?.(cx, cy);
    if (over && over.pageId !== cur.pageId && !store().markSel?.pending) {
      base = pointsOnPage(base, cur, over);
      [sx, sy] = onOtherPage(cur, over, sx, sy);
      store().moveMark(over.pageId, pointsOnPage(points, cur, over).map(round), merge, over.docId);
      page = over;
      scroller = readerApi.scroller?.() ?? scroller;
      targets = targetsOn(over.pageId, mark.id, over.vp);
      useStore.setState({ markDrag: over.pageId, snap: null });
      return;
    }
    useStore.setState({ snap: lines.x.length || lines.y.length ? { pageId: cur.pageId, ...lines } : null });
    setPoints(points, merge);
  };

  const scroll = () => {
    frame = requestAnimationFrame(scroll);
    if (!last || !scroller) return;
    const r = scroller.getBoundingClientRect();
    const near = Math.max(r.top + SCROLL_EDGE - last.clientY, 0) - Math.max(last.clientY - r.bottom + SCROLL_EDGE, 0);
    if (near === 0) return;
    const before = scroller.scrollTop;
    scroller.scrollTop -= Math.sign(near) * Math.ceil((Math.min(Math.abs(near), SCROLL_EDGE) / SCROLL_EDGE) * SCROLL_SPEED);
    if (scroller.scrollTop !== before) moveTo(last);
  };

  follow(
    (e) => {
      if (!last && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < DRAG_PX) return;
      if (!last) {
        useStore.setState({ markDrag: page!.pageId });
        frame = requestAnimationFrame(scroll);
      }
      last = e;
      moveTo(e);
    },
    () => {
      cancelAnimationFrame(frame);
      useStore.setState({ snap: null, markDrag: null });
      if (last) keepOnPage(mark.kind, page!, merge);
    },
  );
}

/** A mark let go with its centre off the page comes back until its centre is on it. */
function keepOnPage(kind: Annotation['kind'], page: PageContext, merge: string) {
  const sel = useStore.getState().markSel;
  const doc = getActiveDoc();
  const current = sel?.pending ?? doc?.pages.find((p) => p.id === page.pageId)?.annotations?.find((a) => a.id === sel?.id);
  if (!current) return;
  const b = visibleBounds({ kind, points: current.points }, page.vp);
  const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const dx = Math.min(page.vp.width, Math.max(0, cx)) - cx;
  const dy = Math.min(page.vp.height, Math.max(0, cy)) - cy;
  if (dx || dy) setPoints(shifted(current.points, page.vp, dx, dy), merge);
}

/** Turn a box about its centre by dragging its rotate handle. */
function startRotate(start: ClientPoint, mark: Annotation, vp: Viewport, toVisible: (p: ClientPoint) => [number, number]) {
  const place = boxPlace(mark.points, vp);
  const angleTo = (p: ClientPoint) => {
    const [x, y] = toVisible(p);
    return Math.atan2(y - place.cy, x - place.cx);
  };
  const from = angleTo(start);
  drag(start, (e, merge) => {
    let deg = ((place.angle + angleTo(e) - from) * 180) / Math.PI;
    const near = Math.round(deg / 45) * 45;
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    else if (Math.abs(deg - near) < SNAP_ANGLE) deg = near;
    setPoints(pointsOfPlace({ ...place, angle: (deg * Math.PI) / 180 }, vp), merge);
  });
}

const pointsOfPlace = (place: BoxPlace, vp: Viewport) => placeCorners(place).flatMap(([x, y]) => toPdfPoint(vp, x, y));

/** Text scales with its box: by the smaller change, so it still fits the same way. */
function scaledText(mark: Annotation, width: number, height: number) {
  if (mark.kind !== 'text') return mark.text;
  const f = boxFrame(mark.points);
  const shown = layoutTextBox(mark.text!, f.width, f.height).size;
  const size = Math.round(shown * Math.min(width / f.width, height / f.height) * 10) / 10;
  return { ...mark.text!, size: Math.min(TEXT_MAX_SIZE, Math.max(TEXT_MIN_SIZE, size)) };
}

/** Drag a handle of a box. `hx`/`hy`: which edge, 0 or 1; 0.5 for a side handle's free axis. */
function startBoxResize(start: ClientPoint, mark: Annotation, hx: number, hy: number, keepShape: boolean, toPdf: ToPdf, page: PageSnap) {
  const f = boxFrame(mark.points);
  const targets = targetsOn(page.pageId, mark.id, page.vp);
  const seen = (dx: number, dy: number): [number, number] => {
    const [ox, oy] = projectPoint(page.vp, 0, 0);
    const [x, y] = projectPoint(page.vp, dx, dy);
    return [x - ox, y - oy];
  };
  /** The screen axis a box edge direction lies on, if the box is upright. */
  const axisOf = ([x, y]: [number, number]) => (Math.abs(Math.abs(x) - 1) < 1e-3 ? { key: 0 as const, sign: Math.sign(x) } : Math.abs(Math.abs(y) - 1) < 1e-3 ? { key: 1 as const, sign: Math.sign(y) } : null);
  const uAxis = axisOf(seen(f.ux, f.uy));
  const vAxis = axisOf(seen(f.vx, f.vy));
  const corner = (a: number, b: number): [number, number] => [f.x + f.ux * a * f.width + f.vx * b * f.height, f.y + f.uy * a * f.width + f.vy * b * f.height];
  const [ax, ay] = corner(hx === 0.5 ? 0 : 1 - hx, hy === 0.5 ? 0 : 1 - hy);
  drag(start, (e, merge) => {
    const [px, py] = toPdf(e);
    const du = (px - ax) * f.ux + (py - ay) * f.uy;
    const dv = (px - ax) * f.vx + (py - ay) * f.vy;
    let w = hx === 0.5 ? f.width : Math.max(MIN_SIDE, hx ? du : -du);
    let h = hy === 0.5 ? f.height : Math.max(MIN_SIDE, hy ? dv : -dv);
    // Shift keeps a drawn shape's proportions.
    const keep = keepShape || (e.shiftKey && mark.kind === 'shape' && hx !== 0.5 && hy !== 0.5);
    if (keep) {
      const k = Math.max(w / f.width, h / f.height);
      w = f.width * k;
      h = f.height * k;
    }

    // Snap the edges being dragged, while the box is upright.
    const lines = { x: [] as number[], y: [] as number[] };
    if (!e.ctrlKey && uAxis && vAxis) {
      const reach = SNAP_PX / useStore.getState().zoom;
      const anchor = projectPoint(page.vp, ax, ay);
      const edge = (axis: NonNullable<typeof uAxis>, length: number, forward: boolean) => {
        const direction = forward ? axis.sign : -axis.sign;
        const pos = anchor[axis.key] + direction * length;
        const s = snapAxis([pos], axis.key ? targets.ys : targets.xs, reach);
        return { snapped: s, length: length + direction * s.delta };
      };
      const eu = hx === 0.5 ? null : edge(uAxis, w, hx === 1);
      const ev = hy === 0.5 ? null : edge(vAxis, h, hy === 1);
      const useU = !!eu && eu.snapped.lines.length > 0 && (!keep || !ev || !ev.snapped.lines.length || Math.abs(eu.snapped.delta) <= Math.abs(ev.snapped.delta));
      const useV = !!ev && ev.snapped.lines.length > 0 && (!keep || !useU);
      const add = (axis: NonNullable<typeof uAxis>, ls: number[]) => (axis.key ? lines.y : lines.x).push(...ls);
      if (useU) {
        const k = eu!.length / w;
        w = eu!.length;
        if (keep) h *= k;
        add(uAxis, eu!.snapped.lines);
      }
      if (useV) {
        const k = ev!.length / h;
        h = ev!.length;
        if (keep) w *= k;
        add(vAxis, ev!.snapped.lines);
      }
    }
    useStore.setState({ snap: lines.x.length || lines.y.length ? { pageId: page.pageId, ...lines } : null });

    const x = ax + (hx === 0 ? -f.ux * w : 0) + (hy === 0 ? -f.vx * h : 0);
    const y = ay + (hx === 0 ? -f.uy * w : 0) + (hy === 0 ? -f.vy * h : 0);
    const points = [x, y, x + f.ux * w, y + f.uy * w, x + f.vx * h, y + f.vy * h].map(round);
    useStore.getState().updateMark((a) => ({ ...a, points, text: scaledText(mark, w, h) }), merge);
  }, () => useStore.setState({ snap: null }));
}

/** Drag a crop handle: the edge moves, the picture stays where it is. */
function startCrop(start: ClientPoint, mark: Annotation, side: 'left' | 'top' | 'right' | 'bottom', toPdf: ToPdf) {
  const f = boxFrame(mark.points);
  const crop = mark.image!.crop;
  const perX = f.width / (1 - crop.left - crop.right); // points per whole picture
  const perY = f.height / (1 - crop.top - crop.bottom);
  drag(start, (e, merge) => {
    const [px, py] = toPdf(e);
    const du = (px - f.x) * f.ux + (py - f.y) * f.uy;
    const dv = (px - f.x) * f.vx + (py - f.y) * f.vy;
    const c = { ...crop };
    if (side === 'left') c.left = Math.min(1 - c.right - MIN_SIDE / perX, Math.max(0, crop.left + du / perX));
    if (side === 'right') c.right = Math.min(1 - c.left - MIN_SIDE / perX, Math.max(0, 1 - crop.left - du / perX));
    if (side === 'top') c.top = Math.min(1 - c.bottom - MIN_SIDE / perY, Math.max(0, crop.top + dv / perY));
    if (side === 'bottom') c.bottom = Math.min(1 - c.top - MIN_SIDE / perY, Math.max(0, 1 - crop.top - dv / perY));
    const shiftU = (c.left - crop.left) * perX;
    const shiftV = (c.top - crop.top) * perY;
    const w = (1 - c.left - c.right) * perX;
    const h = (1 - c.top - c.bottom) * perY;
    const x = f.x + f.ux * shiftU + f.vx * shiftV;
    const y = f.y + f.uy * shiftU + f.vy * shiftV;
    const points = [x, y, x + f.ux * w, y + f.uy * w, x + f.vx * h, y + f.vy * h].map(round);
    useStore.getState().updateMark((a) => ({ ...a, points, image: { ...a.image!, crop: c } }), merge);
  });
}

/** Scale a stroke by dragging a corner of its bounds. */
function startStrokeResize(start: ClientPoint, mark: Annotation, box: number[], hx: number, hy: number, toPdf: ToPdf) {
  const [x0, y0, x1, y1] = box as [number, number, number, number];
  const [ax, ay] = [hx ? x0 : x1, hy ? y0 : y1];
  const [ox, oy] = [(hx ? x1 : x0) - ax, (hy ? y1 : y0) - ay];
  const scale = (d: number, o: number) => (o === 0 ? 1 : Math.max(0.05, d / o));
  drag(start, (e, merge) => {
    const [px, py] = toPdf(e);
    const sx = scale(px - ax, ox);
    const sy = scale(py - ay, oy);
    setPoints(mark.points.map((v, i) => (i % 2 ? ay + (v - ay) * sy : ax + (v - ax) * sx)), merge);
  });
}

/** Drag one end of a line. Shift snaps it to 45° steps. */
function startLineEnd(start: ClientPoint, mark: Annotation, end: 0 | 1, toPdf: ToPdf) {
  const [fx, fy] = mark.points.slice(end ? 0 : 2) as [number, number];
  drag(start, (e, merge) => {
    let [x, y] = toPdf(e);
    if (e.shiftKey) {
      const ang = Math.round(Math.atan2(y - fy, x - fx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x - fx, y - fy);
      [x, y] = [fx + Math.cos(ang) * len, fy + Math.sin(ang) * len];
    }
    setPoints(end ? [fx, fy, x, y] : [x, y, fx, fy], merge);
  });
}

function Handle({
  style,
  cursor,
  crop,
  bar,
  onDown,
}: {
  style: React.CSSProperties;
  cursor: string;
  crop?: boolean;
  /** Long crop bar: wider than tall, or the other way. */
  bar?: 'wide' | 'tall';
  onDown: (e: RPointerEvent) => void;
}) {
  return (
    <div
      data-mark-ui
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        onDown(e);
      }}
      className={cx(
        'absolute z-10 -translate-x-1/2 -translate-y-1/2 touch-none shadow ring-1 ring-white',
        crop ? 'rounded-full bg-[#2f7bf6]' : 'rounded-[2px] bg-black',
        bar === 'wide' ? 'h-1.5 w-7' : bar === 'tall' ? 'h-7 w-1.5' : 'h-2.5 w-2.5',
        // A fingertip needs more: a slightly bigger, round handle with a wide invisible grab area.
        IS_PHONE && !bar && 'h-3.5 w-3.5 rounded-full',
        IS_PHONE && "before:absolute before:-inset-4 before:content-['']",
      )}
      style={{ ...style, cursor }}
    />
  );
}

const CORNERS: [number, number, string][] = [
  [0, 0, 'nwse-resize'],
  [1, 0, 'nesw-resize'],
  [0, 1, 'nesw-resize'],
  [1, 1, 'nwse-resize'],
];
const SIDES: [number, number, string][] = [
  [0.5, 0, 'ns-resize'],
  [1, 0.5, 'ew-resize'],
  [0.5, 1, 'ns-resize'],
  [0, 0.5, 'ew-resize'],
];
const CROP_SIDES = [
  ['left', 0, 0.5],
  ['top', 0.5, 0],
  ['right', 1, 0.5],
  ['bottom', 0.5, 1],
] as const;

/** Options floating by the selected mark, kept inside the reader. */
/** Height of the phone's bottom tool bar, which the docked options sit above. */
const PHONE_BAR = 64;

function Floating({ anchor, root, children }: { anchor: React.RefObject<HTMLDivElement | null>; root: React.RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const r = root.current?.getBoundingClientRect();
    const bar = ref.current;
    if (!a || !r || !bar) return;
    if (a.bottom < r.top || a.top > r.bottom) return setPos(null);
    const h = bar.offsetHeight;
    const w = bar.offsetWidth;
    if (IS_PHONE) {
      // A phone has no room to float it next to the box without covering it (and what's
      // being typed): it docks at the bottom, just above the tool bar and the keyboard.
      const top = r.bottom - PHONE_BAR - h - 8;
      return setPos((p) => (p?.left === r.left + 6 && p.top === top ? p : { left: r.left + 6, top }));
    }
    const gap = 12;
    let top = a.top - h - gap;
    if (top < r.top + 6) top = a.bottom + gap;
    if (top + h > r.bottom - 6) top = r.top + 6;
    const left = Math.max(r.left + 6, Math.min(r.right - w - 6, (a.left + a.right) / 2 - w / 2));
    setPos((p) => (p?.left === left && p.top === top ? p : { left, top }));
  }, [anchor, root]);

  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [place]);

  return createPortal(
    <div
      ref={ref}
      data-mark-ui
      // Portaled, but React still bubbles to the reader: don't let it pan or lose the text's focus.
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      className={cx(
        'fixed z-40 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-1 rounded-xl border border-line bg-elevated p-1 shadow-xl shadow-black/25',
        IS_PHONE && 'anim-rise w-[calc(100vw-0.75rem)] justify-center rounded-2xl p-1.5',
      )}
      style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}
    >
      {children}
    </div>,
    document.body,
  );
}

function Slider({
  label,
  value,
  max = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  max?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <label className={cx('flex h-8 items-center gap-1.5 px-1.5 text-xs text-ink-muted', disabled && 'opacity-50')} {...tip(label)}>
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        step={max / 100}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-20 accent-accent-600"
      />
      <span className="w-8 text-right text-ink tabular-nums">{Math.round((value / max) * 100)}%</span>
    </label>
  );
}

export function FontMenu({ value, onChange }: { value: TextContent['font']; onChange: (f: TextContent['font']) => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const current = TEXT_FONTS.find((f) => f.id === value)!;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Font"
        {...tip('Font')}
        className="flex h-8 w-40 items-center justify-between gap-1 rounded-md px-2 text-[13px] text-ink hover:bg-hover"
        style={{ fontFamily: fontFamilyOf(value) }}
      >
        <span className="truncate">{current.label}</span>
        <ChevronDownIcon width={14} height={14} className="shrink-0 text-ink-muted" />
      </button>
      {open && (
        <div role="menu" className="anim-menu absolute top-full left-0 z-30 mt-1.5 w-52 rounded-xl border border-line bg-elevated p-1 shadow-xl shadow-black/20">
          {TEXT_FONTS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="menuitemradio"
              aria-checked={f.id === value}
              onClick={() => {
                onChange(f.id);
                close();
              }}
              className={cx('flex h-8 w-full items-center rounded-md px-2 text-sm text-ink hover:bg-hover', f.id === value && 'bg-accent-500/14')}
              style={{ fontFamily: fontFamilyOf(f.id) }}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ALIGNS: { align: TextAlign; label: string; icon: ReactNode }[] = [
  { align: 'left', label: 'Align left', icon: <AlignLeftIcon width={16} height={16} /> },
  { align: 'center', label: 'Align centre', icon: <AlignCenterIcon width={16} height={16} /> },
  { align: 'right', label: 'Align right', icon: <AlignRightIcon width={16} height={16} /> },
];

/** A small panel under a button in the options bar. */
function OptionPanel({ label, icon, on, children }: { label: string; icon: ReactNode; on?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={label}
        {...tip(label)}
        onClick={() => setOpen((o) => !o)}
        className={cx('grid h-8 w-8 place-items-center rounded-md text-ink hover:bg-hover', on && 'bg-accent-500/14 text-accent-700 dark:text-accent-300')}
      >
        {icon}
      </button>
      {open && <div className="anim-menu absolute top-full right-0 z-30 mt-1.5 rounded-xl border border-line bg-elevated p-2 shadow-xl shadow-black/20">{children}</div>}
    </div>
  );
}

function OutlineOptions({ mark }: { mark: Annotation }) {
  const s = useStore.getState();
  const o = mark.outline;
  const set = (outline: MarkOutline | undefined) => s.updateMark((a) => ({ ...a, outline }), `outline:${mark.id}`);
  return (
    <OptionPanel label="Outline" icon={<OutlineIcon width={16} height={16} />} on={!!o}>
      <div className="flex items-center gap-1 whitespace-nowrap">
        <ColorPicker
          label="Outline colour"
          palette="ink"
          value={o?.color ?? null}
          onChange={(color) => set({ color, width: o?.width ?? 2 })}
          onNone={() => set(undefined)}
          trigger={<span className="h-5 w-5 rounded ring-1 ring-black/25" style={{ background: o?.color ?? NO_COLOR }} />}
        />
        <label className={cx('flex h-8 items-center gap-1.5 px-1.5 text-xs text-ink-muted', !o && 'opacity-50')}>
          <span>Width</span>
          <input
            type="range"
            min={0.5}
            max={MAX_OUTLINE}
            step={0.5}
            value={o?.width ?? 2}
            disabled={!o}
            aria-label="Outline width"
            onChange={(e) => o && set({ ...o, width: Number(e.target.value) })}
            className="w-24 accent-accent-600"
          />
          <span className="w-11 text-right text-ink tabular-nums">{o?.width ?? 2} pt</span>
        </label>
      </div>
    </OptionPanel>
  );
}

/** A number typed in: applied on Enter or leaving the box. */
function NumberBox({
  label,
  value,
  unit,
  width = 'w-16',
  onCommit,
}: {
  label: string;
  value: number;
  unit?: string;
  width?: string;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const v = text === null ? NaN : Number(text.replace(',', '.'));
    setText(null);
    if (Number.isFinite(v) && v !== value) onCommit(v);
  };
  return (
    <span className="flex items-center gap-1">
      <input
        aria-label={label}
        {...tip(label)}
        inputMode="decimal"
        value={text ?? String(value)}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            setText(null);
            e.currentTarget.blur();
          }
        }}
        className={cx('h-7 rounded-md border border-line-strong bg-canvas px-1.5 text-center text-[13px] text-ink tabular-nums outline-none focus:border-accent-500', width)}
      />
      {unit && <span className="text-xs text-ink-muted">{unit}</span>}
    </span>
  );
}

const twoPlaces = (v: number) => Math.round(v * 100) / 100;

/** Exact size, place and angle, as seen on the page. */
function PositionOptions({ mark, vp }: { mark: Annotation; vp: Viewport }) {
  const [locked, setLocked] = useState(mark.kind === 'image');
  const s = useStore.getState();
  const place = boxPlace(mark.points, vp);
  const apply = (next: BoxPlace) => {
    const points = pointsOfPlace(next, vp).map(round);
    s.updateMark((a) => ({ ...a, points, text: scaledText(mark, next.width, next.height) }), `position:${mark.id}`);
  };
  /** Top-left of the box before it's turned stays put when the size changes. */
  const resized = (width: number, height: number) =>
    apply({ ...place, cx: place.cx - place.width / 2 + width / 2, cy: place.cy - place.height / 2 + height / 2, width, height });
  const sized = (v: number, side: 'width' | 'height') => {
    const pts = Math.max(MIN_SIDE, v * CM_TO_PT);
    if (side === 'width') resized(pts, locked ? (place.height * pts) / place.width : place.height);
    else resized(locked ? (place.width * pts) / place.height : place.width, pts);
  };
  const row = 'flex items-center justify-between gap-3 text-xs text-ink-muted';
  const cm = (pts: number) => twoPlaces(pts / CM_TO_PT);
  return (
    <OptionPanel label="Position and size" icon={<PositionIcon width={16} height={16} />}>
      <div className="w-44 space-y-1.5">
        <div className={row}>
          <span>Width</span>
          <NumberBox label="Width" unit="cm" value={cm(place.width)} onCommit={(v) => sized(v, 'width')} />
        </div>
        <div className={row}>
          <span>Height</span>
          <NumberBox label="Height" unit="cm" value={cm(place.height)} onCommit={(v) => sized(v, 'height')} />
        </div>
        <button
          type="button"
          aria-pressed={locked}
          onClick={() => setLocked((l) => !l)}
          className="flex h-7 w-full items-center gap-1.5 rounded-md px-1 text-xs text-ink-muted hover:bg-hover"
        >
          {locked ? <LockIcon width={14} height={14} /> : <UnlockIcon width={14} height={14} />}
          {locked ? 'Keep shape' : 'Free shape'}
        </button>
        <div className={row}>
          <span>From left</span>
          <NumberBox label="From left" unit="cm" value={cm(place.cx - place.width / 2)} onCommit={(v) => apply({ ...place, cx: v * CM_TO_PT + place.width / 2 })} />
        </div>
        <div className={row}>
          <span>From top</span>
          <NumberBox label="From top" unit="cm" value={cm(place.cy - place.height / 2)} onCommit={(v) => apply({ ...place, cy: v * CM_TO_PT + place.height / 2 })} />
        </div>
        <div className={row}>
          <span>Rotation</span>
          <NumberBox
            label="Rotation"
            unit="°"
            value={Math.round(((((place.angle * 180) / Math.PI) % 360) + 360) % 360)}
            onCommit={(v) => apply({ ...place, angle: (v * Math.PI) / 180 })}
          />
        </div>
      </div>
    </OptionPanel>
  );
}

/** The size text is showing at, typed or stepped. A bigger size grows a box too small for it. */
function FontSize({ mark, c }: { mark: Annotation; c: TextContent }) {
  const ready = useTextFontsReady();
  const s = useStore.getState();
  const f = boxFrame(mark.points);
  const shown = ready ? layoutTextBox(c, f.width, f.height).size : c.size;
  const set = (value: number) => {
    const size = Math.min(TEXT_MAX_SIZE, Math.max(TEXT_MIN_SIZE, value));
    const next = { ...c, size };
    const height = textBoxHeightFor(next, f.width, f.height);
    const points = [f.x, f.y, f.x + f.ux * f.width, f.y + f.uy * f.width, f.x + f.vx * height, f.y + f.vy * height].map(round);
    s.updateMark((a) => ({ ...a, points, text: { ...a.text!, size } }), `size:${mark.id}`);
    s.setTextStyle({ size });
  };
  const step = 'grid h-7 w-6 place-items-center rounded-md text-ink hover:bg-hover';
  return (
    <span className="flex items-center">
      <button type="button" aria-label="Smaller text" {...tip('Smaller text')} className={step} onClick={() => set(Math.ceil(shown) - 1)}>
        <MinusIcon width={14} height={14} />
      </button>
      <NumberBox label="Font size" value={Math.round(shown * 10) / 10} width="w-11" onCommit={set} />
      <button type="button" aria-label="Larger text" {...tip('Larger text')} className={step} onClick={() => set(Math.floor(shown) + 1)}>
        <PlusIcon width={14} height={14} />
      </button>
    </span>
  );
}

function TextOptions({ mark, vp }: { mark: Annotation; vp: Viewport }) {
  const c = mark.text!;
  const remembered = useStore((s) => s.textStyle.bgOpacity);
  const s = useStore.getState();
  const patch = (p: Partial<TextContent>, key: string) => s.updateMark((a) => ({ ...a, text: { ...a.text!, ...p } }), `${key}:${mark.id}`);
  return (
    <>
      <FontMenu
        value={c.font}
        onChange={(font) => {
          patch({ font }, 'font');
          s.setTextStyle({ font });
        }}
      />
      <FontSize mark={mark} c={c} />
      <Divider />
      {ALIGNS.map(({ align, label, icon }) => (
        <button
          key={align}
          type="button"
          aria-label={label}
          aria-pressed={c.align === align}
          {...tip(label)}
          onClick={() => {
            patch({ align }, 'align');
            s.setTextStyle({ align });
          }}
          className={cx('grid h-8 w-8 place-items-center rounded-md text-ink hover:bg-hover', c.align === align && 'bg-accent-500/14 text-accent-700 dark:text-accent-300')}
        >
          {icon}
        </button>
      ))}
      <Divider />
      <ColorPicker
        label="Text colour"
        palette="ink"
        value={mark.color}
        onChange={(color) => {
          s.updateMark((a) => ({ ...a, color }), `color:${mark.id}`);
          s.setTextStyle({ color });
        }}
        trigger={
          <span className="flex w-5 flex-col items-center text-[13px] leading-4 font-semibold text-ink">
            A
            <span className="h-1 w-full rounded-full ring-1 ring-black/15" style={{ background: mark.color }} />
          </span>
        }
      />
      <ColorPicker
        label="Background colour"
        palette="fill"
        value={c.bg}
        onChange={(bg) => patch({ bg, bgOpacity: c.bg && c.bgOpacity > 0 ? c.bgOpacity : remembered }, 'bg')}
        onNone={() => patch({ bg: null, bgOpacity: 0 }, 'bg')}
        trigger={<span className="h-5 w-5 rounded ring-1 ring-black/25" style={{ background: c.bg ?? NO_COLOR }} />}
      />
      <Slider
        label="Opacity"
        value={c.bgOpacity}
        disabled={!c.bg}
        onChange={(bgOpacity) => {
          patch({ bgOpacity }, 'opacity');
          // Remembered for the next colour; 0 would make colours look like they don't work.
          s.setTextStyle({ bgOpacity: bgOpacity > 0 ? bgOpacity : TEXT_BG_OPACITY });
        }}
      />
      <Divider />
      <OutlineOptions mark={mark} />
      <PositionOptions mark={mark} vp={vp} />
    </>
  );
}

/** A shape's outline and fill. What's chosen is how the next shape starts. */
function ShapeOptions({ mark, vp }: { mark: Annotation; vp: Viewport }) {
  const shape = mark.shape!;
  const s = useStore.getState();
  const update = (patch: Partial<Annotation>, key: string) => s.updateMark((a) => ({ ...a, ...patch }), `${key}:${mark.id}`);
  const fill = (p: Partial<typeof shape>) => {
    s.updateMark((a) => ({ ...a, shape: { ...a.shape!, ...p } }), `fill:${mark.id}`);
    s.setShapeStyle(p);
  };
  return (
    <>
      <ColorPicker
        label="Outline colour"
        palette="ink"
        value={mark.width > 0 ? mark.color : null}
        onChange={(color) => {
          update({ color, width: mark.width || s.strokeWidths.shape }, 'color');
          s.setShapeStyle({ color });
        }}
        onNone={() => update({ width: 0 }, 'color')}
        trigger={<span className="h-5 w-5 rounded-sm border-[3px] bg-transparent" style={{ borderColor: mark.width > 0 ? mark.color : 'var(--line)' }} />}
      />
      <Slider
        label="Thickness"
        value={mark.width}
        max={MAX_OUTLINE}
        onChange={(width) => {
          update({ width: round(width) }, 'width');
          if (width > 0) s.setStrokeWidth('shape', Math.min(STROKE_RANGE.shape[1], Math.max(STROKE_RANGE.shape[0], width)));
        }}
      />
      <Divider />
      <ColorPicker
        label="Fill colour"
        palette="fill"
        value={shape.fill}
        onChange={(color) => fill({ fill: color })}
        onNone={() => fill({ fill: null })}
        trigger={<span className="h-5 w-5 rounded ring-1 ring-black/25" style={{ background: shape.fill ?? NO_COLOR }} />}
      />
      <Slider label="Opacity" value={shape.fillOpacity} disabled={!shape.fill} onChange={(fillOpacity) => fill({ fillOpacity })} />
      <Divider />
      <PositionOptions mark={mark} vp={vp} />
    </>
  );
}

function ImageOptions({ mark, sel, vp }: { mark: Annotation; sel: MarkSelection; vp: Viewport }) {
  const img = mark.image!;
  const s = useStore.getState();
  return (
    <>
      <button
        type="button"
        aria-pressed={!!sel.cropping}
        {...tip('Crop')}
        onClick={() => s.selectMark({ ...sel, cropping: !sel.cropping })}
        className={cx('flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-ink hover:bg-hover', sel.cropping && 'bg-[#2f7bf6]/20 text-[#2f7bf6]')}
      >
        <CropIcon width={16} height={16} />
        Crop
      </button>
      <Divider />
      <Slider label="Corners" value={img.radius} max={0.5} onChange={(radius) => s.updateMark((a) => ({ ...a, image: { ...a.image!, radius } }), `radius:${mark.id}`)} />
      <Slider label="Feather" value={img.feather} max={0.25} onChange={(feather) => s.updateMark((a) => ({ ...a, image: { ...a.image!, feather } }), `feather:${mark.id}`)} />
      <Slider label="Opacity" value={img.opacity} onChange={(opacity) => s.updateMark((a) => ({ ...a, image: { ...a.image!, opacity } }), `opacity:${mark.id}`)} />
      <Divider />
      <OutlineOptions mark={mark} />
      <PositionOptions mark={mark} vp={vp} />
    </>
  );
}

/** The typing area, set exactly over the box, with the size the box gives the text. */
function TextInput({ mark, zoom, width, height }: { mark: Annotation; zoom: number; width: number; height: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const ready = useTextFontsReady();
  const c = mark.text!;
  const size = ready ? layoutTextBox(c, width, height).size : 12;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      data-mark-ui
      value={c.text}
      spellCheck={false}
      onChange={(e) => useStore.getState().updateMark((a) => ({ ...a, text: { ...a.text!, text: e.target.value } }))}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        const { markSel, selectMark } = useStore.getState();
        selectMark(markSel && !markSel.pending ? { ...markSel, editing: false } : null);
      }}
      className="absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent outline-none"
      style={{
        color: mark.color,
        caretColor: mark.color,
        fontFamily: fontFamilyOf(c.font),
        fontSize: size * zoom,
        lineHeight: `${TEXT_LINE_HEIGHT * size * zoom}px`,
        textAlign: c.align,
        padding: textPadding(width, height) * zoom,
        fontKerning: 'none',
        fontFeatureSettings: TEXT_CSS_FEATURES,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
      }}
    />
  );
}

/** Handles and options for the mark selected on this page. */
export function MarkEditor({
  mark,
  sel,
  vp,
  zoom,
  root,
  toPdf,
  toVisible,
}: {
  mark: Annotation;
  sel: MarkSelection;
  vp: Viewport;
  zoom: number;
  root: React.RefObject<HTMLDivElement | null>;
  toPdf: ToPdf;
  /** Pointer to visible page points, also past the page's edge. */
  toVisible: (p: ClientPoint) => [number, number];
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const live = useRef({ vp, zoom });
  live.current = { vp, zoom };

  // Pressing anywhere else ends the selection. Keys act on it while nothing is being typed in.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-mark-ui]')) return;
      deselectedAt.time = e.timeStamp;
      useStore.getState().selectMark(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return;
      const s = useStore.getState();
      const cur = s.markSel;
      if (!cur || s.dialog) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'Delete' || e.key === 'Backspace') {
        stop();
        s.deleteMark();
      } else if (e.key === 'Escape') {
        stop();
        s.selectMark(cur.cropping ? { ...cur, cropping: false } : null);
      } else if (e.key === 'Enter' && mark.kind === 'text') {
        stop();
        s.selectMark({ ...cur, editing: true });
      } else if (e.key.startsWith('Arrow')) {
        stop();
        const { vp: page, zoom: z } = live.current;
        const step = (e.shiftKey ? 10 : 1) / z;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        s.updateMark((a) => ({ ...a, points: shifted(a.points, page, dx, dy).map(round) }), `nudge:${cur.session}`);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [mark.kind]);

  const project = (x: number, y: number): [number, number] => {
    const [px, py] = projectPoint(vp, x, y);
    return [px * zoom, py * zoom];
  };

  if (isBoxMark(mark)) {
    const f = boxFrame(mark.points);
    const [left, top] = project(f.x, f.y);
    const [rx, ry] = project(f.x + f.ux * f.width, f.y + f.uy * f.width);
    const image = mark.kind === 'image';
    const cropping = image && !!sel.cropping;
    return (
      <>
        <div
          ref={anchor}
          className="absolute z-20"
          style={{
            left,
            top,
            width: f.width * zoom,
            height: f.height * zoom,
            transformOrigin: '0 0',
            transform: `rotate(${Math.atan2(ry - top, rx - left)}rad)`,
          }}
        >
          {/* The frame drags the box, even while typing in it. */}
          <div
            data-mark-ui
            className="absolute -inset-1.5 cursor-move touch-none"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              startMove(e, mark, sel.pageId);
            }}
            onDoubleClick={() => mark.kind === 'text' && useStore.getState().selectMark({ ...sel, editing: true })}
          />
          <div className={cx('pointer-events-none absolute inset-0 border', cropping ? 'border-[#2f7bf6]' : 'border-dashed border-black/70 outline outline-white/60')} />
          {sel.editing && <TextInput mark={mark} zoom={zoom} width={f.width} height={f.height} />}
          {cropping
            ? CROP_SIDES.map(([side, hx, hy]) => (
                <Handle
                  key={side}
                  crop
                  bar={hx === 0.5 ? 'wide' : 'tall'}
                  cursor={hx === 0.5 ? 'ns-resize' : 'ew-resize'}
                  style={{ left: `${hx * 100}%`, top: `${hy * 100}%` }}
                  onDown={(e) => startCrop(e, mark, side, toPdf)}
                />
              ))
            : (mark.kind === 'text' ? CORNERS : [...CORNERS, ...SIDES]).map(([hx, hy, cursor]) => (
                <Handle
                  key={`${hx}-${hy}`}
                  cursor={cursor}
                  style={{ left: `${hx * 100}%`, top: `${hy * 100}%` }}
                  // Corners keep a picture's shape; sides stretch it. Text boxes are free.
                  onDown={(e) => startBoxResize(e, mark, hx, hy, image && hx !== 0.5 && hy !== 0.5, toPdf, { pageId: sel.pageId, vp })}
                />
              ))}
          {!cropping && (
            <button
              type="button"
              data-mark-ui
              aria-label="Rotate (hold Shift for 15° steps)"
              {...tip('Rotate (hold Shift for 15° steps)')}
              className="absolute top-full left-1/2 z-10 mt-5 grid h-6 w-6 -translate-x-1/2 touch-none place-items-center rounded-full bg-white text-black shadow ring-1 ring-black/30"
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.preventDefault();
                startRotate(e, mark, vp, toVisible);
              }}
            >
              <RotateRightIcon width={14} height={14} />
            </button>
          )}
        </div>
        <Floating anchor={anchor} root={root}>
          {image ? <ImageOptions mark={mark} sel={sel} vp={vp} /> : mark.kind === 'shape' ? <ShapeOptions mark={mark} vp={vp} /> : <TextOptions mark={mark} vp={vp} />}
        </Floating>
      </>
    );
  }

  if (mark.kind === 'line') {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = mark.points;
    return (
      <>
        {[project(x0, y0), project(x1, y1)].map(([x, y], i) => (
          <Handle key={i} cursor="move" style={{ left: x, top: y }} onDown={(e) => startLineEnd(e, mark, i as 0 | 1, toPdf)} />
        ))}
      </>
    );
  }

  // Pen and highlighter: a box around the stroke.
  const xs = mark.points.filter((_, i) => i % 2 === 0);
  const ys = mark.points.filter((_, i) => i % 2 === 1);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number];
  const seen = [project(box[0], box[1]), project(box[2], box[3])];
  const [sx0, sx1] = [Math.min(seen[0]![0], seen[1]![0]), Math.max(seen[0]![0], seen[1]![0])];
  const [sy0, sy1] = [Math.min(seen[0]![1], seen[1]![1]), Math.max(seen[0]![1], seen[1]![1])];
  return (
    <>
      <div
        data-mark-ui
        className="absolute z-20 cursor-move touch-none border border-dashed border-black/70"
        style={{ left: sx0, top: sy0, width: sx1 - sx0, height: sy1 - sy0 }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          startMove(e, mark, sel.pageId);
        }}
      />
      {[0, 1].flatMap((hx) =>
        [0, 1].map((hy) => {
          const [x, y] = project(box[hx ? 2 : 0], box[hy ? 3 : 1]);
          const diagonal = x < (sx0 + sx1) / 2 === y < (sy0 + sy1) / 2;
          return (
            <Handle key={`${hx}${hy}`} cursor={diagonal ? 'nwse-resize' : 'nesw-resize'} style={{ left: x, top: y }} onDown={(e) => startStrokeResize(e, mark, box, hx, hy, toPdf)} />
          );
        }),
      )}
    </>
  );
}
