import { undoHint } from './ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_ENHANCE, canvasOf, ctx2d, enhanceCanvas, release, renderPage, toUrl, type ColorMode, type EnhanceOptions } from '../lib/imaging';
import { applyEnhance, toolPages } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { Compare } from './Compare';
import { ChevronLeftIcon, ChevronRightIcon, SparklesIcon, ZoomIcon } from './icons';
import { Button, Dialog, IconButton, Segmented, labelClass } from './ui';

type Scope = 'page' | 'selected' | 'all';

const DPI_OPTIONS = [
  { value: '200', label: '200 DPI' },
  { value: '300', label: '300 DPI' },
  { value: '400', label: '400 DPI' },
] as const;

/** On-screen preview resolution (DPI) before zoom. */
const PREVIEW_DPI = 110;
/** Cap for the preview render, so zoom and page changes stay quick. */
const PREVIEW_PIXELS = 6_000_000;

function Slider({ label, hint, value, onChange }: { label: string; hint: string; value: number; onChange(v: number): void }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between">
        <span className="text-[13px] font-medium text-ink">{label}</span>
        <span className="text-xs text-ink-faint tabular-nums">{Math.round(value * 100)}</span>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        className="mt-1 w-full accent-accent-600"
      />
      <span className="block text-xs leading-snug text-ink-faint">{hint}</span>
    </label>
  );
}

/**
 * Make blurry, grey or unevenly lit scans print well: re-render at print resolution, even out
 * the paper colour, darken and sharpen the text. Live before/after preview of one page.
 */
export function EnhanceDialog() {
  const doc = useActiveDoc();
  const sources = useStore((s) => s.sources);
  const selected = useStore((s) => s.selected);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const pages = useMemo(() => doc?.pages ?? [], [doc]);
  const [start] = useState(() => toolPages(doc));
  const [index, setIndex] = useState(() => Math.max(0, pages.indexOf(start[0]!)));
  const [scope, setScope] = useState<Scope>(start.length > 1 ? 'selected' : 'page');
  const [opts, setOpts] = useState<EnhanceOptions>(DEFAULT_ENHANCE);
  const [dpi, setDpi] = useState('300');
  const [zoom, setZoom] = useState(1);
  const set = (patch: Partial<EnhanceOptions>) => setOpts((o) => ({ ...o, ...patch }));

  const page = pages[Math.min(index, pages.length - 1)];
  const source = page ? sources.get(page.sourceId) : undefined;

  // Original render (kept as a canvas, so each settings change only redoes the processing).
  const base = useRef<HTMLCanvasElement | null>(null);
  const previewDpi = useRef(PREVIEW_DPI);
  const [before, setBefore] = useState<{ url: string; ratio: number } | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [baseVersion, setBaseVersion] = useState(0);

  useEffect(() => {
    if (!page || !source) return;
    let alive = true;
    setAfter(null);
    renderPage(source, page.pageIndex, (PREVIEW_DPI * zoom * Math.min(window.devicePixelRatio || 1, 1.5)) / 72, page.rotation, PREVIEW_PIXELS).then(
      async ({ canvas, scale }) => {
        if (!alive) return release(canvas);
        previewDpi.current = scale * 72;
        const url = await toUrl(canvas, 'image/jpeg', 0.95);
        if (base.current) release(base.current);
        base.current = canvas;
        setBefore((old) => {
          if (old) setTimeout(() => URL.revokeObjectURL(old.url), 500);
          return { url, ratio: canvas.width / canvas.height };
        });
        setBaseVersion((v) => v + 1);
      },
    );
    return () => {
      alive = false;
    };
  }, [page, source, zoom]);

  // Processed preview, debounced while sliders move.
  useEffect(() => {
    const src = base.current;
    if (!src) return;
    let alive = true;
    setWorking(true);
    const timer = setTimeout(async () => {
      const c = canvasOf(src.width, src.height);
      ctx2d(c).drawImage(src, 0, 0);
      // The sharpening radius is a physical size, so give it the preview's own resolution.
      enhanceCanvas(c, opts, previewDpi.current);
      const url = await toUrl(c, 'image/jpeg', 0.95);
      release(c);
      if (!alive) return URL.revokeObjectURL(url);
      setAfter((old) => {
        if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
        return url;
      });
      setWorking(false);
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [opts, baseVersion, zoom]);

  useEffect(
    () => () => {
      if (base.current) release(base.current);
    },
    [],
  );

  if (!doc || !page) return null;
  const selCount = pages.filter((p) => selected.has(p.id)).length;
  const targets = scope === 'page' ? [page] : scope === 'all' ? pages : pages.filter((p) => selected.has(p.id));

  return (
    <Dialog
      title="Enhance for print"
      width="max-w-[min(94vw,1500px)]"
      onClose={close}
      footer={
        <>
          <p className="mr-auto max-w-sm self-center text-xs leading-snug text-ink-faint">
            Enhanced pages become images at {dpi} DPI (bigger file; text can’t be selected). {undoHint()}
          </p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={targets.length === 0}
            onClick={async () => {
              close();
              await applyEnhance(targets, opts, Number(dpi));
            }}
          >
            <SparklesIcon width={15} height={15} /> Enhance {targets.length > 1 ? `${targets.length} pages` : 'page'}
          </Button>
        </>
      }
    >
      <div className="grid h-[calc(94vh-140px)] min-h-[440px] grid-cols-[minmax(240px,290px)_minmax(0,1fr)] gap-4 max-md:flex max-md:h-auto max-md:min-h-0 max-md:flex-col-reverse">
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          <div>
            <span className={labelClass}>Colour</span>
            <Segmented<ColorMode>
              value={opts.mode}
              onChange={(mode) => set({ mode })}
              options={[
                { value: 'color', label: 'Colour' },
                { value: 'gray', label: 'Grey' },
                { value: 'bw', label: 'B & W' },
              ]}
            />
            <p className="mt-1 text-xs text-ink-faint">
              {opts.mode === 'bw' ? 'Pure black text on white: crispest for text-only printouts.' : opts.mode === 'gray' ? 'Saves colour ink.' : 'Keeps coloured pens and pictures.'}
            </p>
          </div>
          <Slider label="Clean background" hint="Evens out shadows and yellowed paper, turns it white." value={opts.background} onChange={(background) => set({ background })} />
          <Slider label="Darken text" hint="Makes faint, grey writing bolder." value={opts.darken} onChange={(darken) => set({ darken })} />
          <Slider label="Sharpen" hint="Crisper letters and lines." value={opts.sharpen} onChange={(sharpen) => set({ sharpen })} />
          <div>
            <span className={labelClass}>Print resolution</span>
            <Segmented value={dpi} onChange={setDpi} options={DPI_OPTIONS.map((d) => ({ value: d.value, label: d.label }))} />
            <p className="mt-1 text-xs text-ink-faint">300 DPI is standard print quality. Low-resolution pages are upscaled smoothly.</p>
          </div>
          <Button className="self-start text-xs text-ink-muted" onClick={() => setOpts(DEFAULT_ENHANCE)}>
            Reset to defaults
          </Button>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-2 max-md:h-[52vh] max-md:shrink-0">
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <IconButton label="Previous page" disabled={index <= 0} onClick={() => setIndex(index - 1)}>
              <ChevronLeftIcon width={15} height={15} />
            </IconButton>
            <span className="min-w-20 text-center text-xs text-ink-muted tabular-nums">
              Page {index + 1} of {pages.length}
            </span>
            <IconButton label="Next page" disabled={index >= pages.length - 1} onClick={() => setIndex(index + 1)}>
              <ChevronRightIcon width={15} height={15} />
            </IconButton>
            <span className="flex-1" />
            <Button pressed={zoom > 1} onClick={() => setZoom(zoom > 1 ? 1 : 2.5)} title="Zoom in to check the detail">
              <ZoomIcon width={15} height={15} /> {zoom > 1 ? 'Fit' : 'Zoom'}
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <Compare before={before?.url ?? null} after={after} ratio={before?.ratio ?? 0.707} zoom={zoom} busy={working} labels={['Original', 'Enhanced']} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-ink-muted">
            <span>Apply to</span>
            <Segmented<Scope>
              value={scope}
              onChange={setScope}
              options={[
                { value: 'page', label: 'This page' },
                ...(selCount > 1 ? [{ value: 'selected' as const, label: `Selected (${selCount})` }] : []),
                { value: 'all', label: `All ${pages.length} pages` },
              ]}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
