import { readFileSync } from 'node:fs';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { exportPdf } from './export';
import { TEXT_LINE_HEIGHT, TEXT_MAX_SIZE, TEXT_MIN_SIZE, layoutTextBox, registerTextFonts, textBoxSizeFor, type FontId } from './textbox';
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
    const grown = textBoxSizeFor(c, 200, 50);
    expect(grown.width).toBe(200);
    expect(grown.height).toBeGreaterThan(50);
    expect(layoutTextBox(c, grown.width, grown.height).size).toBe(40);
    expect(textBoxSizeFor(content('Hi'), 200, 300)).toEqual({ width: 200, height: 300 });
  });

  it('widens the box for a word that would not fit', () => {
    const c = content('Electroencephalogram', { size: 40 });
    const { width, height } = textBoxSizeFor(c, 100, 30);
    expect(width).toBeGreaterThan(100);
    expect(layoutTextBox(c, width, height).lines).toHaveLength(1);
    expect(layoutTextBox(c, width, height).size).toBe(40);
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

  it('shrinks rather than splitting a word, until it cannot', () => {
    const fitted = layoutTextBox(content('Electroencephalogram', { size: 40 }), 120, 200);
    expect(fitted.lines).toHaveLength(1);
    const tiny = layoutTextBox(content('Electroencephalogram'), 20, 200);
    expect(tiny.size).toBe(TEXT_MIN_SIZE);
    expect(tiny.lines.length).toBeGreaterThan(1);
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
