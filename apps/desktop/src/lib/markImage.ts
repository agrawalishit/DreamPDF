import { boxFrame, type Annotation, type MarkImage, type PageRef } from '@dreampdf/engine';

const MAX_BAKED_SIDE = 4096;

const urls = new WeakMap<Uint8Array, string>();

/** Object URL for a picture's bytes (one per picture, however many marks share it). */
export function imageUrl(img: Pick<MarkImage, 'bytes' | 'mime'>): string {
  let url = urls.get(img.bytes);
  if (!url) {
    url = URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.mime }));
    urls.set(img.bytes, url);
  }
  return url;
}

/**
 * The soft mask for a picture in a box of `width` x `height`, or null if it needs none.
 * A rounded rectangle, inset by the feather and blurred out to the box edge. The screen
 * (an SVG mask) and the export (a canvas) both draw exactly this.
 */
export function imageMask(width: number, height: number, img: Pick<MarkImage, 'radius' | 'feather'>) {
  if (img.radius <= 0 && img.feather <= 0) return null;
  const short = Math.min(width, height);
  const inset = img.feather * short;
  return { inset, radius: Math.max(0, img.radius * short - inset), blur: inset / 2 };
}

const isCropped = ({ crop: c }: MarkImage) => c.left > 0 || c.top > 0 || c.right > 0 || c.bottom > 0;

/** Crop, corners and feather applied to pixels, as a PNG with transparency. */
async function bake(img: MarkImage, width: number, height: number): Promise<Uint8Array> {
  const { left, top, right, bottom } = img.crop;
  const sw = (1 - left - right) * img.width;
  const sh = (1 - top - bottom) * img.height;
  // Keep the picture's own sharpness, in the shape of the box.
  const k = Math.min(Math.max(1, sw / width, sh / height), MAX_BAKED_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * k));
  canvas.height = Math.max(1, Math.round(height * k));
  const ctx = canvas.getContext('2d')!;
  const bitmap = await createImageBitmap(new Blob([img.bytes as BlobPart], { type: img.mime }));
  ctx.drawImage(bitmap, left * img.width, top * img.height, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const mask = imageMask(width, height, img);
  if (mask) {
    const shape = document.createElement('canvas');
    shape.width = canvas.width;
    shape.height = canvas.height;
    const m = shape.getContext('2d')!;
    if (mask.blur) m.filter = `blur(${mask.blur * k}px)`;
    m.fillStyle = '#fff';
    m.beginPath();
    m.roundRect(mask.inset * k, mask.inset * k, canvas.width - 2 * mask.inset * k, canvas.height - 2 * mask.inset * k, mask.radius * k);
    m.fill();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(shape, 0, 0);
  }
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('A picture on this page could not be prepared for saving.');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Results per picture, so saving again doesn't redo the same work. */
const baked = new WeakMap<Uint8Array, Map<string, Promise<Uint8Array>>>();

function bakedFor(a: Annotation): Promise<Uint8Array> {
  const img = a.image!;
  const f = boxFrame(a.points);
  const key = JSON.stringify([img.crop, img.radius, img.feather, Math.round((f.width / f.height) * 1000)]);
  let results = baked.get(img.bytes);
  if (!results) baked.set(img.bytes, (results = new Map()));
  let result = results.get(key);
  if (!result) results.set(key, (result = bake(img, f.width, f.height)));
  return result;
}

/** Pages ready to export: pictures with effects carry their finished pixels. */
export async function bakeImageMarks(pages: PageRef[]): Promise<PageRef[]> {
  const needs = (a: Annotation) => a.kind === 'image' && !!a.image && (isCropped(a.image) || a.image.radius > 0 || a.image.feather > 0);
  if (!pages.some((p) => p.annotations?.some(needs))) return pages;
  return Promise.all(
    pages.map(async (p) =>
      p.annotations?.some(needs)
        ? {
            ...p,
            annotations: await Promise.all(
              p.annotations.map(async (a) => (needs(a) ? { ...a, image: { ...a.image!, baked: await bakedFor(a) } } : a)),
            ),
          }
        : p,
    ),
  );
}
