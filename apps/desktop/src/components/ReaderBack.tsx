import { useEffect, useRef } from 'react';
import { hideChip, setTrail, step, trailOf, useTrail } from '../lib/readerHistory';
import { useStore, type Doc } from '../store';
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from './icons';
import { tip } from './parts/tip';
import { useLeave } from './parts/useLeave';
import { readerFor } from './ReadView';
import { cx } from './ui';

/** Go back (or forward) to the spot before a jump. False when there's nowhere to go. */
export function travel(docId: string, dir: 'back' | 'forward'): boolean {
  const api = readerFor(docId);
  const doc = useStore.getState().docs.find((d) => d.id === docId);
  const here = api?.spot?.();
  if (!api || !doc || !here) return false;
  const alive = (id: string) => doc.pages.some((p) => p.id === id);
  const r = step(trailOf(docId), here, dir, alive);
  if (!r) return false;
  // Having gone back, the chip offers the way forward again, and the other way round.
  const next = dir === 'back' ? (r.trail.forward.length ? 'forward' : null) : r.trail.back.length ? 'back' : null;
  setTrail(docId, r.trail, next);
  api.restore?.(r.to);
  return true;
}

const SHOWN_MS = 25_000;

/** "Back to page N" for a while after a jump, at the bottom of the reader. */
export function BackChip({ doc }: { doc: Doc }) {
  const chip = useTrail((s) => (s.chip?.docId === doc.id ? s.chip : null));
  const trail = useTrail((s) => s.trails[doc.id]);
  const target = chip && trail ? (chip.dir === 'back' ? trail.back.at(-1) : trail.forward[0]) : undefined;
  const page = target ? doc.pages.findIndex((p) => p.id === target.readId) : -1;
  // Already back on that page by other means: nothing to offer.
  const shown = chip && page >= 0 && page !== doc.readIndex ? chip : null;
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref, 'rise', { key: `back-${doc.id}` });

  useEffect(() => {
    if (!chip) return;
    const t = window.setTimeout(hideChip, Math.max(0, chip.at + SHOWN_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [chip]);

  if (!shown) return null;
  const back = shown.dir === 'back';
  const Icon = back ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <div
      ref={ref}
      data-mark-ui
      className="anim-rise absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center rounded-full bg-elevated shadow-card ring-1 ring-line"
    >
      <button
        type="button"
        className={cx('flex h-8 items-center gap-1.5 rounded-l-full pr-2 pl-3 text-sm font-medium text-ink transition-colors duration-fast hover:bg-hover active:scale-[0.97]', 'outline-none focus-visible:ring-2 focus-visible:ring-accent-500')}
        {...tip(back ? 'Back to where you were' : 'Forward again', { shortcut: back ? 'back' : 'forward', more: back ? 'Or the mouse’s back button' : undefined })}
        onClick={() => travel(doc.id, shown.dir)}
      >
        <Icon width={16} height={16} className="text-accent-700 dark:text-accent-300" />
        {back ? 'Back' : 'Forward'} to page {page + 1}
      </button>
      <button
        type="button"
        aria-label="Hide"
        {...tip('Hide')}
        className="grid h-8 w-8 place-items-center rounded-r-full text-ink-muted transition-colors duration-fast outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent-500"
        onClick={hideChip}
      >
        <XIcon width={14} height={14} />
      </button>
    </div>
  );
}

