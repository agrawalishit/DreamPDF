/**
 * Page geometry, mirroring pdf.js's PageViewport (which pdf.js doesn't export).
 * Maps PDF user space (points, y up) to viewport space (CSS px at `scale`, y down)
 * for a page shown with a given total rotation.
 */

export interface PageInfo {
  /** MediaBox/CropBox as [x1, y1, x2, y2] in user space. */
  view: number[];
  /** The page's own /Rotate. */
  rotate: number;
}

export interface Viewport {
  width: number;
  height: number;
  /** [a, b, c, d, e, f]: PDF -> viewport. */
  transform: number[];
}

export const DEFAULT_PAGE: PageInfo = { view: [0, 0, 595.28, 841.89], rotate: 0 };

export function viewport(info: PageInfo, rotation: number, scale = 1): Viewport {
  const [x1, y1, x2, y2] = info.view as [number, number, number, number];
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const r = (((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const MATRICES: Record<number, [number, number, number, number]> = {
    0: [1, 0, 0, -1],
    90: [0, 1, 1, 0],
    180: [-1, 0, 0, 1],
    270: [0, -1, -1, 0],
  };
  const [a, b, c, d] = MATRICES[r]!;
  const sideways = a === 0;
  const offX = (sideways ? Math.abs(cy - y1) : Math.abs(cx - x1)) * scale;
  const offY = (sideways ? Math.abs(cx - x1) : Math.abs(cy - y1)) * scale;
  const w = Math.abs(x2 - x1) * scale;
  const h = Math.abs(y2 - y1) * scale;
  return {
    width: sideways ? h : w,
    height: sideways ? w : h,
    transform: [
      a * scale,
      b * scale,
      c * scale,
      d * scale,
      offX - a * scale * cx - c * scale * cy,
      offY - b * scale * cx - d * scale * cy,
    ],
  };
}

/** Viewport point -> PDF user space point. */
export function toPdfPoint(vp: Viewport, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
  const det = a * d - b * c;
  return [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det];
}

/** Total rotation shown on screen for a page ref. */
export const totalRotation = (info: PageInfo, extra: number) => (info.rotate + extra) % 360;
