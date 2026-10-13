import { useState } from 'react';
import {
  DEFAULT_PAGE_NUMBERS,
  pageNumberPosition,
  pageNumberText,
  type NumberFont,
  type NumberPosition,
  type NumberStyle,
  type PageNumberOptions,
} from '@dreampdf/engine';
import { useActiveDoc, useStore } from '../store';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { Thumb } from './PageCard';
import { Button, Dialog, IconButton, Segmented, cx, inputClass, labelClass } from './ui';

interface Preset {
  name: string;
  opts: Partial<PageNumberOptions>;
}

const PRESETS: Preset[] = [
  { name: 'Simple', opts: {} },
  { name: 'Page n', opts: { format: 'Page {n}', position: 'bottom-right' } },
  { name: 'Page n of N', opts: { format: 'Page {n} of {total}' } },
  { name: 'n / N', opts: { format: '{n} / {total}', position: 'bottom-right' } },
  { name: 'Dashes', opts: { format: '– {n} –' } },
  { name: 'Header', opts: { position: 'top-right' } },
  { name: 'Book', opts: { position: 'bottom-right', mirror: true, font: 'serif' } },
  { name: 'Roman', opts: { style: 'roman', font: 'serif' } },
  { name: 'Bold', opts: { fontSize: 16, bold: true } },
  { name: 'Legal', opts: { format: 'DOC-{n}', pad: 4, position: 'bottom-right', font: 'mono', fontSize: 9 } },
  { name: 'Letters', opts: { format: 'Appendix {n}', style: 'ALPHA', position: 'top-center' } },
  { name: 'Report', opts: { format: 'Page {n} of {total}', position: 'top-right', bold: true, color: '#2563eb', fontSize: 10 } },
];

const presetOptions = (p: Preset): PageNumberOptions => ({ ...DEFAULT_PAGE_NUMBERS, ...p.opts });

/** Settings that define a preset's look (start number / skip-first / margin are kept from the user). */
const LOOK: (keyof PageNumberOptions)[] = ['position', 'format', 'fontSize', 'style', 'pad', 'font', 'bold', 'color', 'mirror'];
const sameLook = (a: PageNumberOptions, b: PageNumberOptions) =>
  LOOK.every((k) => (a[k] ?? DEFAULT_LOOK[k]) === (b[k] ?? DEFAULT_LOOK[k]));
const DEFAULT_LOOK: Partial<PageNumberOptions> = { style: 'decimal', pad: 0, font: 'sans', bold: false, color: '#000000', mirror: false };

const POSITIONS: NumberPosition[] = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];

const STYLES: { value: NumberStyle; label: string }[] = [
  { value: 'decimal', label: '1, 2, 3' },
  { value: 'roman', label: 'i, ii, iii' },
  { value: 'ROMAN', label: 'I, II, III' },
  { value: 'alpha', label: 'a, b, c' },
  { value: 'ALPHA', label: 'A, B, C' },
];

const FONTS: { value: NumberFont; label: string }[] = [
  { value: 'sans', label: 'Sans' },
  { value: 'serif', label: 'Serif' },
  { value: 'mono', label: 'Mono' },
];

const COLORS = ['#000000', '#4b5563', '#2563eb', '#dc2626', '#16a34a', '#7c3aed'];

/** A tiny page showing where a preset puts the number, two pages side by side for mirrored layouts. */
function PresetPreview({ opts }: { opts: PageNumberOptions }) {
  const page = (i: number) => {
    const [v, h] = pageNumberPosition(opts, i).split('-');
    return (
      <span key={i} className="relative block h-[46px] w-[34px] rounded-[3px] bg-white shadow-sm ring-1 ring-black/10">
        <span className="absolute inset-x-[6px] top-[12px] space-y-[3px]">
          <span className="block h-[2px] rounded bg-black/12" />
          <span className="block h-[2px] w-3/4 rounded bg-black/12" />
          <span className="block h-[2px] rounded bg-black/12" />
        </span>
        <span
          className="absolute text-[7px] leading-none whitespace-nowrap"
          style={{
            [v === 'top' ? 'top' : 'bottom']: 3,
            ...(h === 'center' ? { left: '50%', transform: 'translateX(-50%)' } : { [h!]: 3 }),
            color: opts.color ?? '#000',
            fontWeight: opts.bold ? 700 : 400,
            fontFamily: opts.font === 'serif' ? 'Times New Roman, serif' : opts.font === 'mono' ? 'Courier New, monospace' : undefined,
          }}
        >
          {pageNumberText({ ...opts, skipFirst: false, startAt: 1 }, i, 9)}
        </span>
      </span>
    );
  };
  return <span className="flex gap-1">{opts.mirror ? [page(0), page(1)] : page(0)}</span>;
}

export function PageNumbersDialog() {
  const doc = useActiveDoc();
  const last = useStore((s) => s.pageNumbers);
  const sources = useStore((s) => s.sources);
  const { setDocNumbers, setDialog } = useStore.getState();
  const pages = doc?.pages ?? [];

  const [opts, setOpts] = useState<PageNumberOptions>(doc?.numbers ?? last);
  const set = <K extends keyof PageNumberOptions>(k: K, v: PageNumberOptions[K]) => setOpts((o) => ({ ...o, [k]: v }));
  const [previewIdx, setPreviewIdx] = useState(() => (opts.skipFirst && pages.length > 1 ? 1 : 0));
  const previewPage = pages[Math.min(previewIdx, pages.length - 1)];

  const close = () => setDialog(null);
  // As big as the dialog allows, so the number is easy to judge.
  const previewSize = Math.round(Math.max(260, Math.min(640, window.innerHeight * 0.9 - 190)));
  if (!doc) return null;

  return (
    <Dialog
      title="Page numbers"
      width="max-w-6xl"
      onClose={close}
      footer={
        <>
          {doc.numbers && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                setDocNumbers(doc.id, null);
                close();
              }}
            >
              Remove numbers
            </Button>
          )}
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setDocNumbers(doc.id, opts);
              close();
            }}
          >
            {doc.numbers ? 'Update' : 'Add page numbers'}
          </Button>
        </>
      }
    >
      <div className="flex gap-6 max-md:flex-col-reverse">
      <div className="min-w-0 flex-1">
      <p className="mb-4 text-[13px] text-ink-muted">
        Numbers show on the pages right away and are stamped into the PDF when you save, export or print.
      </p>

      <span className={labelClass}>Presets</span>
      <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
        {PRESETS.map((p) => {
          const po = presetOptions(p);
          const on = sameLook(opts, po);
          return (
            <button
              key={p.name}
              type="button"
              onClick={() => setOpts((o) => ({ ...po, startAt: o.startAt, skipFirst: o.skipFirst, margin: o.margin }))}
              className={cx(
                'flex flex-col items-center gap-1.5 rounded-lg px-2 pt-2.5 pb-2 ring-1 transition-[background-color,box-shadow] duration-150',
                on ? 'bg-accent-500/12 ring-2 ring-accent-500' : 'bg-canvas ring-line hover:bg-hover hover:ring-line-strong',
              )}
            >
              <PresetPreview opts={po} />
              <span className={cx('text-xs', on ? 'font-semibold text-accent-600 dark:text-accent-300' : 'text-ink-muted')}>
                {p.name}
              </span>
            </button>
          );
        })}
      </div>

        <div className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <div>
              <span className={labelClass}>Position</span>
              <div className="grid w-36 grid-cols-3 gap-1.5 rounded-lg border border-line bg-canvas p-2">
                {POSITIONS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    title={p.replace('-', ' ')}
                    aria-label={p.replace('-', ' ')}
                    aria-pressed={opts.position === p}
                    onClick={() => set('position', p)}
                    className={cx(
                      'h-6 rounded transition-colors',
                      p.startsWith('top') ? '' : 'mt-5',
                      opts.position === p ? 'bg-accent-600' : 'bg-tile ring-1 ring-line-strong ring-inset hover:bg-tile-hover',
                    )}
                  />
                ))}
              </div>
              <label className="mt-2 flex items-center gap-2 text-xs text-ink">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-accent-600"
                  checked={!!opts.mirror}
                  onChange={(e) => set('mirror', e.target.checked)}
                />
                Mirror on even pages
              </label>
            </div>
            <div className="min-w-48 flex-1">
              <label className={labelClass} htmlFor="fmt">
                Text
              </label>
              <input id="fmt" className={inputClass} value={opts.format} onChange={(e) => set('format', e.target.value)} />
              <p className="mt-1.5 text-xs text-ink-faint">
                <code>{'{n}'}</code> = page number, <code>{'{total}'}</code> = last number
              </p>
              <span className={cx(labelClass, 'mt-3')}>Numbering</span>
              <select
                className={inputClass}
                value={opts.style ?? 'decimal'}
                onChange={(e) => set('style', e.target.value as NumberStyle)}
              >
                {STYLES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <span className={labelClass}>Font</span>
              <Segmented value={opts.font ?? 'sans'} onChange={(v) => set('font', v)} options={FONTS} />
            </div>
            <Button pressed={!!opts.bold} variant="outline" onClick={() => set('bold', !opts.bold)} className="font-bold">
              B
            </Button>
            <div>
              <span className={labelClass}>Colour</span>
              <div className="flex h-8 items-center gap-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => set('color', c)}
                    className={cx(
                      'h-5 w-5 rounded-full ring-offset-2 ring-offset-elevated transition-shadow',
                      (opts.color ?? '#000000') === c ? 'ring-2 ring-accent-500' : 'ring-1 ring-line-strong',
                    )}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelClass} htmlFor="start">
                First number
              </label>
              <input
                id="start"
                type="number"
                className={inputClass}
                value={opts.startAt}
                onChange={(e) => set('startAt', Math.floor(Number(e.target.value) || 1))}
              />
            </div>
            <div className="flex-1">
              <label className={labelClass} htmlFor="size">
                Size (pt)
              </label>
              <input
                id="size"
                type="number"
                min={6}
                max={48}
                className={inputClass}
                value={opts.fontSize}
                onChange={(e) => set('fontSize', Math.min(48, Math.max(6, Number(e.target.value) || 11)))}
              />
            </div>
            <div className="flex-1">
              <label className={labelClass} htmlFor="margin">
                From edge (pt)
              </label>
              <input
                id="margin"
                type="number"
                min={0}
                max={144}
                className={inputClass}
                value={opts.margin}
                onChange={(e) => set('margin', Math.min(144, Math.max(0, Number(e.target.value) || 0)))}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent-600"
              checked={opts.skipFirst}
              onChange={(e) => set('skipFirst', e.target.checked)}
            />
            Don't number the first page (cover)
          </label>
        </div>
      </div>

        <div className="shrink-0 self-start md:sticky md:top-0">
          <span className={labelClass}>Preview</span>
          <div className="rounded-lg bg-sunken p-2 ring-1 ring-line">
            {previewPage && (
              <Thumb
                source={sources.get(previewPage.sourceId)}
                page={previewPage}
                size={previewSize}
                numbers={{ opts, index: previewIdx, count: pages.length }}
              />
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-1 text-xs text-ink-muted tabular-nums">
            <IconButton label="Previous page" className="h-7 w-7" disabled={previewIdx <= 0} onClick={() => setPreviewIdx((i) => i - 1)}>
              <ChevronLeftIcon width={14} height={14} />
            </IconButton>
            Page {previewIdx + 1} of {pages.length}
            <IconButton
              label="Next page"
              className="h-7 w-7"
              disabled={previewIdx >= pages.length - 1}
              onClick={() => setPreviewIdx((i) => i + 1)}
            >
              <ChevronRightIcon width={14} height={14} />
            </IconButton>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
