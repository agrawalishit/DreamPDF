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
  isEncryptedPdf,
  readPermissions,
  blankPdf,
  exportPdf,
  photoSheetPdf,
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

describe('page editor objects and new pages', () => {
  it('draws text and pictures placed on a page', async () => {
    const src = await textPdf('Base');
    const pdf = await PDFDocument.load(src);
    const source = { id: 's', kind: 'pdf' as const, name: 's.pdf', bytes: src, pageCount: pdf.getPageCount() };
    const out = await exportPdf(new Map([['s', source]]), [
      {
        id: 'p',
        sourceId: 's',
        pageIndex: 0,
        rotation: 0,
        overlays: [
          { id: 't', kind: 'text', x: 20, y: 40, w: 100, h: 34, angle: 0, text: 'Hello\nWorld', size: 14 },
          { id: 'i', kind: 'image', x: 10, y: 200, w: 50, h: 60, angle: 0, opacity: 0.5, image: { bytes: JPEG, mime: 'image/jpeg' } },
        ],
      },
    ]);
    const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const items = (await page.getTextContent()).items.filter((i) => 'str' in i && i.str.trim()) as { str: string; transform: number[] }[];
    const baseline = (s: string) => items.find((i) => i.str === s)!.transform[5]!;
    // First baseline 0.8 x size below the box top (y + h), the next one 1.2 x size lower.
    expect(baseline('Hello')).toBeCloseTo(40 + 34 - 14 * 0.8, 0);
    expect(baseline('Hello') - baseline('World')).toBeCloseTo(14 * 1.2, 1);
    const ops = await page.getOperatorList();
    expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
  });

  it('refuses text the built-in fonts cannot show', async () => {
    const src = await textPdf('x');
    const source = { id: 's', kind: 'pdf' as const, name: 's.pdf', bytes: src, pageCount: 1 };
    await expect(
      exportPdf(new Map([['s', source]]), [
        { id: 'p', sourceId: 's', pageIndex: 0, rotation: 0, overlays: [{ id: 't', kind: 'text', x: 0, y: 0, w: 10, h: 10, angle: 0, text: 'नमस्ते', size: 12 }] },
      ]),
    ).rejects.toThrow(/built-in fonts/);
  });

  it('redraws a page through a matrix, keeping its text', async () => {
    const src = await textPdf('Turned');
    // Quarter turn: source (x, y) -> (300 - y, x) on a 300 x 200 page.
    const out = await transformPdfPages(src, [{ pageIndex: 0, matrix: [0, 1, -1, 0, 300, 0], width: 300, height: 200 }]);
    const doc = await PDFDocument.load(out);
    expect([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()]).toEqual([300, 200]);
    expect(await firstPageText(out)).toBe('Turned');
  });

  it('makes blank pages and photo sheets', async () => {
    const blank = await PDFDocument.load(await blankPdf(100, 150, 2));
    expect(blank.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [100, 150],
      [100, 150],
    ]);
    const sheet = await photoSheetPdf(
      [{ width: 595, height: 842, items: [0, 1, 2].map((k) => ({ image: { bytes: JPEG, mime: 'image/jpeg' as const }, x: 20 + k * 110, y: 20, w: 99, h: 128 })) }],
      0.5,
    );
    const page = await (await pdfjs.getDocument({ data: sheet.slice() }).promise).getPage(1);
    const ops = await page.getOperatorList();
    expect(ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject)).toHaveLength(3);
  });
});
