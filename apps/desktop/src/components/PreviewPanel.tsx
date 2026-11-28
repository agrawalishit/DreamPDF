import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { describePageSize, formatBytes } from '../lib/format';
import { totalRotation, viewport } from '../lib/geometry';
import { getDocMeta, type DocMeta } from '../lib/thumbnails';
import {
  PREVIEW_MAX,
  PREVIEW_MIN,
  useActiveDoc,
  useStore,
  type View,
} from '../store';
import { usePageInfo } from './Annotations';
import {
  BookIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon,
} from './icons';
import { Thumb } from './PageCard';
import { SideSlot } from './SideSlot';
import { IconButton, MiddleTruncate, cx } from './ui';
import { tip } from './parts/tip';

const FILE_INFO_KEY = 'dreampdf.fileInfoOpen';

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-xl border border-line bg-panel shadow-card', className)}>{children}</section>;
}

function Row({ label, children, middle }: { label: string; children: ReactNode; middle?: boolean }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <div className="flex gap-3 py-[3px] text-xs">
      <dt className="w-20 shrink-0 text-ink-faint">{label}</dt>
      <dd className="min-w-0 flex-1 text-ink">
        {middle && typeof children === 'string' ? (
          <MiddleTruncate text={children} tail={22} />
        ) : (
          <span className="block truncate" {...tip(typeof children === 'string' ? children : undefined)}>
            {children}
          </span>
        )}
      </dd>
    </div>
  );
}

/** Square size that fits the element (for the preview image). */
function useFitSize(ref: React.RefObject<HTMLElement | null>, max: number) {
  const [size, setSize] = useState(max);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize(Math.max(120, Math.min(max, el.clientHeight - 16)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, max]);
  return size;
}

/**
 * Right-hand panel in the pages view: a large preview of the selected page with a short
 * caption and collapsible file details (page actions are in the bar above). `width` follows the panel live while it's being resized.
 */
export function PreviewPanel({ width }: { width: number }) {
  const doc = useActiveDoc();
  const selected = useStore((s) => s.selected);
  const sources = useStore((s) => s.sources);
  const { select, setRevealId, setView, setPreviewOpen, setPreviewId } = useStore.getState();
  const pages = doc?.pages ?? [];
  const imageBox = useRef<HTMLDivElement>(null);
  const image = useFitSize(imageBox, width - 40);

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

  // Tell the rest of the app which page this is (it's the fallback target for page actions).
  useEffect(() => {
    setPreviewId(page?.id ?? null);
  }, [page?.id, setPreviewId]);
  useEffect(() => () => setPreviewId(null), [setPreviewId]);

  const fileSource = doc?.sourceId ? sources.get(doc.sourceId) : undefined;
  const [meta, setMeta] = useState<DocMeta>({});
  useEffect(() => {
    setMeta({});
    if (fileSource) getDocMeta(fileSource).then(setMeta);
  }, [fileSource]);

  const [fileOpen, setFileOpenState] = useState(() => {
    try {
      return localStorage.getItem(FILE_INFO_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setFileOpen = (v: boolean) => {
    setFileOpenState(v);
    try {
      localStorage.setItem(FILE_INFO_KEY, v ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };

  if (!doc) return null;

  const go = (to: number) => {
    const p = pages[to];
    if (!p) return;
    setIndex(to);
    select(p.id, 'single');
    setRevealId(p.id);
  };

  const vis = info && page ? viewport(info, totalRotation(info, page.rotation)) : null;
  const paper = vis ? describePageSize(vis.width, vis.height) : null;
  const marks = page?.annotations?.length ?? 0;
  const details = [
    page?.rotation ? `rotated ${page.rotation}°` : '',
    marks ? `${marks} mark${marks === 1 ? '' : 's'}` : '',
    doc.kind === 'merge' && source ? `from ${source.name}, p. ${page!.pageIndex + 1}` : '',
  ].filter(Boolean);

  return (
    <aside aria-label="Page preview" className="anim-fade flex h-full w-full flex-col gap-2 overflow-y-auto">
      <Card className="flex min-h-[300px] flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between py-1.5 pr-1.5 pl-3.5">
          <h3 className="text-xs font-semibold text-ink">Preview</h3>
          <IconButton label="Hide preview panel" className="h-7 w-7" onClick={() => setPreviewOpen(false)}>
            <XIcon width={14} height={14} />
          </IconButton>
        </div>
        <div
          ref={imageBox}
          className="mx-2 grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-sunken"
          onDoubleClick={() => setView('read', i)}
          {...tip('Double-click to read')}
        >
          {page ? (
            <Thumb
              key={page.id}
              source={source}
              page={page}
              size={image}
              numbers={doc.numbers && { opts: doc.numbers, index: i, count: pages.length }}
              watermark={doc.watermark}
              className="anim-fade"
            />
          ) : (
            <p className="py-16 text-xs text-ink-faint">No pages</p>
          )}
        </div>
        <div className="shrink-0 px-3.5 pt-2 text-xs leading-snug">
          <p className="truncate text-ink">
            {page ? `Page ${i + 1} of ${pages.length}` : 'No pages'}
            {paper && (
              <span className="text-ink-muted">
                {' · '}
                {paper.name ? `${paper.name} ${paper.orientation.toLowerCase()}` : paper.orientation} · {paper.mm}
              </span>
            )}
          </p>
          {details.length > 0 && <p className="truncate text-ink-muted first-letter:uppercase">{details.join(' · ')}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1 px-2 pt-1 pb-2">
          <IconButton label="Previous page" className="h-7 w-7" disabled={i <= 0} onClick={() => go(i - 1)}>
            <ChevronLeftIcon width={16} height={16} />
          </IconButton>
          <IconButton label="Next page" className="h-7 w-7" disabled={i >= pages.length - 1} onClick={() => go(i + 1)}>
            <ChevronRightIcon width={16} height={16} />
          </IconButton>
          <div className="flex-1" />
          <IconButton label="Read this page" shortcut="toggleView" className="h-7 w-7" disabled={!page} onClick={() => setView('read', i)}>
            <BookIcon width={16} height={16} />
          </IconButton>
        </div>
      </Card>

      <Card className="shrink-0">
        <button
          type="button"
          aria-expanded={fileOpen}
          onClick={() => setFileOpen(!fileOpen)}
          className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left text-xs hover:bg-hover"
        >
          <span className="font-semibold text-ink">File info</span>
          <span className="min-w-0 flex-1 truncate text-ink-muted">
            {fileSource ? formatBytes(fileSource.bytes.length) : `${pages.length} pages`}
            {meta.version ? ` · PDF ${meta.version}` : ''}
          </span>
          <ChevronDownIcon
            width={14}
            height={14}
            className={cx('shrink-0 text-ink-muted transition-transform duration-mid', fileOpen && 'rotate-180')}
          />
        </button>
        {fileOpen && (
          <dl className="anim-fade px-3.5 pb-3">
            <Row label="Name" middle>
              {doc.name}
            </Row>
            <Row label="Pages">{String(pages.length)}</Row>
            <Row label="Size">{fileSource ? formatBytes(fileSource.bytes.length) : undefined}</Row>
            <Row label="Location" middle>
              {doc.path}
            </Row>
            <Row label="Title">{meta.title}</Row>
            <Row label="Author">{meta.author}</Row>
            <Row label="Created">{meta.created?.toLocaleString()}</Row>
            <Row label="Made with">{meta.producer ?? meta.creator}</Row>
            <Row label="PDF version">{meta.version}</Row>
            <Row label="Numbers">{doc.numbers ? 'Added on save' : undefined}</Row>
            <Row label="Watermark">{doc.watermark ? 'Added on save' : undefined}</Row>
            <Row label="Security">{doc.protection ? 'Password-protected (kept on save)' : undefined}</Row>
          </dl>
        )}
      </Card>
    </aside>
  );
}

/** The preview panel's place on the right (pages view). */
/** `show`: the view wants the panel; whether it is open is read here, so a toggle stays local. */
export function PreviewSlot({ show: wanted, view }: { show: boolean; view: View | undefined }) {
  const show = useStore((s) => s.previewOpen) && wanted;
  const width = useStore((s) => s.previewWidth);
  const { setPreviewWidth, setPreviewOpen } = useStore.getState();
  return (
    <SideSlot
      show={show}
      width={width}
      min={PREVIEW_MIN}
      max={PREVIEW_MAX}
      collapseAt={200}
      defaultWidth={320}
      label="preview panel"
      instantKey={view}
      onWidth={setPreviewWidth}
      onHide={() => setPreviewOpen(false)}
    >
      {(w) => <PreviewPanel width={w} />}
    </SideSlot>
  );
}
