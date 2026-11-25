import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { haptic } from '../../lib/haptics';
import { getDoc } from '../../lib/thumbnails';
import { useStore, type Doc } from '../../store';
import { ArrowUpIcon, BookIcon, XIcon } from '../icons';
import { readerApi } from '../ReadView';
import { cx } from '../ui';
import { Sheet } from './parts';

/**
 * Getting around a long PDF on a phone: a fast-scroll handle on the right edge, "Go to page"
 * with the PDF's contents (tap the page counter), and "Back to page N" after any jump.
 */

// ---- back to where I was -------------------------------------------------------

interface Spot {
  docId: string;
  page: number;
  top: number;
  left: number;
  zoom: number;
}

/** `dragging`: the fast-scroll handle is held (it shows the page number itself). */
export const useJump = create<{ back: Spot | null; dragging: boolean }>()(() => ({ back: null, dragging: false }));

/** Note the spot being left, so "Back to page N" can return to it. */
export function noteSpot(doc: Doc) {
  readerApi.release?.();
  const el = readerApi.scroller?.();
  if (!el) return;
  useJump.setState({ back: { docId: doc.id, page: doc.readIndex, top: el.scrollTop, left: el.scrollLeft, zoom: useStore.getState().zoom } });
}

/** Jump to a page, remembering where the reader was. */
export function jumpTo(doc: Doc, i: number) {
  if (i === doc.readIndex) {
    readerApi.release?.();
    return readerApi.goTo?.(i);
  }
  noteSpot(doc);
  readerApi.goTo?.(i);
}

/** The "Back to page N" chip shown after a jump. Tapping it returns, and offers the way back again. */
export function BackChip({ doc, raised }: { doc: Doc; raised: boolean }) {
  const back = useJump((s) => s.back);
  const shown = back?.docId === doc.id && back.page !== doc.readIndex ? back : null;
  // It steps aside after a while; the reader is what matters.
  useEffect(() => {
    if (!shown) return;
    const t = window.setTimeout(() => useJump.setState({ back: null }), 25000);
    return () => window.clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  const go = () => {
    haptic.light();
    readerApi.release?.();
    const el = readerApi.scroller?.();
    const from: Spot | null = el ? { docId: doc.id, page: doc.readIndex, top: el.scrollTop, left: el.scrollLeft, zoom: useStore.getState().zoom } : null;
    if (el && Math.abs(useStore.getState().zoom - shown.zoom) < 0.001) {
      el.scrollTop = shown.top;
      el.scrollLeft = shown.left;
    } else readerApi.goTo?.(shown.page);
    // Now the way back leads to where the jump went.
    useJump.setState({ back: from });
  };
  return (
    <div
      data-nav-ui
      data-mark-ui
      className={cx('anim-rise absolute left-1/2 z-20 flex -translate-x-1/2 items-center rounded-full bg-elevated shadow-xl shadow-black/30 ring-1 ring-line transition-[bottom] duration-200', raised ? 'bottom-[5.5rem]' : 'bottom-5')}
    >
      <button className="flex h-11 items-center gap-2 pr-2 pl-4 text-[14px] font-medium text-ink active:opacity-70" onClick={go}>
        <ArrowUpIcon width={18} height={18} className={cx('text-accent-500', shown.page > doc.readIndex && 'rotate-180')} />
        Back to page {shown.page + 1}
      </button>
      <button aria-label="Dismiss" className="grid h-11 w-10 place-items-center text-ink-muted active:opacity-70" onClick={() => useJump.setState({ back: null })}>
        <XIcon width={16} height={16} />
      </button>
    </div>
  );
}

// ---- go to page + contents ----------------------------------------------------------

interface Heading {
  title: string;
  page: number;
  depth: number;
}

/** The PDF's own contents (its outline), as pages of this document. */
async function contentsOf(doc: Doc): Promise<Heading[]> {
  const sourceId = doc.sourceId ?? doc.pages[0]?.sourceId;
  const source = sourceId ? useStore.getState().sources.get(sourceId) : undefined;
  if (!source) return [];
  const pdf = await getDoc(source);
  const outline = await pdf.getOutline();
  if (!outline?.length) return [];
  const out: Heading[] = [];
  const walk = async (items: typeof outline, depth: number) => {
    for (const item of items) {
      let page = -1;
      try {
        const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
        const ref = dest?.[0];
        const index = typeof ref === 'number' ? ref : ref ? await pdf.getPageIndex(ref) : -1;
        page = doc.pages.findIndex((p) => p.sourceId === source.id && p.pageIndex === index);
      } catch {
        // A heading that points nowhere is still shown, just not tappable.
      }
      out.push({ title: item.title.trim() || 'Untitled', page, depth });
      if (item.items?.length && depth < 3) await walk(item.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}

/** "Go to page": a number to type, a slider, and the PDF's contents when it has them. */
export function GoToPage({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const n = doc.pages.length;
  const [value, setValue] = useState(String(doc.readIndex + 1));
  const [slide, setSlide] = useState(doc.readIndex + 1);
  const [contents, setContents] = useState<Heading[] | null>(null);
  useEffect(() => {
    let live = true;
    contentsOf(doc).then((c) => live && setContents(c), () => live && setContents([]));
    return () => {
      live = false;
    };
    // The contents don't change while the sheet is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const page = Number.parseInt(value, 10);
  const valid = page >= 1 && page <= n;
  const go = (i: number) => {
    haptic.light();
    onClose();
    jumpTo(doc, i);
  };
  // The heading the reader is in now.
  const current = contents ? contents.reduce((best, h, i) => (h.page >= 0 && h.page <= doc.readIndex ? i : best), -1) : -1;

  return (
    <Sheet title="Go to page" onClose={onClose}>
      <form
        className="flex items-center gap-3 px-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) go(page - 1);
        }}
      >
        <div className="flex h-14 flex-1 items-center rounded-2xl bg-sunken px-4 ring-1 ring-line focus-within:ring-2 focus-within:ring-accent-500">
          <input
            inputMode="numeric"
            enterKeyHint="go"
            aria-label="Page number"
            className="w-full min-w-0 bg-transparent text-xl font-semibold text-ink tabular-nums outline-none"
            value={value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 5);
              setValue(v);
              const p = Number.parseInt(v, 10);
              if (p >= 1 && p <= n) setSlide(p);
            }}
          />
          <span className="shrink-0 text-[15px] text-ink-muted">of {n}</span>
        </div>
        <button
          type="submit"
          disabled={!valid}
          className="h-14 shrink-0 rounded-2xl bg-accent-600 px-6 text-[15px] font-semibold text-white active:bg-accent-700 disabled:opacity-40"
        >
          Go
        </button>
      </form>
      {n > 2 && (
        <input
          type="range"
          aria-label="Page"
          min={1}
          max={n}
          value={slide}
          className="mt-5 mb-2 w-full accent-[var(--color-accent-500)]"
          onChange={(e) => {
            const p = Number(e.target.value);
            if (p !== slide) haptic.select();
            setSlide(p);
            setValue(String(p));
          }}
          onPointerUp={() => go(slide - 1)}
        />
      )}
      {contents && contents.length > 0 && (
        <>
          <div className="mt-4 mb-1 flex items-center gap-2 px-1 text-xs font-semibold tracking-wide text-ink-muted uppercase">
            <BookIcon width={14} height={14} /> Contents
          </div>
          <ul>
            {contents.map((h, i) => (
              <li key={i}>
                <button
                  disabled={h.page < 0}
                  className={cx(
                    'flex min-h-12 w-full items-center gap-3 rounded-xl py-2 pr-2 text-left active:bg-hover disabled:opacity-50',
                    i === current ? 'bg-accent-500/12 text-accent-600 dark:text-accent-300' : 'text-ink',
                  )}
                  style={{ paddingLeft: 12 + h.depth * 16 }}
                  onClick={() => go(h.page)}
                >
                  <span className={cx('flex-1 text-[15px] leading-snug', h.depth === 0 && 'font-medium')}>{h.title}</span>
                  {h.page >= 0 && <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{h.page + 1}</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}

// ---- fast-scroll handle ----------------------------------------------------------------

/** Top and bottom of the handle's track, clear of the bars. */
const TRACK_TOP = 64;
const TRACK_BOTTOM = 88;
const THUMB = 52;

/**
 * A handle on the right edge for long files: shows while scrolling, and dragging it runs
 * through the whole file, with the page number beside the finger.
 */
export function FastScroll({ doc }: { doc: Doc }) {
  const [shown, setShown] = useState(false);
  const [drag, setDrag] = useState(false);
  const [at, setAt] = useState(0); // 0..1 through the file
  const [height, setHeight] = useState(0);
  const hide = useRef(0);
  const dragging = useRef<{ id: number; grab: number } | null>(null);
  const n = doc.pages.length;

  useEffect(() => {
    let el: HTMLDivElement | null = null;
    let raf = 0;
    const onScroll = () => {
      if (!el) return;
      const room = el.scrollHeight - el.clientHeight;
      setAt(room > 0 ? el.scrollTop / room : 0);
      setHeight(el.clientHeight);
      if (room < el.clientHeight * 2) return; // short files don't need it
      setShown(true);
      window.clearTimeout(hide.current);
      if (!dragging.current) hide.current = window.setTimeout(() => setShown(false), 1400);
    };
    // The reader's scroller appears once it has mounted.
    const attach = () => {
      el = readerApi.scroller?.() ?? null;
      if (!el) {
        raf = requestAnimationFrame(attach);
        return;
      }
      el.addEventListener('scroll', onScroll, { passive: true });
    };
    attach();
    return () => {
      cancelAnimationFrame(raf);
      el?.removeEventListener('scroll', onScroll);
      window.clearTimeout(hide.current);
    };
  }, [doc.id]);

  if (n < 4 || height === 0) return null;
  const track = Math.max(1, height - TRACK_TOP - TRACK_BOTTOM - THUMB);
  const y = TRACK_TOP + at * track;

  const follow = (clientY: number, grab: number, box: DOMRect) => {
    const el = readerApi.scroller?.();
    if (!el) return;
    const share = Math.min(1, Math.max(0, (clientY - box.top - grab - TRACK_TOP) / track));
    el.scrollTop = share * (el.scrollHeight - el.clientHeight);
  };

  return (
    <div
      data-nav-ui
      data-mark-ui
      className={cx(
        'absolute right-0 z-20 flex touch-none items-center transition-opacity duration-300',
        shown || drag ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
      style={{ top: y, height: THUMB }}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = { id: e.pointerId, grab: e.clientY - box.top - y };
        window.clearTimeout(hide.current);
        noteSpot(doc);
        setDrag(true);
        useJump.setState({ dragging: true });
        haptic.light();
      }}
      onPointerMove={(e) => {
        const d = dragging.current;
        if (!d || d.id !== e.pointerId) return;
        follow(e.clientY, d.grab, e.currentTarget.parentElement!.getBoundingClientRect());
      }}
      onPointerUp={(e) => {
        if (dragging.current?.id !== e.pointerId) return;
        dragging.current = null;
        setDrag(false);
        useJump.setState({ dragging: false });
        hide.current = window.setTimeout(() => setShown(false), 1400);
      }}
      onPointerCancel={() => {
        dragging.current = null;
        setDrag(false);
        useJump.setState({ dragging: false });
      }}
    >
      {drag && (
        <span className="anim-pop mr-2 rounded-full bg-black/75 px-3 py-1.5 text-[14px] font-semibold text-white tabular-nums shadow-lg">
          {doc.readIndex + 1} / {n}
        </span>
      )}
      {/* A wide invisible grab area around a slim tab. */}
      <span className="flex h-full w-11 items-center justify-end">
        <span
          className={cx(
            'flex h-11 flex-col items-center justify-center gap-[3px] rounded-l-full bg-elevated pl-1 shadow-lg shadow-black/30 ring-1 ring-line transition-[width] duration-150',
            drag ? 'w-9' : 'w-7',
          )}
        >
          <span className="h-[2px] w-3 rounded-full bg-ink-muted" />
          <span className="h-[2px] w-3 rounded-full bg-ink-muted" />
          <span className="h-[2px] w-3 rounded-full bg-ink-muted" />
        </span>
      </span>
    </div>
  );
}
