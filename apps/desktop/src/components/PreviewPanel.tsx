import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { exportSelected } from '../actions';
import { describePageSize, formatBytes } from '../lib/format';
import { totalRotation, viewport } from '../lib/geometry';
import { getDocMeta, type DocMeta } from '../lib/thumbnails';
import { PREVIEW_MAX, PREVIEW_MIN, useActiveDoc, useStore, type View } from '../store';
import { usePageInfo } from './Annotations';
import {
  BookIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  ExtractIcon,
  RotateLeftIcon,
  RotateRightIcon,
  TrashIcon,
  XIcon,
} from './icons';
import { Thumb } from './PageCard';
import { IconButton, cx } from './ui';


function Card({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-xl border border-line bg-panel', className)}>
      {title && <h3 className="px-3.5 pt-3 pb-2 text-xs font-semibold text-ink">{title}</h3>}
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <div className="flex gap-3 py-[3px] text-xs">
      <dt className="w-20 shrink-0 text-ink-faint">{label}</dt>
      <dd className="min-w-0 flex-1 truncate text-ink" title={typeof children === 'string' ? children : undefined}>
        {children}
      </dd>
    </div>
  );
}

function Action({ label, icon, onClick, tone }: { label: string; icon: ReactNode; onClick: () => void; tone: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col items-center gap-1.5 rounded-lg bg-tile px-1 pt-2.5 pb-2 text-[11px] text-ink-muted transition-[background-color,transform] duration-150 hover:bg-tile-hover hover:text-ink active:scale-[0.96]"
    >
      <span className={cx('transition-transform duration-200 group-hover:scale-110', tone)}>{icon}</span>
      {label}
    </button>
  );
}

/**
 * Right-hand panel in the pages view: a large preview of the selected page, quick
 * actions and information about the page and its file. Toggled from the top bar.
 */
/** `width` follows the panel live while it's being resized. */
export function PreviewPanel({ width }: { width: number }) {
  const doc = useActiveDoc();
  const selected = useStore((s) => s.selected);
  const sources = useStore((s) => s.sources);
  const { select, setRevealId, rotate, remove, duplicate, setView, setPreviewOpen } = useStore.getState();
  const pages = doc?.pages ?? [];
  const IMAGE = width - 40;

  // The previewed page follows the selection (first selected), else stays where it was.
  const [index, setIndex] = useState(0);
  const firstSelected = pages.findIndex((p) => selected.has(p.id));
  useEffect(() => {
    if (firstSelected >= 0) setIndex(firstSelected);
  }, [firstSelected]);
  // ...and the page you just came back from in the reader.
  const glowIdx = useStore((s) => (s.glowId ? pages.findIndex((p) => p.id === s.glowId) : -1));
  useEffect(() => {
    if (glowIdx >= 0) setIndex(glowIdx);
  }, [glowIdx]);
  const i = Math.min(index, Math.max(0, pages.length - 1));
  const page = pages[i];
  const source = page ? sources.get(page.sourceId) : undefined;
  const info = usePageInfo(source, page?.pageIndex ?? 0);

  const fileSource = doc?.sourceId ? sources.get(doc.sourceId) : undefined;
  const [meta, setMeta] = useState<DocMeta>({});
  useEffect(() => {
    setMeta({});
    if (fileSource) getDocMeta(fileSource).then(setMeta);
  }, [fileSource]);

  if (!doc) return null;

  const go = (to: number) => {
    const p = pages[to];
    if (!p) return;
    setIndex(to);
    select(p.id, 'single');
    setRevealId(p.id);
  };
  /** Actions apply to the selection when this page is part of it, else to this page. */
  const targets = () => (page && selected.has(page.id) ? selected : new Set(page ? [page.id] : []));

  const vis = info && page ? viewport(info, totalRotation(info, page.rotation)) : null;
  const paper = vis ? describePageSize(vis.width, vis.height) : null;
  const marks = page?.annotations?.length ?? 0;

  return (
    <aside aria-label="Page preview" className="anim-fade flex h-full w-full flex-col gap-2 overflow-y-auto">
      <Card className="shrink-0">
        <div className="flex items-center justify-between py-2 pr-1.5 pl-3.5">
          <h3 className="text-xs font-semibold text-ink">Preview</h3>
          <IconButton label="Hide preview panel" className="h-7 w-7" onClick={() => setPreviewOpen(false)}>
            <XIcon width={14} height={14} />
          </IconButton>
        </div>
        <div
          className="mx-2 grid place-items-center rounded-lg bg-sunken py-2"
          onDoubleClick={() => setView('read', i)}
          title="Double-click to read"
        >
          {page ? (
            <Thumb
              key={page.id}
              source={source}
              page={page}
              size={IMAGE}
              numbers={doc.numbers && { opts: doc.numbers, index: i, count: pages.length }}
              className="anim-fade"
            />
          ) : (
            <p className="py-16 text-xs text-ink-faint">No pages</p>
          )}
        </div>
        <div className="flex items-center gap-1 px-2 py-2">
          <IconButton label="Previous page" className="h-7 w-7" disabled={i <= 0} onClick={() => go(i - 1)}>
            <ChevronLeftIcon width={15} height={15} />
          </IconButton>
          <span className="min-w-14 text-center text-xs text-ink-muted tabular-nums">
            {pages.length ? i + 1 : 0} / {pages.length}
          </span>
          <IconButton label="Next page" className="h-7 w-7" disabled={i >= pages.length - 1} onClick={() => go(i + 1)}>
            <ChevronRightIcon width={15} height={15} />
          </IconButton>
          <div className="flex-1" />
          <IconButton label="Open in reader (Space)" className="h-7 w-7" disabled={!page} onClick={() => setView('read', i)}>
            <BookIcon width={15} height={15} />
          </IconButton>
        </div>
      </Card>

      {page && (
        <Card title="Page actions" className="shrink-0">
          <div className="grid grid-cols-3 gap-1.5 px-2.5 pb-2.5">
            <Action label="Rotate left" tone="text-sky-500" icon={<RotateLeftIcon width={18} height={18} />} onClick={() => rotate(targets(), -90)} />
            <Action label="Rotate right" tone="text-sky-500" icon={<RotateRightIcon width={18} height={18} />} onClick={() => rotate(targets(), 90)} />
            <Action label="Delete" tone="text-rose-500" icon={<TrashIcon width={18} height={18} />} onClick={() => remove(targets())} />
            <Action
              label="Extract"
              tone="text-emerald-500"
              icon={<ExtractIcon width={18} height={18} />}
              onClick={() => {
                if (!selected.has(page.id)) select(page.id, 'single');
                exportSelected();
              }}
            />
            <Action label="Duplicate" tone="text-violet-500" icon={<CopyIcon width={18} height={18} />} onClick={() => duplicate(targets())} />
            <Action label="Read" tone="text-amber-500" icon={<BookIcon width={18} height={18} />} onClick={() => setView('read', i)} />
          </div>
        </Card>
      )}

      {page && (
        <Card title="Page info" className="shrink-0">
          <dl className="px-3.5 pb-3">
            <Row label="Page">{`${i + 1} of ${pages.length}`}</Row>
            <Row label="Size">{paper ? (paper.name ? `${paper.name} · ${paper.mm}` : paper.mm) : '…'}</Row>
            <Row label="Orientation">{paper?.orientation}</Row>
            <Row label="Rotation">{page.rotation ? `${page.rotation}° (added)` : undefined}</Row>
            <Row label="Marks">{marks ? String(marks) : undefined}</Row>
            <Row label="From">{source ? `${source.name} · page ${page.pageIndex + 1}` : undefined}</Row>
          </dl>
        </Card>
      )}

      <Card title="File info" className="shrink-0">
        <dl className="px-3.5 pb-3">
          <Row label="Name">{doc.name}</Row>
          <Row label="Pages">{String(pages.length)}</Row>
          <Row label="Size">{fileSource ? formatBytes(fileSource.bytes.length) : undefined}</Row>
          <Row label="Location">{doc.path}</Row>
          <Row label="Title">{meta.title}</Row>
          <Row label="Author">{meta.author}</Row>
          <Row label="Created">{meta.created?.toLocaleString()}</Row>
          <Row label="Made with">{meta.producer ?? meta.creator}</Row>
          <Row label="PDF version">{meta.version}</Row>
          <Row label="Numbers">{doc.numbers ? 'Added on save' : undefined}</Row>
        </dl>
      </Card>
    </aside>
  );
}

/** Dragging the edge narrower than this hides the panel. */
const COLLAPSE_AT = 200;
const GAP = 8;

/**
 * The preview panel's place on the right: slides in/out when toggled, resizable from
 * its left edge (drag far right to hide, double-click to reset). Appears instantly when
 * the view switches, so the grid is already at its final size for the zoom transition.
 */
export function PreviewSlot({ show, view }: { show: boolean; view: View | undefined }) {
  const width = useStore((s) => s.previewWidth);
  const { setPreviewWidth, setPreviewOpen } = useStore.getState();
  const [live, setLiveState] = useState<number | null>(null);
  const liveRef = useRef<number | null>(null);
  const setLive = (w: number | null) => {
    liveRef.current = w;
    setLiveState(w);
  };
  const startRef = useRef<{ x: number; w: number } | null>(null);
  // No slide when the view switches: the grid must be at its final width for the zoom transition.
  const [seenView, setSeenView] = useState(view);
  const [instant, setInstant] = useState(false);
  if (seenView !== view) {
    setSeenView(view);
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
    if (w < COLLAPSE_AT) setPreviewOpen(false);
    else setPreviewWidth(w);
  };

  const resizing = live !== null;
  const shown = resizing ? (live < COLLAPSE_AT ? 0 : Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, live))) : show ? width : 0;

  return (
    <div
      className={cx(
        'relative shrink-0 overflow-hidden',
        !resizing && !instant && 'transition-[width] duration-300 ease-[var(--ease-out)]',
      )}
      style={{ width: shown ? shown + GAP : 0 }}
      aria-hidden={!shown}
    >
      <div className="h-full pl-2" style={{ width: Math.max(shown, PREVIEW_MIN) + GAP }}>
        {(show || resizing) && <PreviewPanel width={Math.max(shown, PREVIEW_MIN)} />}
      </div>
      {(shown > 0 || resizing) && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize preview panel"
          title="Drag to resize · drag fully right to hide · double-click to reset"
          className="group absolute top-0 bottom-0 left-0 z-10 cursor-col-resize"
          style={{ width: GAP }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={() => setPreviewWidth(320)}
        >
          <span
            className={cx(
              'absolute inset-y-3 left-1/2 w-0.5 -translate-x-1/2 rounded-full transition-colors duration-150',
              resizing ? 'bg-accent-500' : 'group-hover:bg-accent-500/60',
            )}
          />
        </div>
      )}
    </div>
  );
}
