import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cx } from './ui';
import { tip } from './parts/tip';

const GAP = 8;

/**
 * A panel's place on the right of the main card: slides in/out when toggled, resizable
 * from its left edge (drag far right to hide, double-click to reset). Appears instantly
 * when `instantKey` changes (a view switch), so the main view is already at its final
 * width when the view transition measures it.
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
  if (seenKey !== instantKey) {
    setSeenKey(instantKey);
    setInstant(true);
  }
  useEffect(() => {
    if (!instant) return;
    const raf = requestAnimationFrame(() => setInstant(false));
    return () => cancelAnimationFrame(raf);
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
    if (s) setLive(s.w - (e.clientX - s.x));
  };
  const onUp = () => {
    const w = liveRef.current;
    startRef.current = null;
    setLive(null);
    document.body.style.cursor = '';
    if (w === null) return;
    if (w < collapseAt) onHide();
    else onWidth(w);
  };

  const resizing = live !== null;
  const shown = resizing ? (live < collapseAt ? 0 : Math.min(max, Math.max(min, live))) : show ? width : 0;
  const inner = Math.max(shown, min);

  return (
    <div
      className={cx('relative shrink-0 overflow-hidden', !resizing && !instant && 'transition-[width] duration-slow ease-[var(--ease-out)]')}
      style={{ width: shown ? shown + GAP : 0 }}
      aria-hidden={!shown}
    >
      <div className="h-full pl-2" style={{ width: inner + GAP }}>
        {(show || resizing) && children(inner)}
      </div>
      {(shown > 0 || resizing) && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label}`}
          {...tip('Drag to resize · drag fully right to hide · double-click to reset')}
          className="group absolute top-0 bottom-0 left-0 z-10 cursor-col-resize"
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
