import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, drawObject, popGraphicsState, pushGraphicsState, concatTransformationMatrix } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  PasswordError,
  compressPdf,
  countPdfPages,
  cropPdfPages,
  decryptPdf,
  encryptPdf,
  imagePagesPdf,
  imageToPdf,
  imagePlacement,
  refitImagePdf,
  isEncryptedPdf,
  readPermissions,
  blankPdf,
  transformPdfPages,
  type RawImage,
} from './index';

// 1x1 JPEG (white)
const JPEG = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  ),
  (c) => c.charCodeAt(0),
);

// 1x1 PNG
const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

async function textPdf(text: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const p = d.addPage([200, 300]);
  p.drawText(text, { x: 20, y: 150, size: 14, font: await d.embedFont(StandardFonts.Helvetica) });
  return d.save();
}

async function firstPageText(bytes: Uint8Array, password?: string): Promise<string> {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), password }).promise;
  const tc = await (await doc.getPage(1)).getTextContent();
  return tc.items.map((i) => ('str' in i ? i.str : '')).join('');
}

describe('passwords', () => {
  it('locks with a password and unlocks again', async () => {
    const plain = await textPdf('Secret notes');
    const locked = await encryptPdf(plain, { password: 'abc123' });
    expect(await isEncryptedPdf(locked)).toBe(true);
    expect(await isEncryptedPdf(plain)).toBe(false);
    expect(await firstPageText(locked, 'abc123')).toBe('Secret notes');

    await expect(countPdfPages(locked, 'x.pdf')).rejects.toThrow(PasswordError);
    await expect(decryptPdf(locked, '', 'x.pdf')).rejects.toMatchObject({ wrong: false });
    await expect(decryptPdf(locked, 'nope', 'x.pdf')).rejects.toMatchObject({ wrong: true });

    const unlocked = await decryptPdf(locked, 'abc123');
    expect(await isEncryptedPdf(unlocked)).toBe(false);
    expect(await firstPageText(unlocked)).toBe('Secret notes');
  });

  it('opens files that only restrict permissions without asking', async () => {
    const plain = await textPdf('Read me');
    const d = await PDFDocument.load(plain);
    d.encrypt({ userPassword: '', ownerPassword: 'owner', permissions: { printing: false, copying: false } });
    const restricted = await d.save();
    expect(await isEncryptedPdf(restricted)).toBe(true);
    expect(await firstPageText(await decryptPdf(restricted))).toBe('Read me');
  });

  it('sets restrictions with a separate owner password', async () => {
    const locked = await encryptPdf(await textPdf('x'), { password: 'pw', allowPrinting: false, allowCopying: false });
    const doc = await pdfjs.getDocument({ data: locked.slice(), password: 'pw' }).promise;
    const perms = await doc.getPermissions();
    expect(perms).not.toBeNull();
    expect(perms).not.toContain(pdfjs.PermissionFlag.PRINT);
    expect(perms).not.toContain(pdfjs.PermissionFlag.COPY);
    expect(await readPermissions(locked)).toEqual({ allowPrinting: false, allowCopying: false, allowEditing: true });
    expect(await readPermissions(await encryptPdf(await textPdf('x'), { password: 'pw' }))).toEqual({
      allowPrinting: true,
      allowCopying: true,
      allowEditing: true,
    });
  });
});

describe('derived pages', () => {
  it('crops pages losslessly via the crop box', async () => {
    const src = await textPdf('Crop me');
    const out = await cropPdfPages(src, [
      { pageIndex: 0, box: [10, 20, 110, 220] },
      { pageIndex: 0, box: [0, 0, 200, 300] },
    ]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const c = doc.getPage(0).getCropBox();
    expect([c.x, c.y, c.width, c.height]).toEqual([10, 20, 100, 200]);
    // Content is still there (text sits inside the box).
    expect(await firstPageText(out)).toBe('Crop me');
    const view = (await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1)).view;
    expect(view).toEqual([10, 20, 110, 220]);
  });

  it('builds pages from images at an exact size', async () => {
    const out = await imagePagesPdf([
      { bytes: JPEG, mime: 'image/jpeg', width: 300, height: 400 },
      { bytes: JPEG, mime: 'image/jpeg', width: 500, height: 200 },
    ]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [300, 400],
      [500, 200],
    ]);
  });
});

/** A 200x300 pt page showing a 400x400 RGB noise image (incompressible) stretched over it. */
async function imagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 300]);
  const px = new Uint8Array(400 * 400 * 3);
  for (let i = 0; i < px.length; i += 65536) crypto.getRandomValues(px.subarray(i, i + 65536));
  const ref = doc.context.register(
    doc.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: 400, Height: 400, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }),
  );
  page.node.setXObject(PDFName.of('Im1'), ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(200, 0, 0, 300, 0, 0), drawObject('Im1'), popGraphicsState());
  return doc.save();
}

describe('compressPdf', () => {
  it('hands images to the recoder with a DPI budget and swaps in smaller results', async () => {
    const src = await imagePdf();
    const seen: RawImage[] = [];
    const res = await compressPdf(src, {
      dpi: 72,
      recode: async (img) => {
        seen.push(img);
        return { data: JPEG, width: 1, height: 1 };
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ width: 400, height: 400, channels: 3, format: 'pixels', maxSide: 300 });
    expect(seen[0]!.data.length).toBe(400 * 400 * 3);
    expect(res).toMatchObject({ images: 1, recoded: 1 });
    expect(res.bytes.length).toBeLessThan(src.length / 10);

    const doc = await PDFDocument.load(res.bytes);
    const img = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .find((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image'))!;
    expect(img.dict.lookup(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
    // Still renders.
    const page = await (await pdfjs.getDocument({ data: res.bytes.slice() }).promise).getPage(1);
    expect(page.view).toEqual([0, 0, 200, 300]);
  });

  it('keeps an image when the recoder can do no better', async () => {
    const src = await imagePdf();
    const res = await compressPdf(src, { dpi: 150, recode: async () => null });
    expect(res.recoded).toBe(0);
    expect(res.images).toBe(1);
  });
});

describe('new pages', () => {
  it('refits an image page without rebuilding it', async () => {
    const a4 = await imageToPdf(PNG_1X1, 'image/png', 'a4');
    const original = (await refitImagePdf(a4, 'original'))!;
    const direct = await imageToPdf(PNG_1X1, 'image/png', 'original');
    const size = async (b: Uint8Array) => {
      const d = await PDFDocument.load(b);
      return [d.getPage(0).getWidth(), d.getPage(0).getHeight()];
    };
    expect(await size(original)).toEqual(await size(direct));
    expect(await size((await refitImagePdf(original, 'a4'))!)).toEqual(await size(a4));
    const ops = await (await (await pdfjs.getDocument({ data: original.slice() }).promise).getPage(1)).getOperatorList();
    expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
    expect(await refitImagePdf(await textPdf('not an image'), 'a4')).toBeNull();
    const wide = imagePlacement(2000, 1000, 'a4', 72);
    expect(wide.w).toBeCloseTo(wide.pw - 144);
    expect(wide.x).toBeCloseTo(72);
    expect(imagePlacement(100, 100, 'a4', 0).w).toBeCloseTo(595.28);
  });

  it('redraws a page through a matrix, keeping its text', async () => {
    const src = await textPdf('Turned');
    // Quarter turn: source (x, y) -> (300 - y, x) on a 300 x 200 page.
    const out = await transformPdfPages(src, [{ pageIndex: 0, matrix: [0, 1, -1, 0, 300, 0], width: 300, height: 200 }]);
    const doc = await PDFDocument.load(out);
    expect([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()]).toEqual([300, 200]);
    expect(await firstPageText(out)).toBe('Turned');
  });

  it('makes blank pages', async () => {
    const blank = await PDFDocument.load(await blankPdf(100, 150, 2));
    expect(blank.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [100, 150],
      [100, 150],
    ]);
  });
});
