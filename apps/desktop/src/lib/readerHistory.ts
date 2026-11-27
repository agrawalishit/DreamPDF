import { create } from 'zustand';

/**
 * Back and forward in the reader (PC), like a browser: every jump (contents, a link, the page box,
 * first / last page, a far search match) notes where the reader was. Alt+Left goes back to that
 * exact spot, Alt+Right forward again. Each file has its own trail. (The phone has its own
 * "Back to page N" in components/phone/Navigate.tsx.)
 */

/** An exact place in the reader: the page at the top, how far down it, and the zoom. */
export interface Spot {
  pageId: string;
  /** Share of the page's height above the top of the view (can be a little below 0 in the gap). */
  fy: number;
  /** Share of the page's width left of the view's left edge. */
  fx: number;
  zoom: number;
  fit: 'width' | 'page' | null;
  /** The page being read there, to name it ("Back to page 4"). */
  readId: string;
}

export interface Trail {
  back: Spot[];
  forward: Spot[];
}

const KEEP = 50;
export const EMPTY_TRAIL: Trail = { back: [], forward: [] };

/** A jump from `from`: it can be gone back to, and the way forward is forgotten. */
export function noteJump(trail: Trail, from: Spot): Trail {
  const last = trail.back.at(-1);
  const same = last && last.pageId === from.pageId && Math.abs(last.fy - from.fy) < 0.02 && last.zoom === from.zoom;
  return { back: same ? trail.back : [...trail.back, from].slice(-KEEP), forward: [] };
}

/**
 * One step back (or forward) from `here`, skipping spots whose pages were deleted (`alive`).
 * Null when there's nowhere to go.
 */
export function step(trail: Trail, here: Spot, dir: 'back' | 'forward', alive: (pageId: string) => boolean): { trail: Trail; to: Spot } | null {
  const from = [...trail[dir]];
  const other = dir === 'back' ? 'forward' : 'back';
  while (from.length) {
    const to = dir === 'back' ? from.pop()! : from.shift()!;
    if (!alive(to.pageId)) continue;
    const rest = dir === 'back' ? [...trail.forward] : [...trail.back];
    if (dir === 'back') rest.unshift(here);
    else rest.push(here);
    return { trail: { [dir]: from, [other]: rest } as unknown as Trail, to };
  }
  return null;
}

/** The trail of every file, and the chip offering the way back after a jump. */
export const useTrail = create<{
  trails: Record<string, Trail>;
  /** Shown for a while after a jump (or after going back: then it offers the way forward). */
  chip: { docId: string; dir: 'back' | 'forward'; at: number } | null;
}>(() => ({ trails: {}, chip: null }));

export const trailOf = (docId: string) => useTrail.getState().trails[docId] ?? EMPTY_TRAIL;

export function setTrail(docId: string, trail: Trail, chip: 'back' | 'forward' | null) {
  useTrail.setState((s) => ({
    trails: { ...s.trails, [docId]: trail },
    chip: chip ? { docId, dir: chip, at: Date.now() } : s.chip?.docId === docId ? null : s.chip,
  }));
}

export const hideChip = () => useTrail.setState({ chip: null });
