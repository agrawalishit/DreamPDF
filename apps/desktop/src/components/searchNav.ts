import { useSearch } from '../lib/search';
import { readerApi } from './ReadView';

/** Bring a match into view (a little above the middle, where the eye is), and focus it. */
export function showHit(i: number, tries = 40) {
  const hit = useSearch.getState().hits[i];
  if (!hit) return;
  useSearch.setState({ current: i });
  const ctx = readerApi.pageContext?.(hit.pageId);
  const q = hit.quads[0];
  if (ctx && q) {
    const [a, b, c, d, e, f] = ctx.vp.transform as [number, number, number, number, number, number];
    const px = (q[0]! + q[4]!) / 2;
    const py = (q[1]! + q[5]!) / 2;
    if (readerApi.reveal?.(hit.pageId, a * px + c * py + e, b * px + d * py + f)) return;
  }
  // The reader is still opening (Ctrl+F in the pages view, or another file).
  if (tries > 0)
    setTimeout(() => {
      const s = useSearch.getState();
      if (s.current === i && s.hits[i] === hit) showHit(i, tries - 1);
    }, 50);
}

/** The next or previous match, round and round. */
export function stepHit(by: 1 | -1): boolean {
  const { hits, current } = useSearch.getState();
  if (!hits.length) return false;
  showHit((current + by + hits.length) % hits.length);
  return true;
}
