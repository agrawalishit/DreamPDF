import { haptic } from '../../lib/haptics';
import { textRuns } from '../../lib/search';
import { ZOOM_MAX, useStore, type Doc } from '../../store';
import { readerApi } from '../ReadView';

/**
 * Double-tap zoom, like a phone's photo or PDF viewer, but aware of the page: zoomed out, it
 * zooms so the column of text under the finger fills the screen; zoomed in, it goes back to
 * the whole width. Pages without text (scans OCR couldn't read) just zoom in twice as far.
 */
export async function smartZoom(doc: Doc, clientX: number, clientY: number) {
  const el = readerApi.scroller?.();
  if (!el) return;
  const zoom = useStore.getState().zoom;
  const base = readerApi.fitWidthZoom?.() ?? zoom;
  haptic.light();
  if (zoom > base * 1.15) {
    readerApi.zoomAt?.(base, clientX, clientY);
    // Back to following the screen's width (and the trimmed margins).
    requestAnimationFrame(() => useStore.setState({ fit: 'width' }));
    return;
  }

  const ctx = readerApi.pageAt?.(clientX, clientY);
  const ref = ctx && doc.pages.find((p) => p.id === ctx.pageId);
  const source = ref && useStore.getState().sources.get(ref.sourceId);
  let column: [number, number] | null = null;
  if (ctx && ref && source) {
    try {
      column = columnAt(await textRuns(source, ref.pageIndex), ctx.vp.transform, ...ctx.toVisible({ clientX, clientY }));
    } catch {
      column = null;
    }
  }
  const box = el.getBoundingClientRect();
  const room = box.width - 16;
  let target = zoom * 2;
  if (column && ctx) {
    // A page point is `zoom` CSS pixels on screen.
    const z = room / (column[1] - column[0]);
    // Only worth it if it's a real step in.
    if (z > zoom * 1.2) target = z;
    else column = null;
  }
  target = Math.min(ZOOM_MAX, target);
  readerApi.zoomAt?.(target, clientX, clientY);
  if (!column || !ctx) return;
  // Once the zoom has applied, line the column up with the left of the screen.
  const [x0] = column;
  setTimeout(() => {
    const now = readerApi.pageContext?.(ctx.pageId);
    if (!now) return;
    const [cx] = now.toClient(x0, 0);
    el.scrollLeft += cx - (box.left + 8);
  }, 60);
}

/** The column of text around a point (visible page points), as its left and right edge. */
function columnAt(runs: { ox: number; oy: number; dx: number; dy: number; len: number; size: number }[], t: number[], vx: number, vy: number): [number, number] | null {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = t;
  const map = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f] as const;
  const boxes = runs
    .filter((r) => r.len > 0)
    .map((r) => {
      const ux = -r.dy;
      const uy = r.dx;
      const pts = [
        map(r.ox, r.oy),
        map(r.ox + r.dx * r.len, r.oy + r.dy * r.len),
        map(r.ox + ux * r.size, r.oy + uy * r.size),
        map(r.ox + r.dx * r.len + ux * r.size, r.oy + r.dy * r.len + uy * r.size),
      ];
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
  if (!boxes.length) return null;
  const heights = boxes.map((q) => q.y1 - q.y0).sort((p, q) => p - q);
  const lh = Math.max(4, heights[Math.floor(heights.length / 2)]!);
  // The lines near the finger, merged sideways into columns.
  const near = boxes.filter((q) => Math.abs((q.y0 + q.y1) / 2 - vy) < lh * 10).sort((p, q) => p.x0 - q.x0);
  const cols: [number, number][] = [];
  for (const q of near) {
    const last = cols.at(-1);
    if (last && q.x0 - last[1] < lh * 1.2) last[1] = Math.max(last[1], q.x1);
    else cols.push([q.x0, q.x1]);
  }
  let best: [number, number] | null = null;
  let bestD = lh * 2;
  for (const col of cols) {
    const dist = vx < col[0] ? col[0] - vx : vx > col[1] ? vx - col[1] : 0;
    if (dist <= bestD) {
      bestD = dist;
      best = col;
    }
  }
  if (!best) return null;
  const pad = lh * 0.6;
  return [best[0] - pad, best[1] + pad];
}
