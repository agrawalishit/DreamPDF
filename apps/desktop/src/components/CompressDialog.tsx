import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { compressPdf, type CompressResult } from '@dreampdf/engine';
import { build } from '../actions';
import { formatBytes } from '../lib/format';
import { makeRecoder, renderDocPageUrl } from '../lib/imaging';
import { openPdf } from '../lib/thumbnails';
import { saveCompressed } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { Compare } from './Compare';
import { ChevronLeftIcon, ChevronRightIcon, CompressIcon, ZoomIcon } from './icons';
import { Button, Dialog, IconButton, cx } from './ui';

type Preset = 'light' | 'balanced' | 'strong';
type Level = Preset | 'custom';

/** Custom level: 0 = smallest file, 100 = best quality. */
const customSettings = (q: number) => ({ dpi: Math.round(72 + q * 2.28), quality: Math.round((0.35 + q * 0.0057) * 100) / 100 });

const PRESETS: Record<Preset, { label: string; hint: string; dpi: number; quality: number; bars: number }> = {
  light: { label: 'Light', hint: 'Best quality, smaller saving. Good for printing.', dpi: 220, quality: 0.82, bars: 1 },
  balanced: { label: 'Balanced', hint: 'Sharp on screen, much smaller. Good for email and sharing.', dpi: 150, quality: 0.7, bars: 2 },
  strong: { label: 'Strong', hint: 'Smallest file. Fine for reading on a screen.', dpi: 100, quality: 0.5, bars: 3 },
};

/** Preview render width (px) before zoom. */
const PREVIEW_W = 1000;

function Bars({ n }: { n: number }) {
  return (
    <span className="flex items-end gap-0.5" aria-hidden>
      {[1, 2, 3].map((i) => (
        <span key={i} className={cx('w-1 rounded-sm', i <= n ? 'bg-current' : 'bg-current opacity-20')} style={{ height: 4 + i * 4 }} />
      ))}
    </span>
  );
}

/** Shrink the active document: pick a level, see the new size and a before/after page, save a copy. */
export function CompressDialog() {
  const doc = useActiveDoc();
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const [preset, setPreset] = useState<Level>('balanced');
  const [custom, setCustom] = useState(45);
  const [gray, setGray] = useState(false);
  const [original, setOriginal] = useState<Uint8Array | null>(null);
  const [result, setResult] = useState<CompressResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const runId = useRef(0);

  // The document as it would be saved (once).
  useEffect(() => {
    if (!doc) return;
    build(doc.pages, doc).then(setOriginal, (e) => setError(String(e instanceof Error ? e.message : e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compress whenever the settings change; a newer run makes older ones moot.
  useEffect(() => {
    if (!original) return;
    const id = ++runId.current;
    const p = preset === 'custom' ? customSettings(custom) : PRESETS[preset];
    setError(null);
    setProgress({ done: 0, total: 0 });
    // Wait for the slider to settle before re-compressing.
    const timer = setTimeout(() => (setResult(null), compressPdf(original, {
      dpi: p.dpi,
      recode: makeRecoder({ quality: p.quality, gray }),
      onProgress: (done, total) => id === runId.current && setProgress({ done, total }),
    }).then(
      (r) => {
        if (id !== runId.current) return;
        setResult(r);
        setProgress(null);
      },
      (e) => {
        if (id !== runId.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setProgress(null);
      },
    )), preset === 'custom' ? 350 : 0);
    return () => clearTimeout(timer);
  }, [original, preset, gray, custom]);

  // Preview documents.
  const [origPdf, setOrigPdf] = useState<PDFDocumentProxy | null>(null);
  const [compPdf, setCompPdf] = useState<PDFDocumentProxy | null>(null);
  useEffect(() => {
    if (!original) return;
    let pdf: PDFDocumentProxy | null = null;
    openPdf(original).then((d) => setOrigPdf((pdf = d)));
    return () => void pdf?.loadingTask.destroy();
  }, [original]);
  useEffect(() => {
    setCompPdf(null);
    if (!result) return;
    let pdf: PDFDocumentProxy | null = null;
    let alive = true;
    openPdf(result.bytes).then((d) => {
      pdf = d;
      if (alive) setCompPdf(d);
      else void d.loadingTask.destroy();
    });
    return () => {
      alive = false;
      void pdf?.loadingTask.destroy();
    };
  }, [result]);

  const [before, setBefore] = useState<{ url: string; ratio: number } | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const width = Math.min(2400, Math.round(PREVIEW_W * zoom * Math.min(window.devicePixelRatio || 1, 1.5)));
  useEffect(() => {
    if (!origPdf) return;
    let alive = true;
    let url: string | null = null;
    renderDocPageUrl(origPdf, page, width).then((r) => {
      url = r.url;
      if (alive) setBefore(r);
      else URL.revokeObjectURL(r.url);
    });
    return () => {
      alive = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
  }, [origPdf, page, width]);
  useEffect(() => {
    setAfter(null);
    if (!compPdf) return;
    let alive = true;
    let url: string | null = null;
    renderDocPageUrl(compPdf, page, width).then((r) => {
      url = r.url;
      if (alive) setAfter(r.url);
      else URL.revokeObjectURL(r.url);
    });
    return () => {
      alive = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
  }, [compPdf, page, width]);

  if (!doc) return null;
  const pages = doc.pages.length;
  const before0 = original?.length ?? 0;
  const after0 = result?.bytes.length ?? 0;
  const saving = before0 && result ? 1 - after0 / before0 : 0;
  const worthIt = !!result && saving > 0.02;
  const pct = Math.round(saving * 100);

  return (
    <Dialog
      title="Compress PDF"
      width="max-w-[min(94vw,1500px)]"
      onClose={close}
      footer={
        <>
          <p className="mr-auto self-center text-xs text-ink-faint">Your open file isn't changed. You save a smaller copy.</p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!worthIt}
            onClick={async () => {
              if (result && (await saveCompressed(doc, result.bytes, before0))) close();
            }}
          >
            <CompressIcon width={15} height={15} /> Save compressed copy…
          </Button>
        </>
      }
    >
      <div className="grid h-[calc(94vh-140px)] min-h-[420px] grid-cols-[minmax(240px,300px)_minmax(0,1fr)] gap-4 max-md:flex max-md:h-auto max-md:min-h-0 max-md:flex-col-reverse">
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
          <div role="radiogroup" aria-label="Compression level" className="space-y-1.5">
            {(Object.keys(PRESETS) as Preset[]).map((k) => {
              const p = PRESETS[k];
              const on = preset === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPreset(k)}
                  className={cx(
                    'flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-150',
                    on ? 'border-accent-500 bg-accent-500/10 ring-1 ring-accent-500' : 'border-line hover:bg-hover',
                  )}
                >
                  <span className={cx('mt-1', on ? 'text-accent-600 dark:text-accent-300' : 'text-ink-faint')}>
                    <Bars n={p.bars} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-ink">{p.label}</span>
                    <span className="block text-xs leading-snug text-ink-muted">{p.hint}</span>
                    <span className="mt-0.5 block text-xs text-ink-faint">Pictures up to {p.dpi} DPI</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div
            className={cx(
              'rounded-lg border px-3 py-2.5 transition-[background-color,border-color,box-shadow] duration-150',
              preset === 'custom' ? 'border-accent-500 bg-accent-500/10 ring-1 ring-accent-500' : 'border-line',
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">Custom</span>
              <span className="text-xs text-ink-muted tabular-nums">
                {preset === 'custom'
                  ? result
                    ? `≈ ${formatBytes(result.bytes.length < (original?.length ?? 0) ? result.bytes.length : (original?.length ?? 0))}`
                    : 'Estimating…'
                  : 'Drag to choose'}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={custom}
              aria-label="Custom compression: smaller file to better quality"
              onChange={(e) => {
                setCustom(Number(e.target.value));
                setPreset('custom');
              }}
              onPointerDown={() => setPreset('custom')}
              className="mt-2 w-full accent-accent-600"
            />
            <div className="flex justify-between text-xs text-ink-faint">
              <span>Smaller file</span>
              <span>Better quality</span>
            </div>
            <p className="mt-1 text-xs text-ink-faint tabular-nums">
              Pictures up to {customSettings(custom).dpi} DPI · JPEG quality {Math.round(customSettings(custom).quality * 100)}%
            </p>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-[13px] text-ink hover:bg-hover">
            <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={gray} onChange={(e) => setGray(e.target.checked)} />
            <span>
              Make pictures greyscale
              <span className="block text-xs text-ink-faint">Even smaller; text colour is kept</span>
            </span>
          </label>

          <section className="rounded-lg border border-line bg-panel p-3" aria-live="polite">
            {error ? (
              <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>
            ) : !result ? (
              <>
                <p className="text-[13px] font-medium text-ink">Compressing…</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-tile">
                  <div
                    className="h-full rounded-full bg-accent-500 transition-[width] duration-200"
                    style={{ width: progress?.total ? `${(progress.done / progress.total) * 100}%` : '8%' }}
                  />
                </div>
                <p className="mt-1.5 text-xs text-ink-faint">
                  {!original ? 'Preparing the document…' : progress?.total ? `Picture ${progress.done} of ${progress.total}` : 'Looking for pictures…'}
                </p>
              </>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={cx('text-2xl font-semibold tabular-nums', worthIt ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-muted')}>
                    {worthIt ? `−${pct}%` : '0%'}
                  </span>
                  <span className="text-xs text-ink-muted tabular-nums">
                    {formatBytes(before0)} → <strong className="font-semibold text-ink">{formatBytes(worthIt ? after0 : before0)}</strong>
                  </span>
                </div>
                <div className="mt-2 space-y-1">
                  <div className="h-2 rounded-full bg-ink-faint/30" title={`Now: ${formatBytes(before0)}`} />
                  <div
                    className="h-2 rounded-full bg-emerald-500 transition-[width] duration-500 ease-[var(--ease-out)]"
                    style={{ width: `${Math.max(2, (worthIt ? after0 / before0 : 1) * 100)}%` }}
                    title={`Compressed: ${formatBytes(after0)}`}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-ink-faint">
                  {result.images === 0
                    ? 'This PDF has no pictures to compress (it is mostly text), so it is already about as small as it gets.'
                    : worthIt
                      ? `${result.recoded} of ${result.images} picture${result.images === 1 ? '' : 's'} made smaller. Text and drawings are untouched.`
                      : 'The pictures are already well compressed. Try a stronger level.'}
                </p>
              </>
            )}
          </section>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-2 max-md:h-[52vh] max-md:shrink-0">
          <div className="flex shrink-0 items-center gap-1">
            <IconButton label="Previous page" disabled={page <= 0} onClick={() => setPage(page - 1)}>
              <ChevronLeftIcon width={15} height={15} />
            </IconButton>
            <span className="min-w-24 text-center text-xs text-ink-muted tabular-nums">
              Page {page + 1} of {pages}
            </span>
            <IconButton label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
              <ChevronRightIcon width={15} height={15} />
            </IconButton>
            <span className="flex-1" />
            <span className="mr-1 text-xs text-ink-faint">Drag the divider to compare</span>
            <Button pressed={zoom > 1} onClick={() => setZoom(zoom > 1 ? 1 : 2.5)} title="Zoom in to check the detail">
              <ZoomIcon width={15} height={15} /> {zoom > 1 ? 'Fit' : 'Zoom'}
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <Compare
              before={before?.url ?? null}
              after={after}
              ratio={before?.ratio ?? 0.707}
              zoom={zoom}
              busy={!!original && (!result || (!after && worthIt))}
              labels={['Original', 'Compressed']}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
