import { useEffect, useState } from 'react';
import { keyHint } from '../lib/shortcuts';
import { THUMB_MAX, THUMB_MIN, ZOOM_MAX, ZOOM_MIN, nextZoomStep, useStore, type Doc } from '../store';
import { BookIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ColumnsIcon, DropletIcon, FitPageIcon, FitWidthIcon, MinusIcon, MoonIcon, PlusIcon, RulerIcon, SunIcon, ZoomIcon } from './icons';
import { rowIndex, rowsOf, setSpread, spreadOf, stepRow, useSpread, useSpreads, type Spread } from '../lib/spread';
import { useReading, type PageTone } from '../lib/reading';
import { IS_PHONE } from '../lib/phone';
import { MenuButton } from './parts/Menu';
import { tip } from './parts/tip';
import { readerApi } from './ReadView';
import { IconButton, type MenuItem } from './ui';

/** The page being read: shows its number, and Enter goes to the one typed. */
/** `total`: "/ 48" beside the box; a short bar leaves it to the hover text. */
function PageBox({ doc, total = true }: { doc: Doc; total?: boolean }) {
  const [text, setText] = useState(String(doc.readIndex + 1));
  useEffect(() => setText(String(doc.readIndex + 1)), [doc.readIndex]);
  return (
    <label className="flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap text-ink-muted tabular-nums" {...tip(total ? 'Type a page number and press Enter' : `Page ${doc.readIndex + 1} of ${doc.pages.length}`, total ? undefined : { more: 'Type a page number and press Enter' })}>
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
      {total && `/ ${doc.pages.length}`}
    </label>
  );
}

export function PageNav({ doc, arrows, total = true }: { doc: Doc; arrows: boolean; total?: boolean }) {
  const last = doc.pages.length - 1;
  const spread = useSpread(doc);
  // Two pages: the arrows go a pair at a time.
  const rows = rowsOf(doc.pages.length, spread);
  const next = (dir: 1 | -1) => (spread === 'single' ? Math.min(last, Math.max(0, doc.readIndex + dir)) : stepRow(rows, rowIndex(rows), doc.readIndex, dir));
  const go = (dir: 1 | -1) => (readerApi.step ? readerApi.step(dir) : readerApi.goTo?.(next(dir)));
  return (
    <div role="group" aria-label="Page" className="flex shrink-0 items-center gap-0.5">
      {arrows && (
        <IconButton label="Previous page" shortcut="prevPage" why="This is the first page" disabled={next(-1) === doc.readIndex} onClick={() => go(-1)}>
          <ChevronLeftIcon className="size-icon-md" />
        </IconButton>
      )}
      <PageBox doc={doc} total={total} />
      {arrows && (
        <IconButton label="Next page" shortcut="nextPage" why="This is the last page" disabled={next(1) === doc.readIndex} onClick={() => go(1)}>
          <ChevronRightIcon className="size-icon-md" />
        </IconButton>
      )}
    </div>
  );
}

const SPREADS: { value: Spread; label: string; icon: React.ReactNode }[] = [
  { value: 'single', label: 'One page', icon: <FitPageIcon className="size-icon-md" /> },
  { value: 'two', label: 'Two pages', icon: <ColumnsIcon className="size-icon-md" /> },
  { value: 'book', label: 'Two pages, cover alone', icon: <BookIcon className="size-icon-md" /> },
];
const TONES: { value: PageTone; label: string; icon: React.ReactNode }[] = [
  { value: 'normal', label: 'White pages', icon: <SunIcon className="size-icon-md" /> },
  { value: 'sepia', label: 'Sepia pages', icon: <DropletIcon className="size-icon-md" /> },
  { value: 'dark', label: 'Dark pages', icon: <MoonIcon className="size-icon-md" /> },
];

/**
 * How pages are shown in the reader: one or two side by side (this file only), and their
 * colour (every file; also in Settings → Reading). Only the screen changes, never the file.
 */
/** One or two pages, then the page colour: the Page view menu, or the end of the zoom menu when the bar is short. */
const pageViewItems = (doc: Doc, spread: Spread, tone: PageTone): (MenuItem | 'sep')[] => [
  ...SPREADS.map((v) => ({ label: v.label, icon: v.icon, checked: spread === v.value, onSelect: () => setSpread(doc, v.value) })),
  'sep',
  ...TONES.map((v) => ({ label: v.label, icon: v.icon, checked: tone === v.value, onSelect: () => useReading.getState().setTone(v.value) })),
];

export function PageViewMenu({ doc }: { doc: Doc }) {
  const spread = useSpread(doc);
  const tone = useReading((r) => r.tone);
  const items = () => pageViewItems(doc, spread, tone);
  return (
    <MenuButton items={items} align="end" menuLabel="Page view" aria-label="Page view" tip="Page view" more="One or two pages, and white, sepia or dark pages" className="w-11 gap-0.5 px-0">
      {SPREADS.find((v) => v.value === spread)!.icon}
      <ChevronDownIcon className="size-icon-sm text-ink-muted" />
    </MenuButton>
  );
}

const PERCENTS = [50, 75, 125, 150, 200, 300, 400];
const zoomTo = (z: number) => (readerApi.zoomTo ? readerApi.zoomTo(z) : useStore.getState().setZoom(z));

/** Zoom, with everything about how pages fit in its menu. Draws again by itself: zooming must not redraw the bar. */
export function ZoomControls({ buttons }: { buttons: boolean }) {
  const doc = useStore((s) => (s.place === 'home' ? undefined : s.docs.find((d) => d.id === s.activeId)));
  // A short bar folds the Page view button into this menu (with the zoom buttons already gone).
  const pageView = !!doc && !IS_PHONE;
  const spread = useSpreads((s) => (doc ? spreadOf(s.byKey, doc) : 'single'));
  const tone = useReading((r) => r.tone);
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
    ...(pageView && !buttons ? (['sep', ...pageViewItems(doc!, spread, tone)] as const) : []),
  ];
  return (
    <div role="group" aria-label="Zoom" className="flex shrink-0 items-center gap-0.5">
      {pageView && buttons && <PageViewMenu doc={doc!} />}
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
