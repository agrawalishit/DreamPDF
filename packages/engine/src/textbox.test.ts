import { readFileSync } from 'node:fs';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { exportPdf } from './export';
import { TEXT_LINE_HEIGHT, TEXT_MAX_SIZE, TEXT_MIN_SIZE, fontText, layoutTextBox, layoutWatermark, placeWatermark, registerTextFonts, textBoxHeightFor, type FontId } from './textbox';
import { DEFAULT_WATERMARK, HIDDEN_TEXT_TAG } from './types';
import { SHAPES, shapePath } from './shapes';
import type { Annotation, PageRef, Source, TextContent } from './types';
import { pagesOfSource } from './workspace';

const FILES: Record<FontId, string> = {
  inter: 'Inter',
  condensed: 'RobotoCondensed',
  serif: 'NotoSerif',
  hand: 'PatrickHand',
  mono: 'JetBrainsMono',
  symbols: 'DejaVuSans',
};

beforeAll(() => {
  const bytes = Object.fromEntries(
    Object.entries(FILES).map(([id, f]) => [id, new Uint8Array(readFileSync(new URL(`../fonts/${f}.ttf`, import.meta.url)))]),
  );
  registerTextFonts(bytes as Record<FontId, Uint8Array>);
});

const content = (text: string, more: Partial<TextContent> = {}): TextContent => ({
  text,
  font: 'inter',
  align: 'left',
  size: 18,
  bg: null,
  bgOpacity: 0,
  ...more,
});

const textOf = (l: ReturnType<typeof layoutTextBox>) => l.lines.map((x) => x.runs.map((r) => r.text).join('')).join('|');

describe('text box fitting', () => {
  it('wraps to new lines at the chosen size until the box is full, then shrinks', () => {
    const box = [200, 80] as const; // room for three lines at 18 pt
    const two = layoutTextBox(content('word '.repeat(10)), ...box);
    expect(two.size).toBe(18);
    expect(two.lines.length).toBeGreaterThan(1);
    expect(layoutTextBox(content('word '.repeat(40)), ...box).size).toBeLessThan(18);
  });

  it('returns to the chosen size when text is deleted', () => {
    const long = content('word '.repeat(60));
    expect(layoutTextBox(long, 200, 80).size).toBeLessThan(18);
    expect(layoutTextBox({ ...long, text: 'word' }, 200, 80).size).toBe(18);
  });

  it('never goes above the chosen size in a big box', () => {
    expect(layoutTextBox(content('Hi', { size: 12 }), 500, 300).size).toBe(12);
  });

  it('works out the box a size needs, and never shrinks one', () => {
    const c = content('The quick brown fox jumps over the lazy dog, twice over.', { size: 40 });
    const height = textBoxHeightFor(c, 200, 50);
    expect(height).toBeGreaterThan(50);
    expect(layoutTextBox(c, 200, height).size).toBe(40);
    expect(textBoxHeightFor(content('Hi'), 200, 300)).toBe(300);
  });

  it('breaks a long word onto new lines before it shrinks', () => {
    const word = content('b'.repeat(120));
    const roomy = layoutTextBox(word, 400, 200);
    expect(roomy.size).toBe(18);
    expect(roomy.lines.length).toBeGreaterThan(1);
    expect(textOf(roomy).replaceAll('|', '')).toBe(word.text);
    expect(layoutTextBox(word, 400, 30).size).toBeLessThan(18);
  });

  it('grows a box for a long word by height alone', () => {
    const c = content('Electroencephalogram', { size: 40 });
    const height = textBoxHeightFor(c, 100, 30);
    expect(height).toBeGreaterThan(30);
    expect(layoutTextBox(c, 100, height).size).toBe(40);
  });

  it('gets smaller as text is added, and never outgrows the box', () => {
    let previous = Infinity;
    for (const n of [1, 5, 20, 80, 300]) {
      const { size, lines } = layoutTextBox(content('word '.repeat(n)), 200, 80);
      expect(size).toBeLessThanOrEqual(previous);
      expect(lines.length * TEXT_LINE_HEIGHT * size).toBeLessThanOrEqual(80);
      previous = size;
    }
    expect(previous).toBeLessThan(10);
  });

  it('follows the box when it is resized', () => {
    const text = content('The quick brown fox jumps over the lazy dog, twice over.');
    const small = layoutTextBox({ ...text, size: 100 }, 100, 40).size;
    expect(layoutTextBox({ ...text, size: 100 }, 300, 120).size).toBeGreaterThan(small * 2);
  });

  it('stops growing at the largest size', () => {
    expect(layoutTextBox(content('Hi', { size: 999 }), 500, 300).size).toBe(TEXT_MAX_SIZE);
  });

  it('keeps line breaks and aligns lines', () => {
    const left = layoutTextBox(content('one\ntwo'), 200, 100);
    expect(textOf(left)).toBe('one|two');
    const right = layoutTextBox(content('one', { align: 'right' }), 200, 100);
    const center = layoutTextBox(content('one', { align: 'center' }), 200, 100);
    const x = (l: typeof left) => l.lines[0]!.runs[0]!.x;
    expect(x(left)).toBeLessThan(x(center));
    expect(x(center)).toBeLessThan(x(right));
  });

  it('takes symbols a font lacks from the fallback, and marks what no font has', () => {
    const { lines } = layoutTextBox(content('R = 5α', { font: 'hand' }), 300, 100);
    expect(lines[0]!.runs.map((r) => r.font)).toEqual(['hand', 'symbols']);
    expect(textOf(layoutTextBox(content('नम'), 300, 100))).toBe('□□');
  });

  it('copes with an empty box', () => {
    expect(layoutTextBox(content(''), 100, 30).lines).toHaveLength(1);
  });
});

describe('text read from scans', () => {
  it('goes into the PDF unseen, where it can be found, at the right place', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 500]);
    const s: Source = { id: 's', kind: 'pdf', name: 's.pdf', bytes: await doc.save(), pageCount: 1 };
    const line = { text: 'Ohm law states', x0: 50, y0: 300, x1: 250, y1: 300, height: 14 };
    const out = await exportPdf(new Map([[s.id, s]]), pagesOfSource(s), { hiddenText: () => [line] });
    const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const item = (await page.getTextContent()).items.find((i) => 'str' in i && i.str.includes('Ohm')) as { str: string; transform: number[]; width: number };
    expect(item.str).toBe('Ohm law states');
    expect(item.transform[4]).toBeCloseTo(50, 0);
    expect(item.transform[5]).toBeCloseTo(300, 0);
    expect(item.width).toBeCloseTo(200, 0);
    expect((await page.getOperatorList()).fnArray).toContain(pdfjs.OPS.setTextRenderingMode);
  });

  it('puts each word in its own place, marked as read', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 500]);
    const s: Source = { id: 's', kind: 'pdf', name: 's.pdf', bytes: await doc.save(), pageCount: 1 };
    const line = { text: 'Ohm law', x0: 50, y0: 300, x1: 250, y1: 300, height: 14, words: [{ text: 'Ohm', from: 0, to: 0.2 }, { text: 'law', from: 0.5, to: 1 }] };
    line.y1 = 296; // a slanting line is still one line
    const out = await exportPdf(new Map([[s.id, s]]), pagesOfSource(s), { hiddenText: () => [line] });
    const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const { items } = await page.getTextContent({ includeMarkedContent: true });
    expect(items.some((i) => 'tag' in i && i.tag === HIDDEN_TEXT_TAG)).toBe(true);
    const all = items.filter((i) => 'str' in i) as { str: string; transform: number[]; width: number; hasEOL: boolean }[];
    expect(all.map((i) => i.str).join('')).toBe('Ohm law');
    expect(all.slice(0, -1).some((i) => i.hasEOL)).toBe(false);
    expect(all.find((i) => i.str.startsWith('Ohm'))!.transform[4]).toBeCloseTo(50, 0);
    expect(all.at(-1)!.transform[4]! + all.at(-1)!.width).toBeGreaterThan(200);
  });

  it('leaves out characters the font lacks', () => {
    expect(fontText('ab नम', 'inter').text).toBe('ab ');
  });
});

describe('shapes', () => {
  it('has a closed path for every shape, at any size', () => {
    for (const { id } of SHAPES) {
      const d = shapePath(id, 120, 80);
      expect(d.startsWith('M ')).toBe(true);
      expect(d.endsWith('Z')).toBe(true);
      expect(d).not.toMatch(/NaN|undefined/);
    }
  });

  it('draws fills and outlines into the PDF, at any angle, and nothing for an empty shape', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 500]);
    const s: Source = { id: 's', kind: 'pdf', name: 's.pdf', bytes: await doc.save(), pageCount: 1 };
    const paths = async (a: Annotation) => {
      const out = await exportPdf(new Map([[s.id, s]]), [{ ...pagesOfSource(s)[0]!, annotations: [a] }]);
      const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
      return (await page.getOperatorList()).fnArray.filter((fn) => fn === pdfjs.OPS.constructPath).length;
    };
    const mark = (over: Partial<Annotation>, fill: string | null): Annotation => ({
      id: 'a',
      kind: 'shape',
      color: '#000000',
      width: 2,
      points: [100, 400, 300, 400, 100, 250],
      shape: { type: 'star5', fill, fillOpacity: 0.5 },
      ...over,
    });
    expect(await paths(mark({}, null))).toBeGreaterThan(0);
    expect(await paths(mark({ width: 0 }, '#ff0000'))).toBeGreaterThan(0);
    expect(await paths(mark({ points: [100, 300, 200, 400, 150, 250] }, '#ff0000'))).toBeGreaterThan(0);
    expect(await paths(mark({ width: 0 }, null))).toBe(0);
  });
});

describe('watermarks', () => {
  const page = async (width: number, height: number, rotate: number) => {
    const doc = await PDFDocument.create();
    doc.addPage([width, height]).setRotation(degrees(rotate));
    const bytes = await doc.save();
    return { id: 's', kind: 'pdf', name: 's.pdf', bytes, pageCount: 1 } satisfies Source;
  };
  const opts = { ...DEFAULT_WATERMARK, text: 'Made by Ishit', opacity: 0.2 };

  it('sizes the text to the diagonal, and keeps short text from getting huge', () => {
    const layout = layoutWatermark(opts, 400, 500)!;
    expect(layout.angle).toBeCloseTo(Math.atan2(500, 400));
    expect(layoutWatermark({ ...opts, scale: 0.4 }, 400, 500)!.size).toBeLessThan(layout.size);
    expect(layoutWatermark({ ...opts, text: 'A' }, 400, 500)!.size).toBeLessThanOrEqual(140);
    expect(layoutWatermark({ ...opts, text: '  ' }, 400, 500)).toBeNull();
  });

  it('stays on the page at a corner, at any angle', () => {
    for (const angle of [0, 30, -45]) {
      const small = { ...opts, scale: 0.4, angle, x: 1, y: 1 };
      const { size, centers, runs } = layoutWatermark(small, 400, 500)!;
      const [cx, cy] = centers[0]!;
      const half = Math.abs(runs[0]!.x);
      const a = (angle * Math.PI) / 180;
      expect(cx + half * Math.abs(Math.cos(a)) + (size * Math.abs(Math.sin(a))) / 2).toBeLessThanOrEqual(400);
      expect(cy + half * Math.abs(Math.sin(a)) + (size * Math.abs(Math.cos(a))) / 2).toBeLessThanOrEqual(500);
    }
  });

  it('finds the place for a spot on the page, and stops at the margins', () => {
    const small = { ...opts, scale: 0.4, angle: 0 };
    const { x, y } = placeWatermark(small, 400, 500, 150, 300);
    const [cx, cy] = layoutWatermark({ ...small, x, y }, 400, 500)!.centers[0]!;
    expect(cx).toBeCloseTo(150, 5);
    expect(cy).toBeCloseTo(300, 5);
    expect(placeWatermark(small, 400, 500, -50, 9999)).toEqual({ x: 0, y: 1 });
  });

  it('fills a page with staggered copies', async () => {
    const s = await page(400, 500, 0);
    const tile = { ...opts, tile: true };
    expect(layoutWatermark(tile, 400, 500)!.centers.length).toBeGreaterThan(5);
    const out = await exportPdf(new Map([[s.id, s]]), pagesOfSource(s), { watermark: tile });
    const pdf = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const copies = (await pdf.getTextContent()).items.filter((i) => 'str' in i && i.str.includes('Made'));
    // Copies that start off the page have no 'Made' for pdf.js to find.
    expect(copies.length).toBeGreaterThanOrEqual(3);
  });

  it.each([0, 90, 180, 270])('runs bottom left to top right across a page rotated %i', async (rotate) => {
    const s = await page(400, 500, rotate);
    const out = await exportPdf(new Map([[s.id, s]]), pagesOfSource(s), { watermark: opts });
    const pdf = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const vp = pdf.getViewport({ scale: 1 });
    const item = (await pdf.getTextContent()).items.find((i) => 'str' in i && i.str.includes('Made')) as { transform: number[]; width: number };
    const [a, b, , , e, f] = item.transform as [number, number, number, number, number, number];
    const len = Math.hypot(a, b);
    const [x0, y0] = vp.convertToViewportPoint(e, f) as [number, number];
    const [x1, y1] = vp.convertToViewportPoint(e + (a / len) * item.width, f + (b / len) * item.width) as [number, number];
    // Up and to the right on screen, along the page's own diagonal, centred.
    expect(Math.atan2(y0 - y1, x1 - x0)).toBeCloseTo(Math.atan2(vp.height, vp.width), 2);
    // Its baseline's middle sits just below the centre, by half the letters' height.
    const [dx, dy] = [(x0 + x1) / 2 - vp.width / 2, (y0 + y1) / 2 - vp.height / 2];
    expect(Math.hypot(dx, dy)).toBeCloseTo(layoutWatermark(opts, vp.width, vp.height)!.baseline, 0);
    expect(dx).toBeGreaterThan(0);
    expect(dy).toBeGreaterThan(0);
  });
});

describe('text boxes in the exported PDF', () => {
  const source = async (rotate = 0): Promise<Source> => {
    const doc = await PDFDocument.create();
    doc.addPage([400, 500]).setRotation(degrees(rotate));
    const bytes = await doc.save();
    return { id: 's', kind: 'pdf', name: 's.pdf', bytes, pageCount: 1 };
  };

  const box = (points: number[], text: TextContent): Annotation => ({ id: 'b', kind: 'text', color: '#e11d48', width: 0, points, text });

  const render = async (s: Source, page: PageRef) => {
    const out = await exportPdf(new Map([[s.id, s]]), [page]);
    return { out, doc: await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1) };
  };

  it('writes real text at the laid-out size and position', async () => {
    const s = await source();
    const c = content('Ohm law', { font: 'serif' });
    // A 200 x 60 box whose top-left is at (50, 400).
    const page = { ...pagesOfSource(s)[0]!, annotations: [box([50, 400, 250, 400, 50, 340], c)] };
    const { doc } = await render(s, page);
    const layout = layoutTextBox(c, 200, 60);
    const item = (await doc.getTextContent()).items.find((i) => 'str' in i && i.str.includes('Ohm')) as { transform: number[] };
    expect(item.transform[0]).toBeCloseTo(layout.size, 1);
    expect(item.transform[4]).toBeCloseTo(50 + layout.lines[0]!.runs[0]!.x, 1);
    expect(item.transform[5]).toBeCloseTo(400 - layout.lines[0]!.y, 1);
  });

  it('stays embedded and small, even with fallback symbols', async () => {
    const s = await source();
    const page = { ...pagesOfSource(s)[0]!, annotations: [box([50, 400, 250, 400, 50, 340], content('5 Ω ≤ √2', { font: 'hand' }))] };
    const { out, doc } = await render(s, page);
    const str = (await doc.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join('');
    expect(str).toContain('Ω');
    expect(out.length).toBeLessThan(40_000);
  });

  it('draws a picture mark, once however many pages use it', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const s = await source();
    const mark: Annotation = {
      id: 'i',
      kind: 'image',
      color: '#000000',
      width: 0,
      points: [50, 400, 250, 400, 50, 300],
      image: { bytes: png, mime: 'image/png', width: 1, height: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 }, radius: 0, feather: 0, opacity: 1 },
    };
    const page = { ...pagesOfSource(s)[0]!, annotations: [mark] };
    const out = await exportPdf(new Map([[s.id, s]]), [page, { ...page, id: 'copy' }]);
    const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
    const ops = await (await doc.getPage(1)).getOperatorList();
    const at = ops.fnArray.findIndex((fn) => fn === pdfjs.OPS.paintImageXObject);
    expect(at).toBeGreaterThanOrEqual(0);
    const parsed = await PDFDocument.load(out);
    const images = parsed.context.enumerateIndirectObjects().filter(([, o]) => String((o as { dict?: { get(k: unknown): unknown } }).dict?.toString()).includes('/Subtype /Image'));
    // This PNG has alpha, so one picture is an image plus its soft mask. Two copies would be four.
    expect(images).toHaveLength(2);
  });

  it('draws a translucent picture and outlines at any angle', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const s = await source();
    const image = { bytes: png, mime: 'image/png' as const, width: 1, height: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 }, radius: 0.2, feather: 0, opacity: 0.5 };
    const outlined = (points: number[], outline?: Annotation['outline']): Annotation => ({ id: 'i', kind: 'image', color: '#000000', width: 0, points, image, outline });
    const ops = async (a: Annotation) => {
      const page = { ...pagesOfSource(s)[0]!, annotations: [a] };
      return (await (await render(s, page)).doc.getOperatorList()).fnArray;
    };
    const count = (list: number[], op: number) => list.filter((fn) => fn === op).length;
    const plain = await ops(outlined([50, 400, 250, 400, 50, 300]));
    expect(plain).toContain(pdfjs.OPS.setGState);
    const outline = { color: '#ff0000', width: 3 };
    for (const points of [[50, 400, 250, 400, 50, 300], [100, 300, 200, 400, 150, 250]]) {
      expect(count(await ops(outlined(points, outline)), pdfjs.OPS.constructPath)).toBeGreaterThan(count(plain, pdfjs.OPS.constructPath));
    }
    const text = box([50, 400, 250, 400, 50, 340], content('x'));
    const none = await ops(text);
    expect(count(await ops({ ...text, outline }), pdfjs.OPS.constructPath)).toBeGreaterThan(count(none, pdfjs.OPS.constructPath));
  });

  it('turns text and background with a box drawn on a rotated page', async () => {
    const s = await source(90);
    // Seen upright on a page rotated 90°: reading runs along +y in user space.
    const page = { ...pagesOfSource(s)[0]!, annotations: [box([300, 100, 300, 300, 240, 100], content('Up', { bg: '#fde047', bgOpacity: 0.75 }))] };
    const { doc } = await render(s, page);
    const vp = doc.getViewport({ scale: 1 });
    const item = (await doc.getTextContent()).items.find((i) => 'str' in i && i.str === 'Up') as { transform: number[] };
    const [a, b] = pdfjs.Util.transform(vp.transform, item.transform);
    // Upright on screen: x axis of the text maps to +x of the viewport.
    expect(a).toBeGreaterThan(0);
    expect(Math.abs(b)).toBeLessThan(0.001);
  });
});
