import { openPdf } from './thumbnails';

const PRINT_DPI = 150;
const MAX_PIXELS = 12_000_000;

let urls: string[] = [];

/**
 * Fill the print-only view (#print-root, visible only under @media print) with one
 * image per page of `pdf`. It replaces whatever the previous print left behind and is
 * kept until the next print, because the system print dialog renders asynchronously.
 */
export async function renderForPrint(pdf: Uint8Array): Promise<void> {
  let root = document.getElementById('print-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'print-root';
    document.body.appendChild(root);
  }
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  root.replaceChildren();

  const doc = await openPdf(pdf);
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(PRINT_DPI / 72, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await page.render({ canvas, viewport: vp }).promise;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('Could not prepare page for printing.');
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const sheet = document.createElement('div');
      sheet.className = 'print-page';
      const img = new Image();
      img.src = url;
      await img.decode();
      sheet.appendChild(img);
      root.appendChild(sheet);
    }
  } finally {
    await doc.loadingTask.destroy();
  }
}
