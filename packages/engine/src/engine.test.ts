import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  DEFAULT_PAGE_NUMBERS,
  ExportError,
  RangeParseError,
  deletePages,
  exportPdf,
  extractPages,
  formatNumber,
  formatPageNumber,
  insertPages,
  pageNumberPosition,
  movePages,
  pagesOfSource,
  parsePageSelection,
  parseRanges,
  rotatePages,
  splitByRanges,
  splitEvery,
  type Source,
} from './index';

// 1x1 PNG
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

/** A PDF whose page i is 200x300 and says "<label>-<i+1>" at the top. */
async function makePdf(label: string, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([200, 300]);
    p.drawText(`${label}-${i + 1}`, { x: 20, y: 270, size: 14 });
  }
  return doc.save();
}

async function makeSource(id: string, pages: number): Promise<Source> {
  return { id, kind: 'pdf', name: `${id}.pdf`, bytes: await makePdf(id, pages), pageCount: pages };
}

const imageSource: Source = {
  id: 'img',
  kind: 'image',
  name: 'pic.png',
  bytes: PNG,
  pageCount: 1,
  mime: 'image/png',
};

const mapOf = (...s: Source[]) => new Map(s.map((x) => [x.id, x]));

async function pageTexts(bytes: Uint8Array): Promise<string[][]> {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out: string[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => ('str' in it ? it.str : '')).filter(Boolean));
  }
  return out;
}

const labels = async (bytes: Uint8Array) => (await pageTexts(bytes)).map((t) => t[0]);

describe('ranges', () => {
  it('parses single pages, ranges and open ends', () => {
    expect(parseRanges('1-3,5,8-', 10)).toEqual([[0, 1, 2], [4], [7, 8, 9]]);
    expect(parseRanges('-2', 10)).toEqual([[0, 1]]);
  });
  it('rejects bad input', () => {
    expect(() => parseRanges('', 5)).toThrow(RangeParseError);
    expect(() => parseRanges('abc', 5)).toThrow(RangeParseError);
    expect(() => parseRanges('0', 5)).toThrow(RangeParseError);
    expect(() => parseRanges('6', 5)).toThrow(RangeParseError);
    expect(() => parseRanges('4-2', 5)).toThrow(RangeParseError);
  });
  it('flattens and de-duplicates a selection', () => {
    expect(parsePageSelection('3,1-3', 5)).toEqual([0, 1, 2]);
  });
});

describe('workspace operations', () => {
  it('delete / extract / rotate / move / insert / split', async () => {
    const a = await makeSource('a', 5);
    const pages = pagesOfSource(a);
    const ids = (...i: number[]) => new Set(i.map((n) => pages[n]!.id));

    expect(deletePages(pages, ids(0, 4)).map((p) => p.pageIndex)).toEqual([1, 2, 3]);
    expect(extractPages(pages, ids(3, 1)).map((p) => p.pageIndex)).toEqual([1, 3]);

    const rotated = rotatePages(pages, ids(0), 90);
    expect(rotated[0]!.rotation).toBe(90);
    expect(rotatePages(rotated, ids(0), -90)[0]!.rotation).toBe(0);
    expect(rotatePages(pages, ids(0), -90)[0]!.rotation).toBe(270);
    expect(pages[0]!.rotation).toBe(0); // input untouched

    expect(movePages(pages, ids(0, 1), pages[4]!.id).map((p) => p.pageIndex)).toEqual([2, 3, 0, 1, 4]);
    expect(movePages(pages, ids(0), null).map((p) => p.pageIndex)).toEqual([1, 2, 3, 4, 0]);

    const b = await makeSource('b', 2);
    expect(insertPages(pages, pagesOfSource(b), 2).map((p) => p.sourceId)).toEqual(['a', 'a', 'b', 'b', 'a', 'a', 'a']);

    expect(splitByRanges(pages, '1-2,5').map((g) => g.map((p) => p.pageIndex))).toEqual([[0, 1], [4]]);
    expect(splitEvery(pages, 2).map((g) => g.length)).toEqual([2, 2, 1]);
  });
});

describe('exportPdf', () => {
  it('merges two documents in order', async () => {
    const a = await makeSource('a', 2);
    const b = await makeSource('b', 3);
    const pages = [...pagesOfSource(a), ...pagesOfSource(b)];
    const out = await exportPdf(mapOf(a, b), pages);
    expect(await labels(out)).toEqual(['a-1', 'a-2', 'b-1', 'b-2', 'b-3']);
  });

  it('reorders, deletes and repeats pages', async () => {
    const a = await makeSource('a', 4);
    const p = pagesOfSource(a);
    const out = await exportPdf(mapOf(a), [p[3]!, p[0]!, p[0]!, p[2]!]);
    expect(await labels(out)).toEqual(['a-4', 'a-1', 'a-1', 'a-3']);
  });

  it('applies rotation on top of the source rotation', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]).setRotation(degrees(90));
    doc.addPage([200, 300]);
    const src: Source = { id: 'r', kind: 'pdf', name: 'r.pdf', bytes: await doc.save(), pageCount: 2 };
    const p = pagesOfSource(src);
    const rotated = rotatePages(p, new Set(p.map((x) => x.id)), 90);
    const out = await PDFDocument.load(await exportPdf(mapOf(src), rotated));
    expect(out.getPage(0).getRotation().angle).toBe(180);
    expect(out.getPage(1).getRotation().angle).toBe(90);
  });

  it('adds image pages (A4-fit and original size)', async () => {
    const a = await makeSource('a', 1);
    const pages = [...pagesOfSource(a), ...pagesOfSource(imageSource)];
    const fit = await PDFDocument.load(await exportPdf(mapOf(a, imageSource), pages));
    expect(fit.getPageCount()).toBe(2);
    expect(fit.getPage(1).getSize().width).toBeCloseTo(595.28, 1);
    const orig = await PDFDocument.load(await exportPdf(mapOf(a, imageSource), pages, { imageFit: 'original' }));
    expect(orig.getPage(1).getSize()).toEqual({ width: 1, height: 1 });
  });

  it('stamps page numbers with template, start offset and skip-first', async () => {
    const a = await makeSource('a', 3);
    const out = await exportPdf(mapOf(a), pagesOfSource(a), {
      pageNumbers: { ...DEFAULT_PAGE_NUMBERS, format: 'Page {n} of {total}', startAt: 5, skipFirst: true },
    });
    const texts = await pageTexts(out);
    expect(texts[0]).toEqual(['a-1']); // skipped
    expect(texts[1]).toContain('Page 6 of 7');
    expect(texts[2]).toContain('Page 7 of 7');
  });

  it('formats roman, alphabetic and padded numbers', () => {
    expect([1, 4, 9, 14, 40, 1999].map((n) => formatNumber(n, 'roman'))).toEqual(['i', 'iv', 'ix', 'xiv', 'xl', 'mcmxcix']);
    expect(formatNumber(12, 'ROMAN')).toBe('XII');
    expect([1, 26, 27, 52].map((n) => formatNumber(n, 'alpha'))).toEqual(['a', 'z', 'aa', 'az']);
    expect(formatNumber(3, 'ALPHA')).toBe('C');
    expect(formatNumber(7, 'decimal', 3)).toBe('007');
    expect(formatPageNumber('{n} / {total}', 2, 10, { style: 'ROMAN' })).toBe('II / X');
  });

  it('mirrors left/right positions on even pages for book layout', async () => {
    const opts = { ...DEFAULT_PAGE_NUMBERS, position: 'bottom-right' as const, mirror: true };
    expect([0, 1, 2].map((i) => pageNumberPosition(opts, i))).toEqual(['bottom-right', 'bottom-left', 'bottom-right']);
    const a = await makeSource('a', 2);
    const out = await exportPdf(mapOf(a), pagesOfSource(a), {
      pageNumbers: { ...opts, style: 'roman', font: 'serif', bold: true, color: '#2563eb' },
    });
    const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
    const xs: number[] = [];
    for (const n of [1, 2]) {
      const items = (await (await doc.getPage(n)).getTextContent()).items as { str: string; transform: number[] }[];
      const item = items.find((it) => it.str === (n === 1 ? 'i' : 'ii'));
      expect(item, `page ${n}`).toBeDefined();
      xs.push(item!.transform[4]!);
    }
    expect(xs[0]).toBeGreaterThan(100); // right edge
    expect(xs[1]).toBeLessThan(100); // left edge
  });

  it('places numbers on rotated pages without throwing', async () => {
    const a = await makeSource('a', 1);
    for (const deg of [90, 180, 270] as const) {
      const refs = pagesOfSource(a).map((r) => ({ ...r, rotation: deg }));
      const out = await exportPdf(mapOf(a), refs, { pageNumbers: DEFAULT_PAGE_NUMBERS });
      expect((await pageTexts(out))[0]).toContain('1');
    }
  });

  it('keeps the number at the visible bottom-centre on rotated pages', async () => {
    const a = await makeSource('a', 1);
    for (const deg of [0, 90, 180, 270] as const) {
      const refs = pagesOfSource(a).map((r) => ({ ...r, rotation: deg }));
      const out = await exportPdf(mapOf(a), refs, { pageNumbers: DEFAULT_PAGE_NUMBERS });
      const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const item = (await page.getTextContent()).items.find((it) => 'str' in it && it.str === '1');
      expect(item, `rotation ${deg}`).toBeDefined();
      const [, , , , e, f] = pdfjs.Util.transform(vp.transform, (item as { transform: number[] }).transform);
      // viewport y grows downward; baseline sits `margin` above the visible bottom edge
      expect(f).toBeCloseTo(vp.height - DEFAULT_PAGE_NUMBERS.margin, 0);
      expect(e).toBeGreaterThan(vp.width / 2 - 10);
      expect(e).toBeLessThan(vp.width / 2 + 10);
    }
  });

  it('draws pen and highlighter marks into the exported page', async () => {
    const a = await makeSource('a', 2);
    const [p1, p2] = pagesOfSource(a);
    const marked = {
      ...p1!,
      annotations: [
        { id: 'm1', kind: 'pen' as const, color: '#e11d48', width: 2, points: [20, 20, 100, 120, 150, 60] },
        { id: 'm2', kind: 'highlighter' as const, color: '#facc15', width: 14, points: [20, 200, 180, 200] },
      ],
    };
    const out = await exportPdf(mapOf(a), [marked, p2!]);
    const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
    const marks = await (await doc.getPage(1)).getOperatorList();
    const plain = await (await doc.getPage(2)).getOperatorList();
    // pdf.js folds the paint op into constructPath; its first argument says stroke/fill.
    const strokes = (ol: { fnArray: number[]; argsArray: unknown[][] }) =>
      ol.fnArray.filter((fn, i) => fn === pdfjs.OPS.constructPath && ol.argsArray[i]?.[0] === pdfjs.OPS.stroke).length;
    const gstates = (ol: { fnArray: number[] }) => ol.fnArray.filter((fn) => fn === pdfjs.OPS.setGState).length;
    // Two extra stroked paths on the marked page, and a graphics state (opacity + multiply).
    expect(strokes(marks) - strokes(plain)).toBe(2);
    expect(gstates(marks)).toBeGreaterThan(gstates(plain));
  });

  it('turns an image into a one-page PDF', async () => {
    const { imageToPdf } = await import('./index');
    const pdf = await PDFDocument.load(await imageToPdf(PNG, 'image/png'));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
  });

  it('clonePages keeps content but gives new ids', async () => {
    const { clonePages } = await import('./index');
    const a = await makeSource('a', 2);
    const pages = rotatePages(pagesOfSource(a), new Set(), 90);
    const copy = clonePages(pages);
    expect(copy.map((p) => p.pageIndex)).toEqual([0, 1]);
    expect(copy.some((p, i) => p.id === pages[i]!.id)).toBe(false);
  });

  it('does not modify source bytes', async () => {
    const a = await makeSource('a', 2);
    const before = a.bytes.slice();
    await exportPdf(mapOf(a), pagesOfSource(a), { pageNumbers: DEFAULT_PAGE_NUMBERS });
    expect(a.bytes).toEqual(before);
  });

  it('reports clear errors', async () => {
    const a = await makeSource('a', 1);
    await expect(exportPdf(mapOf(a), [])).rejects.toThrow(ExportError);
    const bad: Source = { id: 'bad', kind: 'pdf', name: 'bad.pdf', bytes: new Uint8Array([1, 2, 3]), pageCount: 1 };
    await expect(exportPdf(mapOf(bad), pagesOfSource(bad))).rejects.toThrow(/bad\.pdf/);
  });
});
