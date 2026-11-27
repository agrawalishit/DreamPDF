import { useEffect, useState } from 'react';
import { keyHint } from '../lib/shortcuts';
import { THUMB_MAX, THUMB_MIN, ZOOM_MAX, ZOOM_MIN, nextZoomStep, useStore, type Doc } from '../store';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, FitPageIcon, FitWidthIcon, MinusIcon, PlusIcon, RulerIcon, ZoomIcon } from './icons';
import { MenuButton } from './parts/Menu';
import { tip } from './parts/tip';
import { readerApi } from './ReadView';
import { IconButton, type MenuItem } from './ui';

/** The page being read: shows its number, and Enter goes to the one typed. */
function PageBox({ doc }: { doc: Doc }) {
  const [text, setText] = useState(String(doc.readIndex + 1));
  useEffect(() => setText(String(doc.readIndex + 1)), [doc.readIndex]);
  return (
    <label className="flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap text-ink-muted tabular-nums" {...tip('Type a page number and press Enter')}>
      <input
        aria-label="Page number"
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const n = Math.min(doc.pages.length, Math.max(1, Number(text) || 1));
            readerApi.goTo?.(n - 1);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') e.currentTarget.blur();
        }}
        onBlur={() => setText(String(doc.readIndex + 1))}
        className="h-8 w-11 rounded-md border border-line-strong bg-canvas text-center text-[13px] text-ink tabular-nums outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/25"
      />
      / {doc.pages.length}
    </label>
  );
}

export function PageNav({ doc, arrows }: { doc: Doc; arrows: boolean }) {
  const last = doc.pages.length - 1;
  const go = (i: number) => readerApi.goTo?.(Math.min(last, Math.max(0, i)));
  return (
    <div role="group" aria-label="Page" className="flex shrink-0 items-center gap-0.5">
      {arrows && (
        <IconButton label="Previous page" shortcut="prevPage" why="This is the first page" disabled={doc.readIndex <= 0} onClick={() => go(doc.readIndex - 1)}>
          <ChevronLeftIcon className="size-icon-md" />
        </IconButton>
      )}
      <PageBox doc={doc} />
      {arrows && (
        <IconButton label="Next page" shortcut="nextPage" why="This is the last page" disabled={doc.readIndex >= last} onClick={() => go(doc.readIndex + 1)}>
          <ChevronRightIcon className="size-icon-md" />
        </IconButton>
      )}
    </div>
  );
}

const PERCENTS = [50, 75, 125, 150, 200, 300, 400];
const zoomTo = (z: number) => (readerApi.zoomTo ? readerApi.zoomTo(z) : useStore.getState().setZoom(z));

/** Zoom, with everything about how pages fit in its menu. Draws again by itself: zooming must not redraw the bar. */
export function ZoomControls({ buttons }: { buttons: boolean }) {
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.fit);
  const rulers = useStore((s) => s.rulers);
  const percent = Math.round(zoom * 100);
  const items = (): (MenuItem | 'sep')[] => [
    { label: 'Fit page', icon: <FitPageIcon className="size-icon-md" />, shortcut: keyHint('fitPage'), checked: fit === 'page', onSelect: () => readerApi.fit?.('page') },
    { label: 'Fit width', icon: <FitWidthIcon className="size-icon-md" />, shortcut: keyHint('fitWidth'), checked: fit === 'width', onSelect: () => readerApi.fit?.('width') },
    { label: 'Actual size (100%)', icon: <ZoomIcon className="size-icon-md" />, shortcut: keyHint('actualSize'), checked: !fit && percent === 100, onSelect: () => zoomTo(1) },
    'sep',
    ...PERCENTS.map((p) => ({ label: `${p}%`, checked: !fit && percent === p, onSelect: () => zoomTo(p / 100) })),
    'sep',
    {
      label: rulers ? 'Hide rulers' : 'Show rulers',
      icon: <RulerIcon className="size-icon-md" />,
      shortcut: keyHint('toggleRulers'),
      onSelect: () => useStore.getState().setRulers(!rulers),
    },
  ];
  return (
    <div role="group" aria-label="Zoom" className="flex shrink-0 items-center gap-0.5">
      {buttons && (
        <IconButton label="Zoom out" shortcut="zoomOut" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(nextZoomStep(zoom, -1))}>
          <MinusIcon className="size-icon-md" />
        </IconButton>
      )}
      <MenuButton items={items} align="end" menuLabel="Zoom" aria-label={`Zoom, ${percent}%`} tip="Zoom and fit" className="w-[4.25rem] gap-1 px-0 tabular-nums">
        {percent}%
        <ChevronDownIcon className="size-icon-sm text-ink-muted" />
      </MenuButton>
      {buttons && (
        <IconButton label="Zoom in" shortcut="zoomIn" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(nextZoomStep(zoom, 1))}>
          <PlusIcon className="size-icon-md" />
        </IconButton>
      )}
    </div>
  );
}

/**
 * Thumbnail size that fills the grid's width with readable pages: about 240 px each,
 * sized so the columns use the whole row (no leftover strip).
 */
function fitThumbnails() {
  const el = document.querySelector<HTMLElement>('[data-page-scroller]');
  if (!el) return;
  const avail = el.clientWidth - 40; // grid padding
  const GAP = 8;
  const CARD_PAD = 12;
  const cols = Math.max(1, Math.round((avail + GAP) / (240 + CARD_PAD + GAP)));
  const size = Math.floor((avail - (cols - 1) * GAP) / cols) - CARD_PAD;
  useStore.getState().setThumbSize(Math.min(THUMB_MAX, size));
}

/** How big the pages are in the Pages view. */
export function ThumbControls({ slider, fit }: { slider: boolean; fit: boolean }) {
  const size = useStore((s) => s.thumbSize);
  const { stepThumbSize, setThumbSize } = useStore.getState();
  return (
    <div role="group" aria-label="Thumbnail size" className="flex shrink-0 items-center gap-0.5">
      {fit && (
        <IconButton label="Fit pages to the width" onClick={fitThumbnails}>
          <FitWidthIcon className="size-icon-md" />
        </IconButton>
      )}
      <IconButton label="Smaller thumbnails" shortcut="thumbsSmaller" disabled={size <= THUMB_MIN} onClick={() => stepThumbSize(-1)}>
        <MinusIcon className="size-icon-md" />
      </IconButton>
      {slider && (
        <input
          type="range"
          min={THUMB_MIN}
          max={THUMB_MAX}
          step={8}
          value={size}
          onChange={(e) => setThumbSize(Number(e.target.value))}
          className="w-24 accent-accent-600"
          aria-label="Thumbnail size"
        />
      )}
      <IconButton label="Larger thumbnails" shortcut="thumbsBigger" disabled={size >= THUMB_MAX} onClick={() => stepThumbSize(1)}>
        <PlusIcon className="size-icon-md" />
      </IconButton>
    </div>
  );
}
