import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { PageNumberOptions, PageRef, Source, WatermarkOptions } from '@dreampdf/engine';
import { totalRotation, viewport } from '../lib/geometry';
import { getThumbnail, renderWidthFor } from '../lib/thumbnails';
import { useStore } from '../store';
import { Mark, NumberOverlay, PageSvg, WatermarkOverlay, usePageInfo } from './Annotations';
import { CheckIcon, RotateLeftIcon, RotateRightIcon, TrashIcon } from './icons';
import { IS_PHONE } from '../lib/phone';
import { cx } from './ui';
import { tip } from './parts/tip';

/** Lazily render a thumbnail once the element scrolls near the viewport. */
export function useThumbnail(source: Source | undefined, pageIndex: number, cssWidth: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const width = renderWidthFor(cssWidth);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), {
      rootMargin: '400px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || !source) return;
    let alive = true;
    getThumbnail(source, pageIndex, width).then(
      (u) => alive && setUrl(u),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [visible, source, pageIndex, width]);

  return { ref, url, failed };
}

/** The angle to show: follows `rotation` by the short way, so a fourth right turn goes on to 360 instead of spinning back to 0. */
function useTurn(rotation: number): number {
  const turn = useRef({ rotation, shown: rotation });
  if (turn.current.rotation !== rotation) {
    const by = ((rotation - turn.current.rotation + 540) % 360) - 180;
    turn.current = { rotation, shown: turn.current.shown + by };
  }
  return turn.current.shown;
}

/** Page numbers to preview on a thumbnail: the options plus this page's place in the output. */
export interface ThumbNumbers {
  opts: PageNumberOptions;
  index: number;
  count: number;
}

export function Thumb({
  source,
  page,
  size,
  className,
  numbers,
  watermark,
  height = size,
}: {
  source: Source | undefined;
  page: PageRef;
  size: number;
  className?: string;
  numbers?: ThumbNumbers;
  watermark?: WatermarkOptions;
  /** Box height when it isn't square (the image fits inside size x height). */
  height?: number;
}) {
  const { ref, url, failed } = useThumbnail(source, page.pageIndex, size);
  const angle = useTurn(page.rotation);
  const marks = page.annotations ?? [];
  // Only look up page geometry when there is something to draw over the page.
  const info = usePageInfo(marks.length || numbers || watermark ? source : undefined, page.pageIndex);
  // Visible (rotated) page box, sized like the rotated thumbnail image.
  let numberBox: { w: number; h: number; vw: number; vh: number } | null = null;
  if ((numbers || watermark) && info && url) {
    const own = viewport(info, info.rotate);
    const k = Math.min((size - 12) / own.width, (height - 12) / own.height);
    const vis = viewport(info, totalRotation(info, page.rotation));
    numberBox = { w: vis.width * k, h: vis.height * k, vw: vis.width, vh: vis.height };
  }
  return (
    <div ref={ref} className={cx('grid place-items-center *:col-start-1 *:row-start-1', className)} style={{ width: size, height }}>
      {numberBox && (
        <div className="pointer-events-none relative z-[1]" style={{ width: numberBox.w, height: numberBox.h }}>
          {numbers && <NumberOverlay {...numbers} width={numberBox.vw} height={numberBox.vh} />}
          {watermark && <WatermarkOverlay opts={watermark} width={numberBox.vw} height={numberBox.vh} />}
        </div>
      )}
      {url ? (
        <div
          className="relative bg-white shadow-sm ring-1 ring-black/10 transition-transform duration-mid"
          style={{ transform: `rotate(${angle}deg)` }}
        >
          <img src={url} alt="" draggable={false} className="block" style={{ maxWidth: size - 12, maxHeight: height - 12 }} />
          {info && marks.length > 0 && (
            // The image is rendered at the page's own rotation; the wrapper adds the extra one.
            <PageSvg info={info} rotation={info.rotate}>
              {marks.map((a) => (
                <Mark key={a.id} a={a} />
              ))}
            </PageSvg>
          )}
        </div>
      ) : (
        <div
          className={cx(
            'grid place-items-center bg-elevated text-xs text-ink-faint ring-1 ring-black/10',
            !failed && 'animate-pulse',
          )}
          style={{ width: Math.min(size - 12, (height - 12) * 0.72), height: height - 12 }}
        >
          {failed ? 'Preview unavailable' : ''}
        </div>
      )}
    </div>
  );
}

interface Props {
  page: PageRef;
  index: number;
  source: Source | undefined;
  /** Origin colour tag; null hides it (single-file documents). */
  color: string | null;
  size: number;
  selected: boolean;
  /** Being dragged: stays in place, faded, so you can see where it came from. */
  ghosted: boolean;
  /** Which side shows the insertion line (dragging pages or files). */
  dropSide: 'before' | 'after' | null;
  numbers?: PageNumberOptions;
  count: number;
  /** Just came back from the reader on this page: a brief glow. */
  glow: boolean;
  onPointerDown(e: PointerEvent, id: string): void;
  onClick(e: MouseEvent, id: string): void;
  onDoubleClick(id: string): void;
  onContextMenu(e: MouseEvent, id: string): void;
  onRotate(id: string, delta: 90 | -90): void;
  onDelete(id: string): void;
}

export const PageCard = memo(function PageCard(props: Props) {
  const watermark = useStore((s) => s.docs.find((d) => d.id === s.activeId)?.watermark);
  const { page, index, source, color, size, selected, ghosted, dropSide, numbers, count, glow } = props;

  return (
    <div
      data-page-id={page.id}
      tabIndex={-1}
      className={cx(
        'group relative rounded-lg p-1.5 outline-none transition-[opacity,filter] duration-mid',
        ghosted && 'opacity-35 saturate-50',
      )}
      onPointerDown={(e) => props.onPointerDown(e, page.id)}
      onClick={(e) => props.onClick(e, page.id)}
      onDoubleClick={() => props.onDoubleClick(page.id)}
      onContextMenu={(e) => props.onContextMenu(e, page.id)}
      aria-label={`Page ${index + 1}${selected ? ', selected' : ''}`}
      aria-roledescription="draggable page"
    >
      {/* Outside the clipped tile so the glow can spread. */}
      {glow && <span className="glow-ring pointer-events-none absolute inset-x-1.5 top-1.5 z-[2] rounded-lg" style={{ height: size }} />}
      {dropSide && (
        <div
          className={cx(
            'anim-fade absolute top-1 bottom-7 z-10 w-[3px] rounded-full bg-accent-500 shadow-[0_0_0_3px] shadow-accent-500/25',
            dropSide === 'before' ? '-left-[5px]' : '-right-[5px]',
          )}
        />
      )}
      <div
        className={cx(
          'relative overflow-hidden rounded-lg transition-[background-color,box-shadow] duration-mid',
          selected
            ? 'bg-accent-500/15 ring-2 ring-accent-500 dark:bg-accent-400/15'
            : 'bg-tile group-hover:bg-tile-hover',
        )}
      >
        <Thumb source={source} page={page} size={size} watermark={watermark} numbers={numbers && { opts: numbers, index, count }} />

        {/* Which file this page came from (merge documents only) */}
        {color && <span className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: color }} />}

        {selected && (
          <span className="anim-in absolute top-1.5 left-1.5 grid h-5 w-5 place-items-center rounded-full bg-accent-600 text-white shadow ring-2 ring-white/90 dark:ring-black/40">
            <CheckIcon width={14} height={14} strokeWidth={3} />
          </span>
        )}

        {/* Hover actions (not on a phone: there's no hover, and a tap there deleted the page) */}
        {!IS_PHONE && (
        <div
          className="absolute top-1.5 right-1.5 flex gap-0.5 rounded-md bg-black/70 p-0.5 opacity-0 backdrop-blur transition-opacity group-hover:opacity-100"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {(
            [
              ['Rotate left', <RotateLeftIcon width={14} height={14} />, () => props.onRotate(page.id, -90)],
              ['Rotate right', <RotateRightIcon width={14} height={14} />, () => props.onRotate(page.id, 90)],
              ['Delete page', <TrashIcon width={14} height={14} />, () => props.onDelete(page.id)],
            ] as const
          ).map(([label, icon, fn]) => (
            <button
              key={label}
              type="button"
              {...tip(label)}
              aria-label={label}
              onClick={fn}
              className="grid h-6 w-6 place-items-center rounded text-white/90 hover:bg-white/20 hover:text-white"
            >
              {icon}
            </button>
          ))}
        </div>
        )}

        {page.rotation !== 0 && (
          <span className="absolute bottom-2 left-1.5 rounded bg-black/70 px-1 text-xs font-medium text-white">
            {page.rotation}°
          </span>
        )}
      </div>

      <div className="mt-1.5 text-center" {...tip(source?.name)}>
        <span
          className={cx(
            'text-xs tabular-nums',
            selected ? 'font-semibold text-accent-600 dark:text-accent-300' : 'text-ink-muted',
          )}
        >
          {index + 1}
        </span>
      </div>
    </div>
  );
});
