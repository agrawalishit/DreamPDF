/**
 * Reads the text in a picture with two small neural networks (PaddleOCR's PP-OCR): one finds
 * the lines of text, at any angle, the other reads each line. Pure (no DOM, no imports), so the
 * app's worker and `scripts/ocr-bench` run this very file; they pass in how to run a network.
 */

/** RGBA pixels, row by row. */
export interface Picture {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Networks {
  /** BGR planes of `width` x `height`, normalised -> how likely each pixel is text. */
  detect(planes: Float32Array, width: number, height: number): Promise<Float32Array>;
  /** A batch of BGR line pictures, 48 high -> per picture and step, a score per character. */
  recognise(planes: Float32Array, count: number, width: number): Promise<{ data: Float32Array; steps: number; classes: number }>;
  /** What each class means; class 0 is "nothing" and isn't in the list. */
  characters: string[];
}

type Pt = [number, number];

export interface Word {
  text: string;
  /** 0-100. */
  confidence: number;
  /** Baseline start and end, in the picture's pixels. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TextLine {
  words: Word[];
  /** 0-100, over its characters. */
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Height of the letters' line, in pixels. */
  height: number;
}

/** A found line: centre, half sizes, and the direction it runs in. */
interface Box {
  cx: number;
  cy: number;
  /** Length along the text and across it. */
  w: number;
  h: number;
  /** Unit vector along the text (right), y down. Across is (-uy, ux), downwards. */
  ux: number;
  uy: number;
  score: number;
}

const DET_THRESHOLD = 0.2;
const DET_BOX_SCORE = 0.45;
const DET_UNCLIP = 1.4;
const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 160;
const REC_MAX_WIDTH = 3200;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

// ---- finding the lines --------------------------------------------------------

/** Scale a picture (averaging when it gets smaller) into normalised BGR planes. */
function planesOf(p: Picture, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height * 3);
  const n = width * height;
  const sx = p.width / width;
  const sy = p.height / height;
  // A few samples per target pixel is plenty for finding text.
  const kx = Math.max(1, Math.min(3, Math.round(sx)));
  const ky = Math.max(1, Math.min(3, Math.round(sy)));
  const d = p.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < ky; j++) {
        const py = Math.min(p.height - 1, Math.floor((y + (j + 0.5) / ky) * sy));
        for (let i = 0; i < kx; i++) {
          const px = Math.min(p.width - 1, Math.floor((x + (i + 0.5) / kx) * sx));
          const o = (py * p.width + px) * 4;
          r += d[o]!;
          g += d[o + 1]!;
          b += d[o + 2]!;
        }
      }
      const k = 1 / (kx * ky * 255);
      const o = y * width + x;
      out[o] = (b * k - MEAN[0]!) / STD[0]!;
      out[n + o] = (g * k - MEAN[1]!) / STD[1]!;
      out[2 * n + o] = (r * k - MEAN[2]!) / STD[2]!;
    }
  }
  return out;
}

/** Convex hull (monotone chain) of points sorted by y then x. */
function hull(points: Pt[]): Pt[] {
  if (points.length < 3) return points;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: Pt[]) => {
    const out: Pt[] = [];
    for (const p of pts) {
      while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(points), ...half([...points].reverse())];
}

/** The smallest rectangle, at any angle, around a convex hull. */
function minRect(h: Pt[]): { cx: number; cy: number; w: number; h: number; ux: number; uy: number } {
  let best = { cx: h[0]![0], cy: h[0]![1], w: 1, h: 1, ux: 1, uy: 0 };
  let area = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i]!;
    const b = h[(i + 1) % h.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const [x, y] of h) {
      const u = x * ux + y * uy;
      const v = -x * uy + y * ux;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const w = u1 - u0;
    const hh = v1 - v0;
    if (w * hh < area) {
      area = w * hh;
      const u = (u0 + u1) / 2;
      const v = (v0 + v1) / 2;
      best = { cx: u * ux - v * uy, cy: u * uy + v * ux, w, h: hh, ux, uy };
    }
  }
  return best;
}

/** Text areas in a probability map, as rectangles running along their longer side. */
function boxesIn(prob: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const out: Box[] = [];
  for (let start = 0; start < prob.length; start++) {
    if (seen[start] || prob[start]! <= DET_THRESHOLD) continue;
    let count = 0;
    let sum = 0;
    const left = new Map<number, number>();
    const right = new Map<number, number>();
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      count++;
      sum += prob[i]!;
      const l = left.get(y);
      if (l === undefined || x < l) left.set(y, x);
      const r = right.get(y);
      if (r === undefined || x > r) right.set(y, x);
      const add = (j: number) => {
        if (!seen[j] && prob[j]! > DET_THRESHOLD) {
          seen[j] = 1;
          stack.push(j);
        }
      };
      if (x > 0) add(i - 1);
      if (x < width - 1) add(i + 1);
      if (y > 0) add(i - width);
      if (y < height - 1) add(i + width);
    }
    const score = sum / count;
    if (count < 12 || score < DET_BOX_SCORE) continue;
    // Pixel corners, so a thin line still has a height.
    const pts: Pt[] = [];
    for (const [y, x] of left) pts.push([x, y], [x, y + 1], [right.get(y)! + 1, y], [right.get(y)! + 1, y + 1]);
    pts.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const r = minRect(hull(pts));
    if (Math.min(r.w, r.h) < 2) continue;
    // The network marks a shrunken core of each line: grow it back.
    const grow = (r.w * r.h * DET_UNCLIP) / (2 * (r.w + r.h));
    let { w, h, ux, uy } = r;
    w += 2 * grow;
    h += 2 * grow;
    if (h > w) {
      [w, h] = [h, w];
      [ux, uy] = [-uy, ux];
    }
    if (ux < 0 || (Math.abs(ux) < 1e-6 && uy < 0)) {
      ux = -ux;
      uy = -uy;
    }
    out.push({ cx: r.cx, cy: r.cy, w, h, ux, uy, score });
  }
  return out;
}

export async function findLines(p: Picture, nets: Networks, longSide: number): Promise<Box[]> {
  const k = Math.min(longSide / Math.max(p.width, p.height), 1);
  const width = Math.max(32, Math.round((p.width * k) / 32) * 32);
  const height = Math.max(32, Math.round((p.height * k) / 32) * 32);
  const prob = await nets.detect(planesOf(p, width, height), width, height);
  const fx = p.width / width;
  const fy = p.height / height;
  return boxesIn(prob, width, height).map((b) => {
    // Rounding to 32 stretches a little; the angle is corrected with it.
    const ax = b.ux * fx;
    const ay = b.uy * fy;
    const s = Math.hypot(ax, ay);
    const across = Math.hypot(b.uy * fx, b.ux * fy);
    return { cx: b.cx * fx, cy: b.cy * fy, w: b.w * s, h: b.h * across, ux: ax / s, uy: ay / s, score: b.score };
  });
}

// ---- reading them -------------------------------------------------------------

interface Read {
  box: Box;
  text: string;
  /** Per character: its score and where its middle is along the box, 0-1. */
  scores: number[];
  at: number[];
  confidence: number;
}

const recWidth = (b: Box) => Math.min(REC_MAX_WIDTH, Math.max(16, Math.round((REC_HEIGHT * b.w) / b.h)));

/** Cut a box out of the picture, upright and 48 high, into `out` at `offset` (three planes of `stride`). */
function cut(p: Picture, b: Box, w: number, out: Float32Array, offset: number, stride: number) {
  const plane = stride * REC_HEIGHT;
  const vx = -b.uy;
  const vy = b.ux;
  const d = p.data;
  const x0 = b.cx - (b.ux * b.w) / 2 - (vx * b.h) / 2;
  const y0 = b.cy - (b.uy * b.w) / 2 - (vy * b.h) / 2;
  const du = b.w / w;
  const dv = b.h / REC_HEIGHT;
  // Averaging over what one target pixel covers keeps thin strokes when shrinking.
  const k = Math.max(1, Math.min(4, Math.round(Math.max(du, dv))));
  for (let y = 0; y < REC_HEIGHT; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let j = 0; j < k; j++) {
        const v = (y + (j + 0.5) / k) * dv;
        for (let i = 0; i < k; i++) {
          const u = (x + (i + 0.5) / k) * du;
          const px = x0 + b.ux * u + vx * v - 0.5;
          const py = y0 + b.uy * u + vy * v - 0.5;
          const cx = px < 0 ? 0 : px > p.width - 1 ? p.width - 1 : px;
          const cy = py < 0 ? 0 : py > p.height - 1 ? p.height - 1 : py;
          const ix = Math.min(p.width - 2, Math.floor(cx));
          const iy = Math.min(p.height - 2, Math.floor(cy));
          const tx = cx - ix;
          const ty = cy - iy;
          const o = (iy * p.width + ix) * 4;
          const o2 = o + p.width * 4;
          const a = (1 - tx) * (1 - ty);
          const c = tx * (1 - ty);
          const e = (1 - tx) * ty;
          const f = tx * ty;
          r += d[o]! * a + d[o + 4]! * c + d[o2]! * e + d[o2 + 4]! * f;
          g += d[o + 1]! * a + d[o + 5]! * c + d[o2 + 1]! * e + d[o2 + 5]! * f;
          bl += d[o + 2]! * a + d[o + 6]! * c + d[o2 + 2]! * e + d[o2 + 6]! * f;
        }
      }
      const n = 1 / (k * k * 127.5);
      const q = offset + y * stride + x;
      out[q] = bl * n - 1;
      out[plane + q] = g * n - 1;
      out[2 * plane + q] = r * n - 1;
    }
  }
}

const BATCH = 6;

/** Read boxes, similar lengths together. Results are in the order of `boxes`. */
async function readBoxes(p: Picture, boxes: Box[], nets: Networks): Promise<Read[]> {
  const out = new Array<Read>(boxes.length);
  const order = boxes.map((_, i) => i).sort((a, b) => recWidth(boxes[a]!) - recWidth(boxes[b]!));
  for (let s = 0; s < order.length; s += BATCH) {
    const group = order.slice(s, s + BATCH);
    const widths = group.map((i) => recWidth(boxes[i]!));
    const width = Math.max(REC_MIN_WIDTH, Math.ceil(Math.max(...widths) / 8) * 8);
    const size = 3 * REC_HEIGHT * width;
    const planes = new Float32Array(size * group.length);
    group.forEach((i, k) => cut(p, boxes[i]!, widths[k]!, planes, k * size, width));
    const { data, steps, classes } = await nets.recognise(planes, group.length, width);
    group.forEach((i, k) => {
      const box = boxes[i]!;
      let text = '';
      const scores: number[] = [];
      const at: number[] = [];
      let prev = 0;
      for (let t = 0; t < steps; t++) {
        const o = (k * steps + t) * classes;
        let top = 0;
        let max = -Infinity;
        for (let c = 0; c < classes; c++) {
          const v = data[o + c]!;
          if (v > max) {
            max = v;
            top = c;
          }
        }
        if (top && top !== prev) {
          const ch = nets.characters[top - 1] ?? '';
          for (const u of ch) {
            text += u;
            scores.push(max);
            at.push(Math.min(1, (((t + 0.5) / steps) * width) / widths[k]!));
          }
        } else if (top && scores.length && max > scores.at(-1)!) {
          scores[scores.length - 1] = max;
        }
        prev = top;
      }
      out[i] = { box, text, scores, at, confidence: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0 };
    });
  }
  return out;
}

const flipped = (b: Box): Box => ({ ...b, ux: -b.ux, uy: -b.uy });

/** How sure a set of readings is, weighted by length. */
function sure(reads: Read[]): number {
  let n = 0;
  let s = 0;
  for (const r of reads) {
    n += r.scores.length;
    s += r.scores.reduce((a, b) => a + b, 0);
  }
  return n ? s / n : 0;
}

/**
 * Turn every box the way the page reads. Most lines of a page run the same way, so a few of the
 * longest are read both ways round and the surer way wins for all of that direction.
 */
async function orient(p: Picture, boxes: Box[], nets: Networks): Promise<Box[]> {
  const long = boxes.filter((b) => b.w > b.h * 2.5);
  if (!long.length) return boxes;
  const length = (f: (b: Box) => boolean) => long.filter(f).reduce((n, b) => n + b.w, 0);
  const sideways = length((b) => Math.abs(b.uy) > 0.71) > length((b) => Math.abs(b.ux) >= 0.71);
  const along = (b: Box) => Math.abs(b.uy) > 0.71 === sideways;
  // Everything in the page's direction points the same way first (boxes as squares may not).
  const base = boxes.map((b) => (sideways && Math.abs(b.uy) > 0.71 && b.uy < 0 ? flipped(b) : b));
  const sample = base
    .filter((b) => along(b) && b.w > b.h * 2.5)
    .sort((a, b) => b.w - a.w)
    .slice(0, BATCH)
    // Part of each line is enough to tell.
    .map((b) => ({ ...b, w: Math.min(b.w, b.h * 8) }));
  const one = sure(await readBoxes(p, sample, nets));
  const two = sure(await readBoxes(p, sample.map(flipped), nets));
  const turn = two > one + 0.02;
  return base.map((b) => {
    if (along(b)) return turn ? flipped(b) : b;
    // Boxes across the page's direction: short ones (a digit, "I") are really upright.
    if (b.w < b.h * 2.5) {
      const [ux, uy] = sideways ? (turn ? [0, -1] : [0, 1]) : turn ? [-1, 0] : [1, 0];
      return { ...b, w: b.h, h: b.w, ux: ux!, uy: uy! };
    }
    return b;
  });
}

const toLine = (r: Read): TextLine => {
  const { box: b } = r;
  // Letters stand on a line about a fifth up from the box's bottom.
  const base = 0.28;
  const bx = b.cx - b.uy * b.h * base;
  const by = b.cy + b.ux * b.h * base;
  const spot = (t: number): Pt => [bx + b.ux * b.w * (t - 0.5), by + b.uy * b.w * (t - 0.5)];
  // The grown edge on either end isn't text.
  const pad = Math.min(0.2, (b.h * 0.22) / b.w);
  const words: Word[] = [];
  const chars = [...r.text];
  // A character's edges are halfway to its neighbours.
  const edge = (i: number) => (i <= 0 ? pad : i >= chars.length ? 1 - pad : (r.at[i - 1]! + r.at[i]!) / 2);
  let from = 0;
  const flush = (to: number) => {
    if (to > from) {
      const [x0, y0] = spot(from === 0 ? pad : Math.max(pad, edge(from)));
      const [x1, y1] = spot(to === chars.length ? 1 - pad : Math.min(1 - pad, edge(to)));
      const s = r.scores.slice(from, to);
      words.push({ text: chars.slice(from, to).join(''), confidence: (100 * s.reduce((a, v) => a + v, 0)) / s.length, x0, y0, x1, y1 });
    }
    from = to + 1;
  };
  chars.forEach((c, i) => {
    if (!c.trim()) flush(i);
  });
  flush(chars.length);
  const first = words[0];
  const last = words.at(-1);
  return {
    words,
    confidence: 100 * r.confidence,
    x0: first?.x0 ?? b.cx,
    y0: first?.y0 ?? b.cy,
    x1: last?.x1 ?? b.cx,
    y1: last?.y1 ?? b.cy,
    height: b.h * 0.8,
  };
};

/** Every line of text in a picture, in no particular order. */
export async function readPicture(p: Picture, nets: Networks, longSide = 1600): Promise<TextLine[]> {
  const boxes = await findLines(p, nets, longSide);
  if (!boxes.length) return [];
  const reads = await readBoxes(p, await orient(p, boxes, nets), nets);
  return reads.map(toLine).filter((l) => l.words.length);
}
