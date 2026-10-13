/** "2.4 MB" */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

const PAPER: [string, number, number][] = [
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['A5', 148, 210],
  ['Letter', 215.9, 279.4],
  ['Legal', 215.9, 355.6],
  ['B5', 176, 250],
];

/** Page size in points → "A4 · 210 × 297 mm" (or just the mm when it's no standard size). */
export function describePageSize(wPt: number, hPt: number): { name: string | null; mm: string; orientation: string } {
  const w = (wPt * 25.4) / 72;
  const h = (hPt * 25.4) / 72;
  const [a, b] = w < h ? [w, h] : [h, w];
  const match = PAPER.find(([, pw, ph]) => Math.abs(pw - a) < 3 && Math.abs(ph - b) < 3);
  return {
    name: match?.[0] ?? null,
    mm: `${Math.round(w)} × ${Math.round(h)} mm`,
    orientation: Math.abs(w - h) < 1 ? 'Square' : w > h ? 'Landscape' : 'Portrait',
  };
}

/** Folder part of a path, for display. */
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
