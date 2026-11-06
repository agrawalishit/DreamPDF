import { boxFrame, type Annotation } from '@dreampdf/engine';
import { type Viewport } from './geometry';

/** Things a mark's edges snap to, in visible page points. */
export interface SnapTargets {
  xs: number[];
  ys: number[];
}

/** Guides on a page, in visible page points. */
export interface Guides {
  /** Vertical lines. */
  x: number[];
  /** Horizontal lines. */
  y: number[];
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** PDF user space -> visible page points. */
export function project(vp: Viewport, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
  return [a * x + c * y + e, b * x + d * y + f];
}

/** Marks that store three corners of a box. */
export const isBoxMark = (a: Pick<Annotation, 'kind'>) => a.kind === 'text' || a.kind === 'image' || a.kind === 'shape';

/** The points that outline a mark: all four corners of a box, every point of a stroke. */
function outlinePoints(a: Pick<Annotation, 'kind' | 'points'>): number[] {
  if (!isBoxMark(a)) return a.points;
  const [x = 0, y = 0, rx = 0, ry = 0, bx = 0, by = 0] = a.points;
  return [x, y, rx, ry, bx, by, rx + bx - x, ry + by - y];
}

/** A mark's upright bounds on the page as seen. */
export function visibleBounds(a: Pick<Annotation, 'kind' | 'points'>, vp: Viewport): Bounds {
  const pts = outlinePoints(a);
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [x, y] = project(vp, pts[i]!, pts[i + 1]!);
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/** Page edges and centre lines, the other marks' edges and centres, and any guides. */
export function snapTargets(vp: Viewport, others: Annotation[], guides?: Guides): SnapTargets {
  const xs = [0, vp.width / 2, vp.width, ...(guides?.x ?? [])];
  const ys = [0, vp.height / 2, vp.height, ...(guides?.y ?? [])];
  for (const a of others) {
    const b = visibleBounds(a, vp);
    xs.push(b.x0, (b.x0 + b.x1) / 2, b.x1);
    ys.push(b.y0, (b.y0 + b.y1) / 2, b.y1);
  }
  return { xs, ys };
}

export interface Snapped {
  /** How far to shift. */
  delta: number;
  /** Targets that line up after shifting, to draw. */
  lines: number[];
}

/** The smallest shift (within `reach`) that lines one of `edges` up with a target. */
export function snapAxis(edges: number[], targets: number[], reach: number): Snapped {
  let delta = 0;
  let best = reach;
  for (const e of edges) {
    for (const t of targets) {
      const d = Math.abs(t - e);
      if (d < best) {
        best = d;
        delta = t - e;
      }
    }
  }
  if (best === reach) return { delta: 0, lines: [] };
  const lines = targets.filter((t) => edges.some((e) => Math.abs(e + delta - t) < 0.01));
  return { delta, lines: [...new Set(lines)] };
}

/** Where a box is on the page as seen. `x`/`y` are its centre; `angle` is clockwise, in radians. */
export interface BoxPlace {
  cx: number;
  cy: number;
  width: number;
  height: number;
  angle: number;
}

export function boxPlace(points: number[], vp: Viewport): BoxPlace {
  const f = boxFrame(points);
  const [x0, y0] = project(vp, f.x, f.y);
  const [x1, y1] = project(vp, f.x + f.ux * f.width, f.y + f.uy * f.width);
  const [x2, y2] = project(vp, f.x + f.vx * f.height, f.y + f.vy * f.height);
  return { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, width: f.width, height: f.height, angle: Math.atan2(y1 - y0, x1 - x0) };
}

/** The visible corners (top-left, top-right, bottom-left) of a placed box. */
export function placeCorners({ cx, cy, width, height, angle }: BoxPlace): [number, number][] {
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const [vx, vy] = [-uy, ux];
  const x = cx - (ux * width + vx * height) / 2;
  const y = cy - (uy * width + vy * height) / 2;
  return [
    [x, y],
    [x + ux * width, y + uy * width],
    [x + vx * height, y + vy * height],
  ];
}
