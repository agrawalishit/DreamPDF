import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { usePref } from '../lib/prefs';
import { cx } from './ui';
import { tip } from './parts/tip';
import { useSlide } from './parts/useSlide';

const GAP = 8;

/**
 * A panel's place beside the main card: on the right with side tabs, on the left with top tabs
 * (so it never sits next to the files). Slides in/out when toggled, resizable from its inner edge
 * (drag it fully outwards to hide, double-click to reset). Appears instantly when `instantKey`
 * changes (a view switch), so the main view is already at its final width when the view
 * transition measures it.
 */
export function SideSlot({
  show,
  width,
  min,
  max,
  collapseAt,
  defaultWidth,
  label,
  instantKey,
  onWidth,
  onHide,
  children,
}: {
  show: boolean;
  width: number;
  min: number;
  max: number;
  /** Dragging narrower than this hides the panel. */
  collapseAt: number;
  defaultWidth: number;
  label: string;
  instantKey: unknown;
  onWidth(px: number): void;
  onHide(): void;
  children: (width: number) => ReactNode;
}) {
  const left = usePref('fileTabs') === 'top';
  // Width while resizing; kept in a ref too, since pointer events can outpace renders.
  const [live, setLiveState] = useState<number | null>(null);
  const liveRef = useRef<number | null>(null);
  const setLive = (w: number | null) => {
    liveRef.current = w;
    setLiveState(w);
  };
  const startRef = useRef<{ x: number; w: number } | null>(null);
  const [seenKey, setSeenKey] = useState(instantKey);
  const [instant, setInstant] = useState(false);
  // A drag that hid the panel already showed it gone: nothing left to slide.
  const dragHid = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const leaving = useSlide(content, show, left ? 'left' : 'right', instant || seenKey !== instantKey || dragHid.current);
  useLayoutEffect(() => {
    dragHid.current = false;
  });
  // The width it had, for sliding out after its room is gone.
  const lastShown = useRef(width);
  if (seenKey !== instantKey) {
    setSeenKey(instantKey);
    setInstant(true);
  }
  useLayoutEffect(() => {
    if (!instant) return;
    // A timer, not a frame: a window that isn't drawn runs no frames.
    const t = window.setTimeout(() => setInstant(false), 50);
    return () => window.clearTimeout(t);
  }, [instant]);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startRef.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    setLive(width);
    document.body.style.cursor = 'col-resize';
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    // On the left the panel grows to the right, on the right to the left.
    if (s) setLive(s.w + (left ? 1 : -1) * (e.clientX - s.x));
  };
  const onUp = () => {
    const w = liveRef.current;
    startRef.current = null;
    setLive(null);
    document.body.style.cursor = '';
    if (w === null) return;
    if (w < collapseAt) {
      dragHid.current = true;
      onHide();
    } else onWidth(w);
  };

  const resizing = live !== null;
  const shown = resizing ? (live < collapseAt ? 0 : Math.min(max, Math.max(min, live))) : show ? width : 0;
  if (shown) lastShown.current = shown;
  const inner = Math.max(leaving ? lastShown.current : shown, min);

  return (
    // Its room changes once, at once; only the content's picture slides (useSlide), so the page
    // beside it is laid out and drawn once rather than on every frame.
    <div
      className={cx('relative shrink-0', leaving ? 'z-20 overflow-visible' : 'overflow-hidden')}
      // Placed by CSS order, so changing sides doesn't remount the panel.
      style={{ width: shown ? shown + GAP : 0, order: left ? -1 : undefined }}
      aria-hidden={!shown}
    >
      <div
        ref={content}
        inert={leaving || undefined}
        className={cx('h-full', left ? 'pr-2' : 'pl-2', leaving && cx('absolute inset-y-0', left ? 'left-0' : 'right-0'))}
        style={{ width: inner + GAP }}
      >
        {(show || resizing || leaving) && children(inner)}
      </div>
      {(shown > 0 || resizing) && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label}`}
          {...tip(`Drag to resize · drag fully ${left ? 'left' : 'right'} to hide · double-click to reset`)}
          className={cx('group absolute top-0 bottom-0 z-10 cursor-col-resize', left ? 'right-0' : 'left-0')}
          style={{ width: GAP }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={() => onWidth(defaultWidth)}
        >
          <span
            className={cx(
              'absolute inset-y-3 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors duration-fast',
              resizing ? 'bg-accent-500' : 'group-hover:bg-accent-500/60',
            )}
          />
        </div>
      )}
    </div>
  );
}
