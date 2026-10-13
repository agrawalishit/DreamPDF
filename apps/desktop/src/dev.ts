// Dev-only helpers, exposed as `window.__dreampdf` for manual and automated testing.
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { insertFiles, openFiles, startMerge } from './actions';
import { useStore } from './store';

async function samplePdf(label: string, pages: number, landscape = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const hue = [...label].reduce((a, c) => a + c.charCodeAt(0), 0) % 3;
  const color = [rgb(0.3, 0.35, 0.9), rgb(0.95, 0.6, 0.1), rgb(0.1, 0.7, 0.5)][hue]!;
  for (let i = 0; i < pages; i++) {
    const [w, h] = landscape ? [842, 595] : [595, 842];
    const p = doc.addPage([w, h]);
    p.drawRectangle({ x: 0, y: h - 120, width: w, height: 120, color });
    p.drawText(`${label}`, { x: 40, y: h - 80, size: 40, font, color: rgb(1, 1, 1) });
    p.drawText(`${i + 1}`, { x: w / 2 - 60, y: h / 2 - 60, size: 160, font, color: rgb(0.2, 0.2, 0.2) });
  }
  return doc.save();
}

async function sampleImage(): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 500;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 800, 500);
  grad.addColorStop(0, '#f472b6');
  grad.addColorStop(1, '#6366f1');
  g.fillStyle = grad;
  g.fillRect(0, 0, 800, 500);
  g.fillStyle = '#fff';
  g.font = 'bold 64px sans-serif';
  g.fillText('Photo.png', 220, 270);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function loadSamples() {
  await openFiles([
    { name: 'Report.pdf', bytes: await samplePdf('Report', 4) },
    { name: 'Invoice.pdf', bytes: await samplePdf('Invoice', 2) },
    { name: 'Slides.pdf', bytes: await samplePdf('Slides', 3, true) },
    { name: 'Photo.png', bytes: await sampleImage() },
  ]);
}

Object.assign(window, { __dreampdf: { loadSamples, useStore, openFiles, insertFiles, startMerge, PDFDocument } });
