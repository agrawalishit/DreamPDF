import type { ShapeType } from './types';

/**
 * Shapes as paths for a box of any size, y down from its top-left corner. The screen and the
 * export both draw exactly this.
 */

/** The shapes offered, in menu order. */
export const SHAPES: { id: ShapeType; label: string }[] = [
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'rounded', label: 'Rounded rectangle' },
  { id: 'oval', label: 'Oval' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'rightTriangle', label: 'Right triangle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'pentagon', label: 'Pentagon' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'arrowRight', label: 'Right arrow' },
  { id: 'arrowLeft', label: 'Left arrow' },
  { id: 'arrowUp', label: 'Up arrow' },
  { id: 'arrowDown', label: 'Down arrow' },
  { id: 'star4', label: 'Four-point star' },
  { id: 'star5', label: 'Five-point star' },
  { id: 'star6', label: 'Six-point star' },
  { id: 'calloutRound', label: 'Rounded speech bubble' },
  { id: 'calloutOval', label: 'Oval speech bubble' },
  { id: 'calloutCloud', label: 'Cloud speech bubble' },
  { id: 'heart', label: 'Heart' },
  { id: 'lightning', label: 'Lightning' },
];

type Pt = readonly [number, number];

const CIRCLE = 0.5523;

const polygon = (pts: readonly Pt[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ') + ' Z';

/** Points round the box's ellipse, starting at the top. */
function ring(n: number, inner?: number): Pt[] {
  const count = inner === undefined ? n : n * 2;
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * 2 * Math.PI - Math.PI / 2;
    const r = inner !== undefined && i % 2 ? inner : 1;
    return [0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)] as const;
  });
}

const ellipse = (cx: number, cy: number, rx: number, ry: number) => {
  const [kx, ky] = [rx * CIRCLE, ry * CIRCLE];
  return (
    `M ${cx} ${cy - ry} C ${cx + kx} ${cy - ry} ${cx + rx} ${cy - ky} ${cx + rx} ${cy} ` +
    `C ${cx + rx} ${cy + ky} ${cx + kx} ${cy + ry} ${cx} ${cy + ry} ` +
    `C ${cx - kx} ${cy + ry} ${cx - rx} ${cy + ky} ${cx - rx} ${cy} ` +
    `C ${cx - rx} ${cy - ky} ${cx - kx} ${cy - ry} ${cx} ${cy - ry} Z`
  );
};

/** A rounded box in real units; `tail` adds a pointer along the bottom edge. */
function roundedBox(w: number, h: number, r: number, tail?: { from: number; to: number; tip: Pt }) {
  const k = r * (1 - CIRCLE);
  const bottom = tail ? `L ${tail.to} ${h} L ${tail.tip[0]} ${tail.tip[1]} L ${tail.from} ${h} ` : '';
  return (
    `M ${r} 0 L ${w - r} 0 C ${w - k} 0 ${w} ${k} ${w} ${r} L ${w} ${h - r} ` +
    `C ${w} ${h - k} ${w - k} ${h} ${w - r} ${h} ${bottom}L ${r} ${h} ` +
    `C ${k} ${h} 0 ${h - k} 0 ${h - r} L 0 ${r} C 0 ${k} ${k} 0 ${r} 0 Z`
  );
}

/** Bulges joined round an ellipse. */
function cloud(cx: number, cy: number, rx: number, ry: number, bumps: number) {
  const at = (a: number, k: number): Pt => [cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)];
  const step = (2 * Math.PI) / bumps;
  const start = at(-Math.PI / 2, 0.86);
  let d = `M ${start[0]} ${start[1]}`;
  for (let i = 0; i < bumps; i++) {
    const a0 = -Math.PI / 2 + i * step;
    const [c1x, c1y] = at(a0 + step * 0.1, 1.2);
    const [c2x, c2y] = at(a0 + step * 0.9, 1.2);
    const [x, y] = at(a0 + step, 0.86);
    d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${x} ${y}`;
  }
  return d + ' Z';
}

const scaled = (points: readonly Pt[], w: number, h: number): Pt[] => points.map(([x, y]) => [x * w, y * h]);

const POLYGONS: Partial<Record<ShapeType, readonly Pt[]>> = {
  rectangle: [[0, 0], [1, 0], [1, 1], [0, 1]],
  triangle: [[0.5, 0], [1, 1], [0, 1]],
  rightTriangle: [[0, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  pentagon: ring(5),
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  arrowRight: [[0, 0.25], [0.55, 0.25], [0.55, 0], [1, 0.5], [0.55, 1], [0.55, 0.75], [0, 0.75]],
  arrowLeft: [[1, 0.25], [0.45, 0.25], [0.45, 0], [0, 0.5], [0.45, 1], [0.45, 0.75], [1, 0.75]],
  arrowUp: [[0.25, 1], [0.25, 0.45], [0, 0.45], [0.5, 0], [1, 0.45], [0.75, 0.45], [0.75, 1]],
  arrowDown: [[0.25, 0], [0.25, 0.55], [0, 0.55], [0.5, 1], [1, 0.55], [0.75, 0.55], [0.75, 0]],
  star4: ring(4, 0.38),
  star5: ring(5, 0.42),
  star6: ring(6, 0.58),
  lightning: [[0.42, 0], [0.74, 0.27], [0.58, 0.34], [0.84, 0.6], [0.66, 0.66], [1, 1], [0.42, 0.74], [0.56, 0.67], [0.2, 0.45], [0.38, 0.37], [0, 0.17]],
};

/** A path for a shape in a box of `w` x `h`. */
export function shapePath(type: ShapeType, w: number, h: number): string {
  const points = POLYGONS[type];
  if (points) return polygon(scaled(points, w, h));
  const r = Math.min(w, h);
  switch (type) {
    case 'rounded':
      return roundedBox(w, h, r * 0.16);
    case 'oval':
      return ellipse(w / 2, h / 2, w / 2, h / 2);
    case 'calloutRound':
      return roundedBox(w, h * 0.78, r * 0.14, { from: w * 0.2, to: w * 0.38, tip: [w * 0.14, h] });
    case 'calloutOval': {
      // Traced in points so the tail joins the ellipse as one outline.
      const [ry, cy] = [h * 0.39, h * 0.39];
      const body = Array.from({ length: 72 }, (_, i): Pt => {
        const a = Math.PI * 0.8 - (i / 71) * Math.PI * 1.75;
        return [w / 2 + (w / 2) * Math.cos(a), cy + ry * Math.sin(a)];
      });
      return polygon([...body, [w * 0.14, h]]);
    }
    case 'calloutCloud':
      return [
        cloud(w / 2, h * 0.38, w * 0.45, h * 0.33, 10),
        ellipse(w * 0.27, h * 0.82, w * 0.06, h * 0.045),
        ellipse(w * 0.16, h * 0.94, w * 0.035, h * 0.03),
      ].join(' ');
    default: {
      // heart
      const c = (x: number, y: number) => `${x * w} ${y * h}`;
      return (
        `M ${c(0.5, 1)} C ${c(0.15, 0.72)} ${c(0, 0.5)} ${c(0, 0.3)} ` +
        `C ${c(0, 0.12)} ${c(0.13, 0)} ${c(0.28, 0)} C ${c(0.38, 0)} ${c(0.46, 0.06)} ${c(0.5, 0.15)} ` +
        `C ${c(0.54, 0.06)} ${c(0.62, 0)} ${c(0.72, 0)} C ${c(0.87, 0)} ${c(1, 0.12)} ${c(1, 0.3)} ` +
        `C ${c(1, 0.5)} ${c(0.85, 0.72)} ${c(0.5, 1)} Z`
      );
    }
  }
}
