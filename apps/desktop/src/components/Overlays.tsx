import { exportSelected, imagesToPdf, pickAndOpen } from '../actions';
import { THUMB_MAX, THUMB_MIN, ZOOM_MAX, ZOOM_MIN, nextZoomStep, useActiveDoc, useStore } from '../store';
import { describePageSize, formatBytes } from '../lib/format';
import { totalRotation, viewport } from '../lib/geometry';
import { usePageInfo } from './Annotations';
import { readerApi } from './ReadView';
import {
  ExtractIcon,
  FitPageIcon,
  FitWidthIcon,
  FolderIcon,
  ImageIcon,
  MergeIcon,
  KeyboardIcon,
  MinusIcon,
  PlusIcon,
  RotateLeftIcon,
  RotateRightIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from './icons';
import { Button, Dialog, IconButton, Kbd, cx } from './ui';

/** Floating bar shown while pages are selected. */
export function SelectionBar() {
  const selected = useStore((s) => s.selected);
  const { rotate, remove, clearSelection } = useStore.getState();
  if (selected.size === 0) return null;
  const n = selected.size;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
      <div
        role="toolbar"
        aria-label="Selected pages"
        className="anim-rise pointer-events-auto flex items-center gap-0.5 rounded-xl border border-line bg-elevated p-1 pl-3.5 shadow-xl shadow-black/20"
      >
        <span className="mr-2 text-[13px] font-semibold whitespace-nowrap text-ink tabular-nums">{n} selected</span>
        <Button onClick={() => rotate(selected, -90)} title="Rotate left (Shift+R)">
          <RotateLeftIcon width={16} height={16} />
          <span className="max-sm:hidden">Left</span>
        </Button>
        <Button onClick={() => rotate(selected, 90)} title="Rotate right (R)">
          <RotateRightIcon width={16} height={16} />
          <span className="max-sm:hidden">Right</span>
        </Button>
        <Button onClick={() => exportSelected()} title="Save the selected pages as a new PDF (Ctrl+E)">
          <ExtractIcon width={16} height={16} />
          <span className="max-sm:hidden">Extract</span>
        </Button>
        <Button variant="danger" onClick={() => remove(selected)} title="Delete (Del)">
          <TrashIcon width={16} height={16} />
          <span className="max-sm:hidden">Delete</span>
        </Button>
        <div className="mx-1 h-5 w-px bg-line-strong" />
        <IconButton label="Clear selection (Esc)" onClick={clearSelection}>
          <XIcon width={16} height={16} />
        </IconButton>
      </div>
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

/** Bottom bar of the document area: counts / page on the left, zoom on the right. */
export function StatusBar() {
  const doc = useActiveDoc();
  const selected = useStore((s) => s.selected.size);
  const thumbSize = useStore((s) => s.thumbSize);
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.fit);
  const { stepThumbSize, setThumbSize } = useStore.getState();
  const selectedIds = useStore((s) => s.selected);
  const sources = useStore((s) => s.sources);
  const n = doc?.pages.length ?? 0;
  const reading = doc?.view === 'read';
  // The page the size readout describes: the reader's page, else the first selected, else page 1.
  const focusIdx = !doc ? 0 : reading ? doc.readIndex : Math.max(0, doc.pages.findIndex((p) => selectedIds.has(p.id)));
  const focus = doc?.pages[Math.min(focusIdx, n - 1)];
  const info = usePageInfo(focus ? sources.get(focus.sourceId) : undefined, focus?.pageIndex ?? 0);
  if (!doc) return null;
  const zoomTo = (z: number) => (readerApi.zoomTo ? readerApi.zoomTo(z) : useStore.getState().setZoom(z));
  const fileSize = doc.sourceId ? sources.get(doc.sourceId)?.bytes.length : undefined;
  const vis = info && focus ? viewport(info, totalRotation(info, focus.rotation)) : null;
  const paper = vis ? describePageSize(vis.width, vis.height) : null;

  const Item = ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <span className={cx('flex shrink-0 items-center gap-3 whitespace-nowrap', className)}>
      <span aria-hidden className="h-3 w-px bg-line-strong" />
      {children}
    </span>
  );

  return (
    <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line bg-panel pr-2 pl-4 text-xs text-ink-muted tabular-nums">
      <span className="flex min-w-0 items-center gap-3 overflow-hidden">
        <span className="shrink-0 whitespace-nowrap text-ink">
          {reading ? `Page ${Math.min(doc.readIndex + 1, n)} of ${n}` : `${n} page${n === 1 ? '' : 's'}`}
        </span>
        {!reading && selected > 0 && (
          <Item className="text-accent-600 dark:text-accent-300">{selected} selected</Item>
        )}
        {paper && (
          <Item className="max-md:hidden" >
            <span title={`Size of ${reading ? 'this' : selected ? 'the selected' : 'the first'} page`}>
              {paper.name ? `${paper.name} ${paper.orientation.toLowerCase()}` : paper.orientation} · {paper.mm}
            </span>
          </Item>
        )}
        {fileSize !== undefined && <Item className="max-lg:hidden">{formatBytes(fileSize)}</Item>}
        {doc.numbers && <Item className="max-lg:hidden text-violet-600 dark:text-violet-400"># Page numbers on</Item>}
        {doc.dirty && <Item className="max-sm:hidden text-amber-600 dark:text-amber-400">Unsaved changes</Item>}
        {doc.path && <Item className="min-w-0 shrink max-xl:hidden"><span className="truncate text-ink-faint" title={doc.path}>{doc.path}</span></Item>}
      </span>
      <div className="flex-1" />
      {reading ? (
        <div className="flex items-center gap-1" aria-label="Zoom">
          <IconButton label="Zoom out (Ctrl+-)" className="h-6 w-6" disabled={zoom <= ZOOM_MIN} onClick={() => zoomTo(nextZoomStep(zoom, -1))}>
            <MinusIcon width={13} height={13} />
          </IconButton>
          <button
            type="button"
            title="Actual size (Ctrl+1)"
            onClick={() => zoomTo(1)}
            className="h-6 w-12 rounded text-center font-medium text-ink tabular-nums hover:bg-hover"
          >
            {Math.round(zoom * 100)}%
          </button>
          <IconButton label="Zoom in (Ctrl+=)" className="h-6 w-6" disabled={zoom >= ZOOM_MAX} onClick={() => zoomTo(nextZoomStep(zoom, 1))}>
            <PlusIcon width={13} height={13} />
          </IconButton>
          <IconButton label="Fit page (Ctrl+0)" className="h-6 w-6" pressed={fit === 'page'} onClick={() => readerApi.fit?.('page')}>
            <FitPageIcon width={14} height={14} />
          </IconButton>
          <IconButton label="Fit width (Ctrl+2)" className="h-6 w-6" pressed={fit === 'width'} onClick={() => readerApi.fit?.('width')}>
            <FitWidthIcon width={14} height={14} />
          </IconButton>
        </div>
      ) : (
        <div className="flex items-center gap-1" aria-label="Thumbnail size">
          <IconButton label="Fit pages to the width" className="h-6 w-6" onClick={fitThumbnails}>
            <FitWidthIcon width={14} height={14} />
          </IconButton>
          <IconButton label="Smaller thumbnails (Ctrl+-)" className="h-6 w-6" disabled={thumbSize <= THUMB_MIN} onClick={() => stepThumbSize(-1)}>
            <MinusIcon width={13} height={13} />
          </IconButton>
          <input
            type="range"
            min={THUMB_MIN}
            max={THUMB_MAX}
            step={8}
            value={thumbSize}
            onChange={(e) => setThumbSize(Number(e.target.value))}
            className="w-24 accent-accent-600"
            aria-label="Thumbnail size"
          />
          <IconButton label="Larger thumbnails (Ctrl+=)" className="h-6 w-6" disabled={thumbSize >= THUMB_MAX} onClick={() => stepThumbSize(1)}>
            <PlusIcon width={13} height={13} />
          </IconButton>
        </div>
      )}
    </footer>
  );
}

export function EmptyState({ dragging }: { dragging: boolean }) {
  const setDialog = useStore((s) => s.setDialog);
  const quick = [
    { label: 'Merge PDFs', icon: <MergeIcon width={16} height={16} />, run: () => setDialog('merge') },
    { label: 'Images to PDF', icon: <ImageIcon width={16} height={16} />, run: () => imagesToPdf() },
  ];
  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto p-6">
      <div
        className={cx(
          'anim-pop flex w-full max-w-lg flex-col items-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition-colors duration-300',
          dragging ? 'border-accent-500 bg-accent-500/8' : 'border-line-strong',
        )}
      >
        <span className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-accent-500/12 text-accent-600 dark:bg-accent-400/15 dark:text-accent-300">
          <UploadIcon width={26} height={26} />
        </span>
        <h1 className="text-lg font-semibold text-ink">{dragging ? 'Drop to open' : 'Open PDFs or images'}</h1>
        <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-ink-muted">
          Each file opens in its own tab. Read, mark up, reorder, split and merge. Your files never leave this computer.
        </p>
        <Button variant="primary" className="mt-6 h-9 px-4" onClick={() => pickAndOpen()}>
          <FolderIcon width={16} height={16} /> Choose files
        </Button>
        <p className="mt-3 text-xs text-ink-faint">PDF, PNG, JPG, WebP, GIF, BMP · drop them here or press Ctrl+O</p>
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {quick.map((q) => (
          <Button key={q.label} variant="outline" onClick={q.run}>
            {q.icon} {q.label}
          </Button>
        ))}
        <Button onClick={() => setDialog('shortcuts')}>
          <KeyboardIcon width={16} height={16} /> Shortcuts <Kbd>Shift</Kbd><span className="-mx-0.5 text-ink-faint">+</span><Kbd>/</Kbd>
        </Button>
      </div>
    </div>
  );
}

/**
 * Each row: label, then one or more alternatives. An alternative is the keys pressed
 * together. Written exactly as on a US/UK keyboard (e.g. "?" is Shift + /).
 */
type Keys = string[];
const SHORTCUTS: [string, [string, ...Keys[]][]][] = [
  [
    'Files',
    [
      ['Open files', ['Ctrl', 'O']],
      ['Save', ['Ctrl', 'S']],
      ['Save a copy', ['Ctrl', 'Shift', 'S']],
      ['Export selected pages', ['Ctrl', 'E']],
      ['Print', ['Ctrl', 'P']],
      ['Undo', ['Ctrl', 'Z']],
      ['Redo', ['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']],
      ['Full screen', ['F11']],
      ['Keyboard shortcuts', ['Shift', '/']],
    ],
  ],
  [
    'Pages view',
    [
      ['Open in reader / back', ['Space']],
      ['Select all', ['Ctrl', 'A']],
      ['Add / remove a page', ['Ctrl', 'Click']],
      ['Select a range', ['Shift', 'Click']],
      ['Clear selection', ['Esc']],
      ['Rotate right', ['R']],
      ['Rotate left', ['Shift', 'R']],
      ['Duplicate', ['Ctrl', 'D']],
      ['Delete', ['Del'], ['Backspace']],
      ['Zoom thumbnails', ['Ctrl', 'Wheel']],
      ['Larger thumbnails', ['Ctrl', '=']],
      ['Smaller thumbnails', ['Ctrl', '-']],
    ],
  ],
  [
    'Reader',
    [
      ['Next / previous page', ['→'], ['←']],
      ['Scroll down / up', ['↓'], ['↑']],
      ['Screen down / up', ['PgDn'], ['PgUp']],
      ['First / last page', ['Home'], ['End']],
      ['Zoom', ['Ctrl', 'Wheel']],
      ['Zoom in', ['Ctrl', '=']],
      ['Zoom out', ['Ctrl', '-']],
      ['Fit page', ['Ctrl', '0']],
      ['Actual size', ['Ctrl', '1']],
      ['Fit width', ['Ctrl', '2']],
    ],
  ],
  [
    'Reader tools',
    [
      ['Hand', ['H']],
      ['Pen', ['P']],
      ['Highlighter', ['M']],
      ['Line', ['L']],
      ['Straight 45° line', ['Shift', 'Drag']],
      ['Eraser', ['E']],
      ['Back to hand', ['Esc']],
    ],
  ],
];

export function ShortcutsDialog() {
  const setDialog = useStore((s) => s.setDialog);
  return (
    <Dialog title="Keyboard shortcuts" width="max-w-2xl" onClose={() => setDialog(null)}>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {SHORTCUTS.map(([group, rows]) => (
          <section key={group}>
            <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">{group}</h3>
            <ul>
              {rows.map(([label, ...alternatives]) => (
                <li key={label} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-[13px] text-ink last:border-0">
                  {label}
                  <span className="flex shrink-0 items-center gap-1">
                    {alternatives.map((keys, a) => (
                      <span key={a} className="flex items-center gap-1">
                        {a > 0 && <span className="px-0.5 text-ink-faint">or</span>}
                        {keys.map((k, i) => (
                          <span key={k} className="flex items-center gap-1">
                            {i > 0 && <span className="text-ink-faint">+</span>}
                            <Kbd>{k}</Kbd>
                          </span>
                        ))}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="mt-4 text-xs text-ink-faint">Drag pages to reorder. Drop files onto a page to insert them next to it.</p>
    </Dialog>
  );
}

export function DropOverlay() {
  return (
    <div className="anim-fade pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-accent-500 bg-accent-500/8">
      <span className="rounded-lg bg-accent-600 px-4 py-2 text-[13px] font-medium text-white shadow-lg">
        Drop to open as new tabs · or drop on a page to insert it there
      </span>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed right-4 bottom-12 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className="anim-rise pointer-events-auto flex items-start gap-2.5 rounded-lg border border-line bg-elevated px-3 py-2.5 text-[13px] text-ink shadow-xl shadow-black/15"
        >
          <span
            className={cx(
              'mt-1.5 h-2 w-2 shrink-0 rounded-full',
              t.kind === 'error' ? 'bg-red-500' : t.kind === 'success' ? 'bg-emerald-500' : 'bg-accent-500',
            )}
          />
          <span className="flex-1 break-words">{t.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="mt-0.5 text-ink-faint hover:text-ink">
            <XIcon width={14} height={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function BusyOverlay() {
  const busy = useStore((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="anim-fade fixed inset-0 z-50 grid place-items-center bg-black/25">
      <div className="anim-pop flex items-center gap-3 rounded-xl border border-line bg-elevated px-5 py-3.5 shadow-2xl">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-accent-500 border-t-transparent" />
        <span className="text-[13px] font-medium text-ink">{busy}</span>
      </div>
    </div>
  );
}
