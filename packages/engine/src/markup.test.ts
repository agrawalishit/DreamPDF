import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { cropPdfPages } from './derive';
import { exportPdf, inspectPdf } from './export';
import { onMarkup } from './markup';
import type { Annotation, PageRef, Source } from './types';
import { pagesOfSource } from './workspace';

const POINTS = [50, 312, 250, 312, 50, 298, 250, 298];
const mark = (type: 'highlight' | 'underline' | 'strike', points = POINTS): Annotation => ({ id: type, kind: 'markup', color: '#facc15', width: 0, points, markup: { type } });

async function blank(): Promise<Source> {
  const doc = await PDFDocument.create();
  doc.addPage([400, 500]);
  return open(await doc.save());
}
const open = async (bytes: Uint8Array): Promise<Source> => ({ id: 's', kind: 'pdf', name: 's.pdf', bytes, ...(await inspectPdf(bytes)) });
const save = (s: Source, pages: PageRef[]) => exportPdf(new Map([[s.id, s]]), pages);
const subtypes = async (bytes: Uint8Array) => {
  const page = (await PDFDocument.load(bytes)).getPage(0);
  return (page.node.Annots()?.asArray() ?? []).map((r) => (page.doc.context.lookup(r) as PDFDict).lookup(PDFName.of('Subtype'))!.toString());
};

describe('text markup', () => {
  it('is saved as the PDF’s own annotations', async () => {
    const s = await blank();
    const [p] = pagesOfSource(s);
    const out = await save(s, [{ ...p!, annotations: [mark('highlight'), mark('underline'), mark('strike')] }]);
    const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const annots = await page.getAnnotations();
    expect(annots.map((a: { subtype: string }) => a.subtype)).toEqual(['Highlight', 'Underline', 'StrikeOut']);
    expect(Array.from(annots[0].quadPoints as ArrayLike<number>)).toHaveLength(8);
    expect(annots.every((a: { hasAppearance: boolean }) => a.hasAppearance)).toBe(true);
    expect(Array.from(annots[0].color as ArrayLike<number>)).toEqual([250, 204, 21]);
  });

  it('comes back as marks, is not doubled when saved again, and can be removed', async () => {
    const s = await blank();
    const [p] = pagesOfSource(s);
    const first = await open(await save(s, [{ ...p!, annotations: [mark('highlight')] }]));
    const [back] = pagesOfSource(first);
    expect(back!.annotations).toHaveLength(1);
    expect(back!.annotations![0]).toMatchObject({ kind: 'markup', color: '#facc15', points: POINTS, markup: { type: 'highlight', opacity: 0.4 } });
    expect(first.markup!.ids).toHaveLength(1);

    const again = await save(first, [back!]);
    expect(await subtypes(again)).toEqual(['/Highlight']);
    // The same page twice: one each.
    const twice = await (await pdfjs.getDocument({ data: (await save(first, [back!, { ...back!, id: 'x' }])).slice() }).promise).getPage(2);
    expect(await twice.getAnnotations()).toHaveLength(1);

    const removed = await save(first, [{ ...back!, annotations: [] }]);
    expect(await subtypes(removed)).toEqual([]);
    expect(new TextDecoder('latin1').decode(await (await PDFDocument.load(removed)).save({ useObjectStreams: false }))).not.toContain('QuadPoints');
  });

  it('keeps notes, other annotations, locked ones and ones with replies', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 500]);
    const ctx = doc.context;
    const annot = (more: Record<string, unknown>) => {
      const ref = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [0, 0, 10, 10], QuadPoints: POINTS, C: [1, 0, 0], ...more } as never));
      page.node.addAnnot(ref);
      return ref;
    };
    const plain = annot({ CA: 0.5 });
    (ctx.lookup(plain) as PDFDict).set(PDFName.of('Contents'), PDFString.of('remember this'));
    annot({ Subtype: 'Popup', Parent: plain });
    annot({ F: 128 });
    const answered = annot({});
    annot({ Subtype: 'Text', IRT: answered });
    annot({ Subtype: 'Square' });
    const s = await open(await doc.save());
    const [p] = pagesOfSource(s);
    expect(p!.annotations).toHaveLength(1);
    expect(p!.annotations![0]).toMatchObject({ color: '#ff0000', markup: { type: 'highlight', opacity: 0.5, note: 'remember this' } });
    const out = await save(s, [p!]);
    expect((await subtypes(out)).sort()).toEqual(['/Highlight', '/Highlight', '/Highlight', '/Square', '/Text']);
    expect((await open(out)).markup!.marks[0]![0]!.markup!.note).toBe('remember this');
  });

  it('puts corners given round the edge in line order', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 500]);
    page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Underline', Rect: [0, 0, 10, 10], QuadPoints: [50, 312, 250, 312, 250, 298, 50, 298] })));
    const s = await open(await doc.save());
    expect(s.markup!.marks[0]![0]!.points).toEqual(POINTS);
  });

  it('is left out of cropped copies, whose pages keep it as marks', async () => {
    const s = await blank();
    const [p] = pagesOfSource(s);
    const first = await open(await save(s, [{ ...p!, annotations: [mark('highlight')] }]));
    const crop = await cropPdfPages(first.bytes, [{ pageIndex: 0, box: [0, 0, 300, 400] }], 'x', true);
    expect(await subtypes(crop)).toEqual([]);
    expect((await PDFDocument.load(crop)).getPage(0).node.Annots() instanceof PDFArray).toBe(false);
  });

  it('knows what is under the pointer', () => {
    expect(onMarkup(POINTS, 100, 305)).toBe(true);
    expect(onMarkup(POINTS, 100, 320)).toBe(false);
  });
});
