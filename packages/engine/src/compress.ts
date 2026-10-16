import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { loadPdf } from './export';

/**
 * An image found in a PDF, handed to the app to re-encode. The engine can't decode or
 * encode images itself (that needs a platform: canvas on desktop), so it only finds them,
 * unpacks what it can, and puts the result back.
 */
export interface RawImage {
  width: number;
  height: number;
  /** 'jpeg': `data` is a JPEG file. 'pixels': 8-bit samples, `channels` per pixel, row by row. */
  format: 'jpeg' | 'pixels';
  channels: 1 | 3;
  data: Uint8Array;
  /**
   * Longest side (pixels) worth keeping: the longest side of the largest page it's drawn
   * on, at the target DPI. Infinity when it isn't drawn on a page directly.
   */
  maxSide: number;
}

/** A re-encoded image (always a JPEG), or null to keep the original. */
export interface RecodedImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export type ImageRecoder = (img: RawImage) => Promise<RecodedImage | null>;

export interface CompressOptions {
  /** Images are scaled down to at most this resolution on the pages that use them. */
  dpi: number;
  recode: ImageRecoder;
  onProgress?(done: number, total: number): void;
}

export interface CompressResult {
  bytes: Uint8Array;
  /** Images found / re-encoded smaller. */
  images: number;
  recoded: number;
}

const N = (s: string) => PDFName.of(s);
/** A new image only replaces the old one if it's at least this much smaller. */
const MIN_SAVING = 0.9;
const LOSSLESS = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']);

const isImage = (o: PDFObject | undefined): o is PDFRawStream =>
  o instanceof PDFRawStream && o.dict.lookup(N('Subtype')) === N('Image');

/** For each image (by object ref), the longest side it's worth keeping at `dpi`. */
function imageBudgets(doc: Awaited<ReturnType<typeof loadPdf>>, dpi: number): Map<string, number> {
  const budget = new Map<string, number>();
  const ctx = doc.context;
  const walk = (res: PDFDict | undefined, allowed: number, seen: Set<string>) => {
    const xobjects = res?.lookupMaybe(N('XObject'), PDFDict);
    if (!xobjects) return;
    for (const [, value] of xobjects.entries()) {
      if (!(value instanceof PDFRef)) continue;
      const key = value.toString();
      const obj = ctx.lookup(value);
      if (isImage(obj)) {
        budget.set(key, Math.max(budget.get(key) ?? 0, allowed));
      } else if (obj instanceof PDFStream && obj.dict.lookup(N('Subtype')) === N('Form') && !seen.has(key)) {
        seen.add(key);
        walk(obj.dict.lookupMaybe(N('Resources'), PDFDict), allowed, seen);
      }
    }
  };
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const allowed = Math.ceil((Math.max(width, height) / 72) * dpi);
    walk(page.node.Resources(), allowed, new Set());
  }
  return budget;
}

/** Undo PNG row filters (Predictor >= 10) on decoded bytes. */
function unpredictPng(data: Uint8Array, rowBytes: number, bpp: number): Uint8Array | null {
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)]!;
    const src = r * (rowBytes + 1) + 1;
    const dst = r * rowBytes;
    const up = dst - rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const x = data[src + i]!;
      const a = i >= bpp ? out[dst + i - bpp]! : 0;
      const b = r > 0 ? out[up + i]! : 0;
      const c = r > 0 && i >= bpp ? out[up + i - bpp]! : 0;
      let v: number;
      switch (type) {
        case 0:
          v = x;
          break;
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          return null;
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

/** Colour channels of an image colour space we can handle (gray/RGB, incl. ICC-based), else null. */
function channelsOf(cs: PDFObject | undefined): 1 | 3 | null {
  if (cs === N('DeviceRGB') || cs === N('CalRGB')) return 3;
  if (cs === N('DeviceGray') || cs === N('CalGray')) return 1;
  if (cs instanceof PDFArray && cs.lookup(0) === N('ICCBased')) {
    const profile = cs.lookup(1);
    const n = profile instanceof PDFStream ? profile.dict.lookup(N('N')) : undefined;
    const count = n instanceof PDFNumber ? n.asNumber() : 0;
    return count === 3 ? 3 : count === 1 ? 1 : null;
  }
  if (cs instanceof PDFArray && (cs.lookup(0) === N('CalRGB') || cs.lookup(0) === N('CalGray'))) {
    return cs.lookup(0) === N('CalRGB') ? 3 : 1;
  }
  return null;
}

/** Unpack an image stream into something the app can decode, or null if we can't. */
function unpack(stream: PDFRawStream): Omit<RawImage, 'maxSide'> | null {
  const d = stream.dict;
  const num = (k: string) => {
    const v = d.lookup(N(k));
    return v instanceof PDFNumber ? v.asNumber() : undefined;
  };
  // Stencil masks, colour-key masks and custom decode ranges don't survive JPEG.
  if (d.lookup(N('ImageMask')) === PDFBool.True || d.has(N('Mask')) || d.has(N('Decode'))) return null;
  if (num('BitsPerComponent') !== 8) return null;
  const width = num('Width');
  const height = num('Height');
  if (!width || !height) return null;
  const channels = channelsOf(d.lookup(N('ColorSpace')));
  if (!channels) return null;

  const f = d.lookup(N('Filter'));
  const filters = f instanceof PDFName ? [f.decodeText()] : f instanceof PDFArray ? f.asArray().map((x) => (x as PDFName).decodeText?.() ?? '') : [];

  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    return { width, height, channels, format: 'jpeg', data: stream.contents };
  }
  if (!filters.every((x) => LOSSLESS.has(x))) return null; // JPX, JBIG2, CCITT: leave alone

  let data: Uint8Array;
  try {
    data = decodePDFRawStream(stream).decode();
  } catch {
    return null;
  }
  const parms = d.lookup(N('DecodeParms'));
  const p = parms instanceof PDFDict ? parms : parms instanceof PDFArray ? parms.lookupMaybe(filters.length - 1, PDFDict) : undefined;
  const predictor = p?.lookup(N('Predictor'));
  const pred = predictor instanceof PDFNumber ? predictor.asNumber() : 1;
  if (pred >= 10) {
    const un = unpredictPng(data, width * channels, channels);
    if (!un) return null;
    data = un;
  } else if (pred !== 1) {
    return null; // TIFF predictor: rare, skip
  }
  if (data.length < width * height * channels) return null;
  return { width, height, channels, format: 'pixels', data };
}

/**
 * Make a PDF smaller by re-encoding its images (scaled down to `dpi` on the pages that use
 * them, as JPEG via `recode`) and packing objects into object streams. Text and vector
 * content are untouched. Images that wouldn't get meaningfully smaller are kept as they are.
 */
export async function compressPdf(bytes: Uint8Array, opts: CompressOptions): Promise<CompressResult> {
  const doc = await loadPdf(bytes);
  const ctx = doc.context;
  const budgets = imageBudgets(doc, opts.dpi);

  // Soft masks are images too, but they're alpha channels: leave them lossless.
  const masks = new Set<string>();
  const all = ctx.enumerateIndirectObjects();
  for (const [, obj] of all) {
    if (!isImage(obj)) continue;
    const sm = obj.dict.get(N('SMask'));
    if (sm instanceof PDFRef) masks.add(sm.toString());
  }
  const images = all.filter(([ref, obj]) => isImage(obj) && !masks.has(ref.toString())) as [PDFRef, PDFRawStream][];

  let recoded = 0;
  for (const [i, [ref, stream]] of images.entries()) {
    opts.onProgress?.(i, images.length);
    const raw = unpack(stream);
    if (!raw || raw.width * raw.height < 64 * 64) continue;
    const result = await opts.recode({ ...raw, maxSide: budgets.get(ref.toString()) ?? Infinity });
    if (!result || result.data.length >= stream.contents.length * MIN_SAVING) continue;

    const old = stream.dict;
    const cs = old.lookup(N('ColorSpace'));
    const dict = ctx.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: result.width,
      Height: result.height,
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    });
    // A JPEG from the app is always RGB; keep an RGB ICC profile, else plain RGB.
    dict.set(N('ColorSpace'), cs instanceof PDFArray && channelsOf(cs) === 3 ? old.get(N('ColorSpace'))! : N('DeviceRGB'));
    for (const k of ['SMask', 'Intent', 'Interpolate', 'Metadata', 'OC']) {
      const v = old.get(N(k));
      if (v) dict.set(N(k), v);
    }
    ctx.assign(ref, PDFRawStream.of(dict, result.data));
    recoded++;
  }
  opts.onProgress?.(images.length, images.length);
  return { bytes: await doc.save({ useObjectStreams: true }), images: images.length, recoded };
}
