import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { TEXT_ASCENT, TEXT_LINE_HEIGHT, newId, type NumberFont, type Overlay, type PageRef } from '@dreampdf/engine';
import { confirmAction } from '../lib/confirm';
import { fileAccess } from '../lib/fileAccess';
import { toPdfPoint, totalRotation, viewport, type Viewport } from '../lib/geometry';
import { canvasOf, ctx2d, release, renderPage, toBytes, toUrl } from '../lib/imaging';
import { reencodeAsPng } from '../lib/sources';
import { getPageInfo } from '../lib/thumbnails';
import { toolPages } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { CSS_FONTS, pictureUrl } from './Annotations';
import { useBoxSize } from './Compare';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  GridIcon,
  ImageIcon,
  MinusIcon,
  PlusIcon,
  TrashIcon,
  TypeIcon,
  UndoIcon,
  RedoIcon,
} from './icons';
import { Button, Dialog, IconButton, Segmented, cx, inputClass, labelClass } from './ui';

/** Points per millimetre. */
const MM = 72 / 25.4;
const RULER = 22;
/** Snap distance in screen pixels. */
const SNAP_PX = 7;

/** An object as the editor sees it: in visible page space (points, y down), by its centre. */
interface Obj {
  id: string;
  kind: 'text' | 'image';
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Clockwise turn on screen (only when the page was rotated after the object was placed). */
  vrot: number;
  opacity: number;
  text?: string;
  size?: number;
  font?: NumberFont;
  bold?: boolean;
  color?: string;
  image?: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' };
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const deg = (r: number) => (r * 180) / Math.PI;
const norm = (a: number) => ((Math.round(a) % 360) + 360) % 360;

function apply(vp: Viewport, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
  return [a * x + c * y + e, b * x + d * y + f];
}

/** The user-space angle that looks upright on this page. */
function uprightAngle(vp: Viewport) {
  const [x0, y0] = toPdfPoint(vp, 0, 0);
  const [x1, y1] = toPdfPoint(vp, 1, 0);
  return deg(Math.atan2(y1 - y0, x1 - x0));
}

function toObj(o: Overlay, vp: Viewport, up: number): Obj {
  const a = (o.angle * Math.PI) / 180;
  const [cx, cy] = apply(vp, o.x + (o.w / 2) * Math.cos(a) - (o.h / 2) * Math.sin(a), o.y + (o.w / 2) * Math.sin(a) + (o.h / 2) * Math.cos(a));
  const { x: _x, y: _y, angle: _a, opacity, ...rest } = o;
  return { ...rest, cx, cy, vrot: norm(up - o.angle), opacity: opacity ?? 1 };
}

function toOverlay(o: Obj, vp: Viewport, up: number): Overlay {
  const t = (o.vrot * Math.PI) / 180;
  // Bottom-left corner of the box (before its turn), turned around the centre.
  const dx = -o.w / 2;
  const dy = o.h / 2;
  const [x, y] = toPdfPoint(vp, o.cx + dx * Math.cos(t) - dy * Math.sin(t), o.cy + dx * Math.sin(t) + dy * Math.cos(t));
  const { cx: _cx, cy: _cy, vrot, opacity, ...rest } = o;
  return { ...rest, x, y, angle: up - vrot, opacity: opacity === 1 ? undefined : opacity };
}

let measureCanvas: HTMLCanvasElement | null = null;
/** Box size for a text object (no wrapping: as wide as its longest line). */
function textBox(text: string, size: number, font: NumberFont, bold: boolean) {
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d')!;
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${CSS_FONTS[font]}`;
  const lines = text.split('\n');
  const w = Math.max(size * 0.5, ...lines.map((l) => ctx.measureText(l).width)) + 1;
  const h = size * (TEXT_ASCENT + (lines.length - 1) * TEXT_LINE_HEIGHT + 0.25);
  return { w, h };
}

/** Picture sizes for the size presets, in mm. */
const PHOTO_PRESETS = [
  { label: 'Passport (35 × 45 mm)', w: 35, h: 45 },
  { label: 'Stamp (20 × 25 mm)', w: 20, h: 25 },
  { label: 'US passport (2 × 2 in)', w: 50.8, h: 50.8 },
  { label: 'Visa (35 × 35 mm)', w: 35, h: 35 },
];

/** Centre-crop a picture to an aspect ratio (w / h), as a JPEG. */
async function cropToAspect(image: NonNullable<Obj['image']>, ratio: number) {
  const bmp = await createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.mime }));
  let sw = bmp.width;
  let sh = bmp.height;
  if (sw / sh > ratio) sw = Math.round(sh * ratio);
  else sh = Math.round(sw / ratio);
  const c = canvasOf(sw, sh);
  ctx2d(c).drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, sw, sh);
  bmp.close();
  const bytes = await toBytes(c, 'image/jpeg', 0.95);
  release(c);
  return { bytes, mime: 'image/jpeg' as const };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      {children}
    </label>
  );
}

function MmInput({ value, onChange, label }: { value: number; onChange(mm: number): void; label: string }) {
  const [text, setText] = useState(value.toFixed(1));
  useEffect(() => setText(value.toFixed(1)), [value]);
  return (
    <label className="flex items-center gap-1.5 text-xs text-ink-muted">
      <span className="w-3">{label}</span>
      <input
        className={cx(inputClass, 'h-8 px-2 tabular-nums')}
        value={text}
        inputMode="decimal"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = Number(text.replace(',', '.'));
          if (Number.isFinite(v)) onChange(v);
          else setText(value.toFixed(1));
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

/** mm ruler along the top or left of the page. */
function Ruler({ length, k, vertical, onGuide }: { length: number; k: number; vertical?: boolean; onGuide(e: RPointerEvent<SVGSVGElement>): void }) {
  const mm = Math.floor(length / MM);
  const step = k * MM >= 3 ? 1 : k * MM >= 1.2 ? 5 : 10;
  const ticks: ReactNode[] = [];
  for (let m = 0; m <= mm; m += step) {
    const p = m * MM * k;
    const len = m % 10 === 0 ? 10 : m % 5 === 0 ? 6 : 3;
    ticks.push(
      vertical ? (
        <line key={m} x1={RULER - len} x2={RULER} y1={p} y2={p} />
      ) : (
        <line key={m} y1={RULER - len} y2={RULER} x1={p} x2={p} />
      ),
    );
    if (m % 10 === 0 && m > 0 && (k * MM * 10 >= 22 || m % 50 === 0)) {
      ticks.push(
        vertical ? (
          <text key={`t${m}`} x={2} y={p - 2} fontSize={9} fill="currentColor" stroke="none" transform={`rotate(-90 ${2} ${p - 2})`}>
            {m / 10}
          </text>
        ) : (
          <text key={`t${m}`} x={p + 2} y={9} fontSize={9} fill="currentColor" stroke="none">
            {m / 10}
          </text>
        ),
      );
    }
  }
  return (
    <svg
      width={vertical ? RULER : length * k}
      height={vertical ? length * k : RULER}
      className="block cursor-copy text-ink-faint"
      stroke="currentColor"
      strokeWidth={1}
      onPointerDown={onGuide}
    >
      {ticks}
    </svg>
  );
}

/**
 * Edit one page: add text and pictures, move / resize them (with snapping to the grid,
 * guides, the page and each other), change opacity. Rulers are in cm; drag from a ruler to
 * make a guide, drag it back onto the ruler to remove it. Apply writes the objects onto the
 * page (one undo step); they're stamped into the PDF when it's saved.
 */
export function PageEditor() {
  const doc = useActiveDoc();
  const sources = useStore((s) => s.sources);
  const setDialog = useStore((s) => s.setDialog);
  const pages = useMemo(() => doc?.pages ?? [], [doc]);
  const [index, setIndex] = useState(() => Math.max(0, pages.indexOf(toolPages(doc)[0]!)));
  const page: PageRef | undefined = pages[Math.min(index, pages.length - 1)];
  const source = page ? sources.get(page.sourceId) : undefined;

  const [vp, setVp] = useState<Viewport | null>(null);
  const [bg, setBg] = useState<string | null>(null);
  const [objs, setObjsState] = useState<Obj[]>([]);
  const objsRef = useRef<Obj[]>([]);
  const [past, setPast] = useState<Obj[][]>([]);
  const [future, setFuture] = useState<Obj[][]>([]);
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [grid, setGrid] = useState(false);
  const [gridMm, setGridMm] = useState('5');
  const [snap, setSnap] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [snapLines, setSnapLines] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [preset, setPreset] = useState('');
  const [lockAspect, setLockAspect] = useState(true);

  const setObjs = (next: Obj[]) => {
    objsRef.current = next;
    setObjsState(next);
  };
  /** A change that can be undone inside the editor. */
  const change = (next: Obj[]) => {
    setPast((p) => [...p.slice(-100), objsRef.current]);
    setFuture([]);
    setObjs(next);
    setDirty(true);
  };
  const update = (id: string, patch: Partial<Obj>, record = true) => {
    const next = objsRef.current.map((o) => (o.id === id ? { ...o, ...patch } : o));
    if (record) change(next);
    else setObjs(next);
  };

  // Load the page: geometry, its objects, and a picture of it.
  useEffect(() => {
    if (!page || !source) return;
    let alive = true;
    (async () => {
      const info = await getPageInfo(source, page.pageIndex);
      const v = viewport(info, totalRotation(info, page.rotation));
      const up = uprightAngle(v);
      if (!alive) return;
      setVp(v);
      setObjs((page.overlays ?? []).map((o) => toObj(o, v, up)));
      setPast([]);
      setFuture([]);
      setDirty(false);
      setSel(null);
      const { canvas } = await renderPage(source, page.pageIndex, 2000 / Math.max(v.width, v.height), page.rotation);
      const url = await toUrl(canvas, 'image/jpeg', 0.92);
      release(canvas);
      if (!alive) return URL.revokeObjectURL(url);
      setBg((old) => {
        if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
        return url;
      });
    })();
    return () => {
      alive = false;
    };
    // Reload only when moving to another page, not when this page's objects are applied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id, source]);

  const area = useBoxSize<HTMLDivElement>();
  const W = vp?.width ?? 595;
  const H = vp?.height ?? 842;
  const fitK = Math.max(0.1, Math.min((area.w - RULER - 40) / W, (area.h - RULER - 40) / H));
  const k = fitK * zoom;
  const up = vp ? uprightAngle(vp) : 0;
  const selected = objs.find((o) => o.id === sel) ?? null;

  // ---- committing ---------------------------------------------------------------
  const commit = () => {
    if (!page || !vp || !dirty) return;
    useStore.getState().setOverlays(page.id, objsRef.current.map((o) => toOverlay(o, vp, up)));
    setDirty(false);
  };
  const close = async () => {
    if (dirty && !(await confirmAction('Discard the changes on this page?', 'Discard'))) return;
    setDialog(null);
  };
  const goPage = (i: number) => {
    commit();
    setIndex(i);
  };

  // ---- adding ---------------------------------------------------------------------
  const addText = () => {
    const text = 'Text';
    const size = 18;
    const b = textBox(text, size, 'sans', false);
    const o: Obj = { id: newId('ov'), kind: 'text', cx: W / 2, cy: H / 2, ...b, vrot: 0, opacity: 1, text, size, font: 'sans', bold: false, color: '#111111' };
    change([...objsRef.current, o]);
    setSel(o.id);
  };
  const addImage = async () => {
    const files = await fileAccess.pickFiles({ imagesOnly: true }).catch(() => []);
    const added: Obj[] = [];
    for (const [n, f] of files.entries()) {
      try {
        const isPng = f.bytes[0] === 0x89 && f.bytes[1] === 0x50;
        const isJpg = f.bytes[0] === 0xff && f.bytes[1] === 0xd8;
        const image = isPng || isJpg ? { bytes: f.bytes, mime: (isPng ? 'image/png' : 'image/jpeg') as 'image/png' | 'image/jpeg' } : { bytes: await reencodeAsPng(f.bytes), mime: 'image/png' as const };
        const bmp = await createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.mime }));
        const ratio = bmp.width / bmp.height;
        bmp.close();
        const w = Math.min(W * 0.4, H * 0.4 * ratio);
        added.push({ id: newId('ov'), kind: 'image', cx: W / 2 + n * 12, cy: H / 2 + n * 12, w, h: w / ratio, vrot: 0, opacity: 1, image });
      } catch {
        useStore.getState().toast('error', `"${f.name}" could not be read as an image.`);
      }
    }
    if (added.length) {
      change([...objsRef.current, ...added]);
      setSel(added.at(-1)!.id);
    }
  };
  const duplicateSel = () => {
    if (!selected) return;
    const copy = { ...selected, id: newId('ov'), cx: selected.cx + 5 * MM, cy: selected.cy + 5 * MM };
    change([...objsRef.current, copy]);
    setSel(copy.id);
  };
  const removeSel = () => {
    if (!selected) return;
    change(objsRef.current.filter((o) => o.id !== selected.id));
    setSel(null);
  };
  const reorder = (dir: 1 | -1) => {
    if (!selected) return;
    const list = [...objsRef.current];
    const i = list.findIndex((o) => o.id === selected.id);
    const j = Math.min(list.length - 1, Math.max(0, i + dir));
    if (i === j) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    change(list);
  };
  const setText = (patch: Partial<Pick<Obj, 'text' | 'size' | 'font' | 'bold'>>) => {
    if (!selected || selected.kind !== 'text') return;
    const next = { ...selected, ...patch };
    const b = textBox(next.text ?? '', next.size ?? 14, next.font ?? 'sans', !!next.bold);
    // Keep the top-left corner where it is.
    update(selected.id, { ...patch, ...b, cx: selected.cx - selected.w / 2 + b.w / 2, cy: selected.cy - selected.h / 2 + b.h / 2 });
  };
  const applyPreset = async (label: string) => {
    const p = PHOTO_PRESETS.find((x) => x.label === label);
    if (!p || !selected?.image) return;
    const image = await cropToAspect(selected.image, p.w / p.h);
    update(selected.id, { image, w: p.w * MM, h: p.h * MM, cx: selected.cx - selected.w / 2 + (p.w * MM) / 2, cy: selected.cy - selected.h / 2 + (p.h * MM) / 2 });
    setPreset('');
  };

  // ---- snapping -------------------------------------------------------------------
  const gridStep = Number(gridMm) * MM;
  const snapTargets = (axis: 'x' | 'y', skip: string) => {
    const L = axis === 'x' ? W : H;
    const t: number[] = [0, L / 2, L, ...guides[axis]];
    for (const o of objsRef.current) {
      if (o.id === skip || o.vrot % 180) continue;
      const c = axis === 'x' ? o.cx : o.cy;
      const half = (axis === 'x' ? o.w : o.h) / 2;
      t.push(c - half, c, c + half);
    }
    return t;
  };
  /** Best shift (points) that lands one of `values` on a target or grid line, within reach. */
  const snapShift = (values: number[], axis: 'x' | 'y', skip: string): { d: number; at: number | null } => {
    if (!snap) return { d: 0, at: null };
    const reach = SNAP_PX / k;
    let best = { d: 0, at: null as number | null, dist: reach };
    values.forEach((v, i) => {
      for (const t of snapTargets(axis, skip)) {
        if (Math.abs(t - v) < best.dist) best = { d: t - v, at: t, dist: Math.abs(t - v) };
      }
      // The grid catches edges, not centres.
      if (grid && (values.length < 3 || i !== 1)) {
        const g = Math.round(v / gridStep) * gridStep;
        if (Math.abs(g - v) < best.dist) best = { d: g - v, at: g, dist: Math.abs(g - v) };
      }
    });
    return { d: best.d, at: best.at };
  };

  // ---- dragging -------------------------------------------------------------------
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | { kind: 'move'; id: string; x: number; y: number; start: Obj; before: Obj[] }
    | { kind: 'resize'; id: string; handle: Handle; x: number; y: number; start: Obj; before: Obj[]; free: boolean }
    | { kind: 'guide'; axis: 'x' | 'y'; i: number }
    | null
  >(null);
  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  };
  const capture = (e: RPointerEvent) => {
    try {
      stage.current?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  };

  const startMove = (e: RPointerEvent, o: Obj) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSel(o.id);
    capture(e);
    drag.current = { kind: 'move', id: o.id, x: e.clientX, y: e.clientY, start: o, before: objsRef.current };
  };
  const startResize = (e: RPointerEvent, o: Obj, handle: Handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    capture(e);
    drag.current = { kind: 'resize', id: o.id, handle, x: e.clientX, y: e.clientY, start: o, before: objsRef.current, free: e.shiftKey };
  };
  const startGuide = (e: RPointerEvent, axis: 'x' | 'y', i?: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    capture(e);
    const p = toPage(e);
    if (i === undefined) {
      setGuides((g) => ({ ...g, [axis]: [...g[axis], axis === 'x' ? p.x : p.y] }));
      drag.current = { kind: 'guide', axis, i: guides[axis].length };
    } else drag.current = { kind: 'guide', axis, i };
  };

  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'guide') {
      const p = toPage(e);
      const v = d.axis === 'x' ? p.x : p.y;
      setGuides((g) => ({ ...g, [d.axis]: g[d.axis].map((x, j) => (j === d.i ? v : x)) }));
      return;
    }
    const dx = (e.clientX - d.x) / k;
    const dy = (e.clientY - d.y) / k;
    const s = d.start;
    if (d.kind === 'move') {
      let cx = s.cx + dx;
      let cy = s.cy + dy;
      const hx = (s.vrot % 180 ? s.h : s.w) / 2;
      const hy = (s.vrot % 180 ? s.w : s.h) / 2;
      const sx = snapShift([cx - hx, cx, cx + hx], 'x', s.id);
      const sy = snapShift([cy - hy, cy, cy + hy], 'y', s.id);
      cx += sx.d;
      cy += sy.d;
      setSnapLines({ x: sx.at === null ? [] : [sx.at], y: sy.at === null ? [] : [sy.at] });
      update(s.id, { cx, cy }, false);
      return;
    }
    // Resize (upright objects only): move the dragged edges, keep the opposite ones.
    let l = s.cx - s.w / 2;
    let r = s.cx + s.w / 2;
    let t = s.cy - s.h / 2;
    let b = s.cy + s.h / 2;
    const h = d.handle;
    const lines: { x: number[]; y: number[] } = { x: [], y: [] };
    if (h.includes('w')) {
      const sn = snapShift([l + dx], 'x', s.id);
      l = Math.min(r - 2, l + dx + sn.d);
      if (sn.at !== null) lines.x.push(sn.at);
    }
    if (h.includes('e')) {
      const sn = snapShift([r + dx], 'x', s.id);
      r = Math.max(l + 2, r + dx + sn.d);
      if (sn.at !== null) lines.x.push(sn.at);
    }
    if (h.includes('n')) {
      const sn = snapShift([t + dy], 'y', s.id);
      t = Math.min(b - 2, t + dy + sn.d);
      if (sn.at !== null) lines.y.push(sn.at);
    }
    if (h.includes('s')) {
      const sn = snapShift([b + dy], 'y', s.id);
      b = Math.max(t + 2, b + dy + sn.d);
      if (sn.at !== null) lines.y.push(sn.at);
    }
    let w = r - l;
    let hh = b - t;
    const keep = s.kind === 'text' || (lockAspect !== (e.shiftKey || d.free) && h.length === 2);
    if (keep) {
      // Corners keep the proportions: follow whichever side moved more.
      const scale = Math.max(w / s.w, hh / s.h);
      w = s.w * scale;
      hh = s.h * scale;
      if (h.includes('w')) l = r - w;
      else r = l + w;
      if (h.includes('n')) t = b - hh;
      else b = t + hh;
    }
    setSnapLines(lines);
    const patch: Partial<Obj> = { cx: (l + r) / 2, cy: (t + b) / 2, w, h: hh };
    if (s.kind === 'text') {
      const size = Math.max(4, (s.size ?? 14) * (hh / s.h));
      const box = textBox(s.text ?? '', size, s.font ?? 'sans', !!s.bold);
      patch.size = size;
      patch.w = box.w;
      patch.h = box.h;
      patch.cx = (h.includes('w') ? r - box.w / 2 : l + box.w / 2);
      patch.cy = (h.includes('n') ? b - box.h / 2 : t + box.h / 2);
    }
    update(s.id, patch, false);
  };

  const onUp = (e: RPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setSnapLines({ x: [], y: [] });
    if (!d) return;
    if (d.kind === 'guide') {
      // Dropped back on its ruler (or off the page): remove it.
      const p = toPage(e);
      const v = d.axis === 'x' ? p.x : p.y;
      if (v < 0 || v > (d.axis === 'x' ? W : H)) setGuides((g) => ({ ...g, [d.axis]: g[d.axis].filter((_, j) => j !== d.i) }));
      return;
    }
    // One undo step per drag.
    const moved = objsRef.current.find((o) => o.id === d.id);
    if (moved && (moved.cx !== d.start.cx || moved.cy !== d.start.cy || moved.w !== d.start.w || moved.h !== d.start.h)) {
      setPast((p) => [...p.slice(-100), d.before]);
      setFuture([]);
      setDirty(true);
    }
  };

  // ---- keys -----------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (ctrl && e.code === 'KeyZ' && !e.shiftKey) {
        stop();
        const prev = past.at(-1);
        if (prev) {
          setFuture((f) => [objsRef.current, ...f]);
          setPast((p) => p.slice(0, -1));
          setObjs(prev);
          setDirty(true);
        }
      } else if (ctrl && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        stop();
        const next = future[0];
        if (next) {
          setPast((p) => [...p, objsRef.current]);
          setFuture((f) => f.slice(1));
          setObjs(next);
          setDirty(true);
        }
      } else if (!selected) {
        return;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        stop();
        removeSel();
      } else if (ctrl && e.code === 'KeyD') {
        stop();
        duplicateSel();
      } else if (e.key === 'Escape') {
        stop();
        setSel(null);
      } else if (e.key.startsWith('Arrow')) {
        stop();
        const n = (e.shiftKey ? 10 : 1) * MM;
        const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0;
        const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0;
        update(selected.id, { cx: selected.cx + dx, cy: selected.cy + dy });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!doc || !page) return null;
  const box = (o: Obj) => ({ left: (o.cx - o.w / 2) * k, top: (o.cy - o.h / 2) * k, width: o.w * k, height: o.h * k });

  return (
    <Dialog
      title="Edit page"
      width="max-w-[1500px]"
      onClose={close}
      footer={
        <>
          <span className="mr-auto self-center text-xs text-ink-faint">
            Drag from a ruler to add a guide · Shift while resizing a picture frees its proportions · arrows nudge 1 mm (Shift: 10 mm)
          </span>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              commit();
              setDialog(null);
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="flex h-[min(78vh,860px)] min-h-[480px] gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button variant="outline" onClick={addText}>
              <TypeIcon width={15} height={15} /> Text
            </Button>
            <Button variant="outline" onClick={addImage}>
              <ImageIcon width={15} height={15} className="text-pink-500" /> Picture
            </Button>
            <span className="mx-1 h-5 w-px bg-line-strong" />
            <IconButton label="Undo (Ctrl+Z)" disabled={!past.length} onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', ctrlKey: true }))}>
              <UndoIcon width={16} height={16} />
            </IconButton>
            <IconButton label="Redo (Ctrl+Y)" disabled={!future.length} onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', key: 'y', ctrlKey: true }))}>
              <RedoIcon width={16} height={16} />
            </IconButton>
            <span className="mx-1 h-5 w-px bg-line-strong" />
            <Button pressed={grid} onClick={() => setGrid(!grid)} title="Show a grid">
              <GridIcon width={15} height={15} /> Grid
            </Button>
            <select
              aria-label="Grid size"
              className={cx(inputClass, 'h-8 py-0')}
              style={{ width: 84 }}
              value={gridMm}
              onChange={(e) => {
                setGridMm(e.target.value);
                setGrid(true);
              }}
            >
              {['1', '2', '5', '10', '20'].map((v) => (
                <option key={v} value={v}>
                  {v} mm
                </option>
              ))}
            </select>
            <Button pressed={snap} onClick={() => setSnap(!snap)} title="Snap to the grid, guides, the page and other objects">
              Snap
            </Button>
            {(guides.x.length > 0 || guides.y.length > 0) && <Button onClick={() => setGuides({ x: [], y: [] })}>Clear guides</Button>}
            <span className="flex-1" />
            <IconButton label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
              <MinusIcon width={14} height={14} />
            </IconButton>
            <button type="button" className="h-8 w-12 rounded text-xs text-ink tabular-nums hover:bg-hover" onClick={() => setZoom(1)} title="Fit the page">
              {Math.round(zoom * 100)}%
            </button>
            <IconButton label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}>
              <PlusIcon width={14} height={14} />
            </IconButton>
            <span className="mx-1 h-5 w-px bg-line-strong" />
            <IconButton label="Previous page" disabled={index <= 0} onClick={() => goPage(index - 1)}>
              <ChevronLeftIcon width={15} height={15} />
            </IconButton>
            <span className="min-w-20 text-center text-xs text-ink-muted tabular-nums">
              Page {index + 1} of {pages.length}
            </span>
            <IconButton label="Next page" disabled={index >= pages.length - 1} onClick={() => goPage(index + 1)}>
              <ChevronRightIcon width={15} height={15} />
            </IconButton>
          </div>

          <div ref={area.ref} className="relative min-h-0 flex-1 overflow-auto rounded-lg bg-sunken">
            <div className="relative mx-auto" style={{ width: W * k + RULER + 40, height: H * k + RULER + 40 }}>
              {/* Rulers stay in view while scrolling. */}
              <div className="sticky top-0 z-[3] flex" style={{ height: RULER }}>
                <div className="sticky left-0 z-[4] bg-panel" style={{ width: RULER, height: RULER }} />
                <div className="bg-panel" style={{ marginLeft: 20 }}>
                  <Ruler length={W} k={k} onGuide={(e) => startGuide(e, 'y')} />
                </div>
              </div>
              <div className="flex">
                <div className="sticky left-0 z-[3] bg-panel" style={{ width: RULER, marginTop: 20 }}>
                  <Ruler length={H} k={k} vertical onGuide={(e) => startGuide(e, 'x')} />
                </div>
                <div
                  ref={stage}
                  className="relative bg-white shadow-md ring-1 ring-black/10 select-none touch-none"
                  style={{ width: W * k, height: H * k, marginLeft: 20, marginTop: 20 }}
                  onPointerDown={(e) => e.button === 0 && setSel(null)}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                >
                  {bg && <img src={bg} alt="" draggable={false} className="anim-fade pointer-events-none absolute inset-0 h-full w-full" />}
                  {grid && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage: 'linear-gradient(to right, rgb(59 130 246 / 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgb(59 130 246 / 0.18) 1px, transparent 1px)',
                        backgroundSize: `${gridStep * k}px ${gridStep * k}px`,
                      }}
                    />
                  )}
                  {objs.map((o) => (
                    <div
                      key={o.id}
                      className={cx('absolute cursor-move', sel === o.id ? 'outline outline-2 outline-accent-500' : 'hover:outline hover:outline-1 hover:outline-accent-500/60')}
                      style={{ ...box(o), transform: o.vrot ? `rotate(${o.vrot}deg)` : undefined, opacity: o.opacity }}
                      onPointerDown={(e) => startMove(e, o)}
                    >
                      {o.kind === 'image' && o.image ? (
                        <img src={pictureUrl(o.image)} alt="" draggable={false} className="pointer-events-none block h-full w-full" />
                      ) : (
                        <svg width="100%" height="100%" viewBox={`0 0 ${o.w} ${o.h}`} className="pointer-events-none block overflow-visible">
                          {(o.text ?? '').split('\n').map((line, i) => (
                            <text
                              key={i}
                              x={0}
                              y={(o.size ?? 14) * (TEXT_ASCENT + i * TEXT_LINE_HEIGHT)}
                              fontSize={o.size}
                              fontFamily={CSS_FONTS[o.font ?? 'sans']}
                              fontWeight={o.bold ? 700 : 400}
                              fill={o.color}
                              style={{ whiteSpace: 'pre' }}
                            >
                              {line}
                            </text>
                          ))}
                        </svg>
                      )}
                    </div>
                  ))}
                  {/* Resize handles on top of everything. */}
                  {selected &&
                    selected.vrot === 0 &&
                    (selected.kind === 'text' ? (['nw', 'ne', 'se', 'sw'] as Handle[]) : (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Handle[])).map((hd) => {
                      const b = box(selected);
                      const x = b.left + (hd.includes('w') ? 0 : hd.includes('e') ? b.width : b.width / 2);
                      const y = b.top + (hd.includes('n') ? 0 : hd.includes('s') ? b.height : b.height / 2);
                      const cursor = { nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew' }[hd];
                      return (
                        <span
                          key={hd}
                          className="absolute z-[2] h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-white shadow ring-2 ring-accent-500"
                          style={{ left: x, top: y, cursor: `${cursor}-resize` }}
                          onPointerDown={(e) => startResize(e, selected, hd)}
                        />
                      );
                    })}
                  {guides.x.map((x, i) => (
                    <div
                      key={`gx${i}`}
                      className="absolute top-0 bottom-0 z-[1] w-[7px] -translate-x-[3px] cursor-ew-resize"
                      style={{ left: x * k }}
                      onPointerDown={(e) => startGuide(e, 'x', i)}
                      title="Drag to move · drag onto the ruler to remove"
                    >
                      <span className="absolute inset-y-0 left-[3px] w-px bg-cyan-500" />
                    </div>
                  ))}
                  {guides.y.map((y, i) => (
                    <div
                      key={`gy${i}`}
                      className="absolute right-0 left-0 z-[1] h-[7px] -translate-y-[3px] cursor-ns-resize"
                      style={{ top: y * k }}
                      onPointerDown={(e) => startGuide(e, 'y', i)}
                      title="Drag to move · drag onto the ruler to remove"
                    >
                      <span className="absolute inset-x-0 top-[3px] h-px bg-cyan-500" />
                    </div>
                  ))}
                  {snapLines.x.map((x) => (
                    <span key={`sx${x}`} className="pointer-events-none absolute top-0 bottom-0 z-[2] w-px bg-fuchsia-500" style={{ left: x * k }} />
                  ))}
                  {snapLines.y.map((y) => (
                    <span key={`sy${y}`} className="pointer-events-none absolute right-0 left-0 z-[2] h-px bg-fuchsia-500" style={{ top: y * k }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto pr-1">
          {!selected ? (
            <div className="rounded-lg border border-dashed border-line-strong p-4 text-[13px] leading-relaxed text-ink-muted">
              <p className="font-medium text-ink">Nothing selected</p>
              <p className="mt-1 text-xs">
                Add <strong>Text</strong> or a <strong>Picture</strong>, then drag it into place. Click an object to change it. Objects snap to the
                page edges and centre, guides, the grid and each other.
              </p>
              {objs.length > 0 && <p className="mt-2 text-xs text-ink-faint">{objs.length} object{objs.length === 1 ? '' : 's'} on this page.</p>}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1">
                <h3 className="flex-1 text-[13px] font-semibold text-ink">{selected.kind === 'text' ? 'Text' : 'Picture'}</h3>
                <IconButton label="Bring forward" className="h-7 w-7 text-xs" onClick={() => reorder(1)}>
                  ↑
                </IconButton>
                <IconButton label="Send backward" className="h-7 w-7 text-xs" onClick={() => reorder(-1)}>
                  ↓
                </IconButton>
                <IconButton label="Duplicate (Ctrl+D)" className="h-7 w-7" onClick={duplicateSel}>
                  <CopyIcon width={14} height={14} />
                </IconButton>
                <IconButton label="Delete (Del)" className="h-7 w-7 text-rose-500" onClick={removeSel}>
                  <TrashIcon width={14} height={14} />
                </IconButton>
              </div>

              {selected.kind === 'text' && (
                <>
                  <Field label="Text">
                    <textarea
                      className={cx(inputClass, 'h-24 resize-y py-1.5 leading-snug')}
                      value={selected.text}
                      onChange={(e) => setText({ text: e.target.value })}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Size (pt)">
                      <input
                        type="number"
                        min={4}
                        max={400}
                        className={cx(inputClass, 'h-8')}
                        value={Math.round((selected.size ?? 14) * 10) / 10}
                        onChange={(e) => Number(e.target.value) >= 1 && setText({ size: Number(e.target.value) })}
                      />
                    </Field>
                    <Field label="Colour">
                      <input type="color" className="h-8 w-full cursor-pointer rounded-md border border-line-strong bg-canvas" value={selected.color} onChange={(e) => update(selected.id, { color: e.target.value })} />
                    </Field>
                  </div>
                  <Segmented<NumberFont>
                    value={selected.font ?? 'sans'}
                    onChange={(font) => setText({ font })}
                    options={[
                      { value: 'sans', label: 'Sans' },
                      { value: 'serif', label: 'Serif' },
                      { value: 'mono', label: 'Mono' },
                    ]}
                  />
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={!!selected.bold} onChange={(e) => setText({ bold: e.target.checked })} />
                    Bold
                  </label>
                  <p className="-mt-2 text-xs text-ink-faint">Latin letters, numbers and common symbols.</p>
                </>
              )}

              {selected.kind === 'image' && (
                <>
                  <Field label="Size preset (crops to fit)">
                    <select className={cx(inputClass, 'h-8 py-0')} value={preset} onChange={(e) => applyPreset(e.target.value)}>
                      <option value="">Choose…</option>
                      {PHOTO_PRESETS.map((p) => (
                        <option key={p.label}>{p.label}</option>
                      ))}
                    </select>
                  </Field>
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} />
                    Keep proportions
                  </label>
                </>
              )}

              <div>
                <span className={labelClass}>Position and size (mm)</span>
                <div className="grid grid-cols-2 gap-2">
                  <MmInput label="X" value={(selected.cx - selected.w / 2) / MM} onChange={(v) => update(selected.id, { cx: v * MM + selected.w / 2 })} />
                  <MmInput label="Y" value={(selected.cy - selected.h / 2) / MM} onChange={(v) => update(selected.id, { cy: v * MM + selected.h / 2 })} />
                  {selected.kind === 'image' && (
                    <>
                      <MmInput
                        label="W"
                        value={selected.w / MM}
                        onChange={(v) => {
                          const w = Math.max(1, v) * MM;
                          const h = lockAspect ? (selected.h * w) / selected.w : selected.h;
                          update(selected.id, { w, h, cx: selected.cx - selected.w / 2 + w / 2, cy: selected.cy - selected.h / 2 + h / 2 });
                        }}
                      />
                      <MmInput
                        label="H"
                        value={selected.h / MM}
                        onChange={(v) => {
                          const h = Math.max(1, v) * MM;
                          const w = lockAspect ? (selected.w * h) / selected.h : selected.w;
                          update(selected.id, { w, h, cx: selected.cx - selected.w / 2 + w / 2, cy: selected.cy - selected.h / 2 + h / 2 });
                        }}
                      />
                    </>
                  )}
                </div>
                <div className="mt-2 flex gap-1">
                  <Button className="h-7 flex-1 text-xs" onClick={() => update(selected.id, { cx: W / 2 })}>
                    Centre across
                  </Button>
                  <Button className="h-7 flex-1 text-xs" onClick={() => update(selected.id, { cy: H / 2 })}>
                    Centre down
                  </Button>
                </div>
              </div>

              <label className="block">
                <span className="flex items-baseline justify-between">
                  <span className={labelClass}>Opacity</span>
                  <span className="text-xs text-ink-faint tabular-nums">{Math.round(selected.opacity * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={Math.round(selected.opacity * 100)}
                  onChange={(e) => update(selected.id, { opacity: Number(e.target.value) / 100 }, false)}
                  onPointerUp={() => setDirty(true)}
                  onKeyUp={() => setDirty(true)}
                  className="w-full accent-accent-600"
                />
              </label>
              {selected.vrot !== 0 && (
                <p className="text-xs text-ink-faint">This object was placed before the page was turned, so it can be moved but not resized here.</p>
              )}
            </>
          )}
        </aside>
      </div>
    </Dialog>
  );
}
