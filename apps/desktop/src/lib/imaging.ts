import type { ImageRecoder, Source } from '@dreampdf/engine';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PAGE_ANNOTATIONS, getPage } from './thumbnails';

/**
 * Pixel work for the page tools (compress, crop, straighten, enhance, PDF → image).
 * Everything runs on canvases in the webview: nothing leaves the device.
 */

/** Keep canvases under this many pixels (memory, and browser canvas limits). */
export const MAX_PIXELS = 24_000_000;

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Free a canvas's backing store right away (they can be tens of MB). */
export const release = (c: HTMLCanvasElement) => {
  c.width = c.height = 0;
};

export const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

/** Visible page size in points (own /Rotate plus `extra`), without rendering. */
export async function visibleSize(source: Source, pageIndex: number, extra = 0) {
  const page = await getPage(source, pageIndex);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + extra) % 360 });
  return { width: vp.width, height: vp.height };
}

/**
 * Render a page as you'd see it (own /Rotate plus `extra` degrees) at `scale` pixels per
 * point, capped at MAX_PIXELS. Returns the canvas and the scale actually used.
 */
export async function renderPage(source: Source, pageIndex: number, scale: number, extra = 0, maxPixels = MAX_PIXELS) {
  const page = await getPage(source, pageIndex);
  const rotation = (page.rotate + extra) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const s = Math.min(scale, Math.sqrt(maxPixels / (base.width * base.height)));
  const vp = page.getViewport({ scale: s, rotation });
  const canvas = canvasOf(vp.width, vp.height);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: vp, annotationMode: PAGE_ANNOTATIONS }).promise;
  return { canvas, scale: s };
}

export async function toBytes(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg', quality?: number) {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  if (!blob) throw new Error('Could not encode the image.');
  return new Uint8Array(await blob.arrayBuffer());
}

export async function toUrl(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg' = 'image/jpeg', quality = 0.9) {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  if (!blob) throw new Error('Could not encode the image.');
  return URL.createObjectURL(blob);
}

/** Let the UI breathe between heavy steps (busy text, progress bars). */
export const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

// ---- compress ---------------------------------------------------------------

/** Re-encodes a PDF's images as JPEG for `compressPdf`: scaled to the DPI budget, optionally grey. */
export function makeRecoder(opts: { quality: number; gray: boolean }): ImageRecoder {
  return async (img) => {
    let src: CanvasImageSource;
    let close = () => {};
    if (img.format === 'jpeg') {
      try {
        const bmp = await createImageBitmap(new Blob([img.data as BlobPart], { type: 'image/jpeg' }), {
          imageOrientation: 'none',
        });
        src = bmp;
        close = () => bmp.close();
      } catch {
        return null; // a JPEG flavour the browser can't decode: keep it
      }
    } else {
      const c = canvasOf(img.width, img.height);
      const data = new ImageData(img.width, img.height);
      const px = data.data;
      const n = img.width * img.height;
      if (img.channels === 3) {
        for (let i = 0, j = 0; i < n; i++, j += 3) {
          px[i * 4] = img.data[j]!;
          px[i * 4 + 1] = img.data[j + 1]!;
          px[i * 4 + 2] = img.data[j + 2]!;
          px[i * 4 + 3] = 255;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const v = img.data[i]!;
          px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
          px[i * 4 + 3] = 255;
        }
      }
      ctx2d(c).putImageData(data, 0, 0);
      src = c;
      close = () => release(c);
    }
    const scale = Math.min(1, img.maxSide / Math.max(img.width, img.height));
    const out = canvasOf(img.width * scale, img.height * scale);
    const ctx = ctx2d(out);
    ctx.imageSmoothingQuality = 'high';
    if (opts.gray) ctx.filter = 'grayscale(1)';
    ctx.drawImage(src, 0, 0, out.width, out.height);
    close();
    const data = await toBytes(out, 'image/jpeg', opts.quality);
    const res = { data, width: out.width, height: out.height };
    release(out);
    return res;
  };
}

// ---- crop helpers -----------------------------------------------------------

/**
 * Bounding box of the page's content (anything noticeably darker than paper), as fractions
 * of the canvas [left, top, right, bottom], with a little breathing room. Null if blank.
 */
export function contentBounds(canvas: HTMLCanvasElement): [number, number, number, number] | null {
  const w = canvas.width;
  const h = canvas.height;
  const { data } = ctx2d(canvas).getImageData(0, 0, w, h);
  // Ignore a thin frame: scanner edges and shadows hug the border.
  const edgeX = Math.round(w * 0.006);
  const edgeY = Math.round(h * 0.006);
  let l = w;
  let t = h;
  let r = -1;
  let b = -1;
  for (let y = edgeY; y < h - edgeY; y++) {
    for (let x = edgeX; x < w - edgeX; x++) {
      const i = (y * w + x) * 4;
      if (data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114 < 200) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
    }
  }
  if (r < 0) return null;
  const pad = 0.015;
  return [Math.max(0, l / w - pad), Math.max(0, t / h - pad), Math.min(1, (r + 1) / w + pad), Math.min(1, (b + 1) / h + pad)];
}

// ---- straighten (perspective) -------------------------------------------------

export type Pt = [number, number];
type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Homography mapping the 4 points `from` onto `to`. */
export function homography(from: Pt[], to: Pt[]): Mat3 {
  // Solve the 8x8 system for h11..h32 (h33 = 1).
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]!;
    const [u, v] = to[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    [A[c], A[p]] = [A[p]!, A[c]!];
    const piv = A[c]![c]!;
    if (Math.abs(piv) < 1e-12) throw new Error('Those corners don’t form a usable shape.');
    for (let k = c; k < 9; k++) A[c]![k]! /= piv;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r]![c]!;
      if (f) for (let k = c; k < 9; k++) A[r]![k]! -= f * A[c]![k]!;
    }
  }
  const h = A.map((row) => row[8]!);
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1];
}

export function applyH(m: Mat3, x: number, y: number): Pt {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Output size for flattening quad `q` (TL, TR, BR, BL): the longer of each pair of opposite sides. */
export function flatSize(q: Pt[]): { w: number; h: number } {
  const [tl, tr, br, bl] = q as [Pt, Pt, Pt, Pt];
  return { w: Math.max(dist(tl, tr), dist(bl, br)), h: Math.max(dist(tl, bl), dist(tr, br)) };
}

/**
 * Flatten the quadrilateral `q` (TL, TR, BR, BL, in canvas pixels) of `src` into a
 * `w` x `h` rectangle (bilinear sampling). Returns the canvas and the src → output mapping.
 */
export function warpQuad(src: HTMLCanvasElement, q: Pt[], w: number, h: number) {
  const W = Math.round(w);
  const H = Math.round(h);
  const rect: Pt[] = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];
  const back = homography(rect, q); // output pixel -> source pixel
  const sw = src.width;
  const sh = src.height;
  const s = ctx2d(src).getImageData(0, 0, sw, sh).data;
  const out = canvasOf(W, H);
  const img = new ImageData(W, H);
  const o = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [fx, fy] = applyH(back, x + 0.5, y + 0.5);
      const sx = Math.min(sw - 1.001, Math.max(0, fx - 0.5));
      const sy = Math.min(sh - 1.001, Math.max(0, fy - 0.5));
      const x0 = sx | 0;
      const y0 = sy | 0;
      const ax = sx - x0;
      const ay = sy - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;
      const k = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = s[i00 + c]! + (s[i10 + c]! - s[i00 + c]!) * ax;
        const bot = s[i01 + c]! + (s[i11 + c]! - s[i01 + c]!) * ax;
        o[k + c] = top + (bot - top) * ay;
      }
      o[k + 3] = 255;
    }
  }
  ctx2d(out).putImageData(img, 0, 0);
  return { canvas: out, forward: homography(q, rect) };
}

// ---- enhance for print -------------------------------------------------------

export type ColorMode = 'color' | 'gray' | 'bw';

export interface EnhanceOptions {
  /** 0..1: even out lighting and turn the paper white. */
  background: number;
  /** 0..1: darker, bolder text. */
  darken: number;
  /** 0..1: crisper edges. */
  sharpen: number;
  mode: ColorMode;
}

export const DEFAULT_ENHANCE: EnhanceOptions = { background: 0.7, darken: 0.4, sharpen: 0.5, mode: 'color' };

/**
 * Clean up a rendered page for printing, in place: estimate the paper colour across the page
 * (shadows, yellowing) and divide it out, push the paper to white, darken strokes, sharpen,
 * then optionally go grey or black & white. `dpi` scales the sharpening radius.
 */
export function enhanceCanvas(canvas: HTMLCanvasElement, opts: EnhanceOptions, dpi: number): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = ctx2d(canvas);
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;

  // 1. Paper colour: shrink the page a lot, take a local maximum (text is darker than paper,
  //    so it disappears), smooth, and scale back up.
  let bg: Uint8ClampedArray | null = null;
  if (opts.background > 0) {
    const sw = Math.max(16, Math.round(w / 24));
    const sh = Math.max(16, Math.round(h / 24));
    const small = canvasOf(sw, sh);
    const sc = ctx2d(small);
    sc.imageSmoothingQuality = 'high';
    sc.drawImage(canvas, 0, 0, sw, sh);
    let d = sc.getImageData(0, 0, sw, sh);
    for (let pass = 0; pass < 2; pass++) d = maxFilter(d);
    sc.putImageData(d, 0, 0);
    const big = canvasOf(w, h);
    const bc = ctx2d(big);
    bc.imageSmoothingQuality = 'high';
    bc.filter = 'blur(2px)';
    bc.drawImage(small, 0, 0, w, h);
    bg = bc.getImageData(0, 0, w, h).data;
    release(small);
    release(big);
  }

  // 2. Per-channel tone curve: white point + gamma (darken), as a lookup table.
  const white = 255 - 40 * opts.background;
  const gamma = 1 + 1.8 * opts.darken;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(Math.min(1, v / white), gamma);

  const k = opts.background;
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      let v = px[i + c]!;
      if (bg) {
        const n = Math.min(255, (v * 255) / Math.max(bg[i + c]!, 24));
        v = v + (n - v) * k;
      }
      px[i + c] = lut[v | 0]!;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 3. Unsharp mask.
  if (opts.sharpen > 0) {
    const blurred = canvasOf(w, h);
    const b = ctx2d(blurred);
    b.filter = `blur(${Math.max(0.7, dpi / 220).toFixed(2)}px)`;
    b.drawImage(canvas, 0, 0);
    const bd = b.getImageData(0, 0, w, h).data;
    release(blurred);
    const amount = 1.6 * opts.sharpen;
    for (let i = 0; i < px.length; i += 4) {
      for (let c = 0; c < 3; c++) px[i + c] = px[i + c]! + amount * (px[i + c]! - bd[i + c]!);
    }
  }

  // 4. Grey / black & white.
  if (opts.mode !== 'color') {
    const lum = new Uint8ClampedArray(px.length / 4);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) lum[j] = px[i]! * 0.299 + px[i + 1]! * 0.587 + px[i + 2]! * 0.114;
    const t = opts.mode === 'bw' ? otsu(lum) : -1;
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const v = t < 0 ? lum[j]! : lum[j]! > t ? 255 : 0;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** 3x3 per-channel maximum. */
function maxFilter(src: ImageData): ImageData {
  const { width: w, height: h, data: s } = src;
  const out = new ImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let m = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            const v = s[(yy * w + xx) * 4 + c]!;
            if (v > m) m = v;
          }
        }
        o[k + c] = m;
      }
      o[k + 3] = 255;
    }
  }
  return out;
}

/** Otsu's threshold for a greyscale histogram. */
function otsu(lum: Uint8ClampedArray): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of lum) hist[v]!++;
  const total = lum.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Render page `i` (0-based) of an open pdf.js document `width` px wide, as an object URL (PNG, so the preview adds no artifacts). */
export async function renderDocPageUrl(
  pdf: PDFDocumentProxy,
  i: number,
  width: number,
): Promise<{ url: string; ratio: number }> {
  const page = await pdf.getPage(i + 1);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / base.width });
  const canvas = canvasOf(vp.width, vp.height);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: vp }).promise;
  // High-quality JPEG: much faster to encode than PNG, and it adds no visible artifacts.
  const url = await toUrl(canvas, 'image/jpeg', 0.95);
  release(canvas);
  return { url, ratio: base.width / base.height };
}
