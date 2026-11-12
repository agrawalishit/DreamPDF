import { IS_PHONE } from '../lib/phone';
import { useRef, useState } from 'react';
import {
  DEFAULT_PAGE_NUMBERS,
  pageNumberText,
  type NumberFont,
  type NumberPosition,
  type NumberStyle,
  type PageNumberOptions,
} from '@dreampdf/engine';
import { useActiveDoc, useStore } from '../store';
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from './icons';
import { Thumb } from './PageCard';
import { Button, Dialog, IconButton, Segmented, cx, inputClass, labelClass } from './ui';

interface Preset {
  /** Where it goes, in words (the chip's second line). */
  where: string;
  opts: Partial<PageNumberOptions>;
}

/** Each chip shows its own output ("Page 3 of 18"), so the presets need no made-up names. */
const PRESETS: Preset[] = [
  { where: 'Bottom centre', opts: {} },
  { where: 'Bottom right', opts: { format: 'Page {n}', position: 'bottom-right' } },
  { where: 'Bottom centre', opts: { format: 'Page {n} of {total}' } },
  { where: 'Bottom right', opts: { format: '{n} / {total}', position: 'bottom-right' } },
  { where: 'Bottom centre', opts: { format: '– {n} –' } },
  { where: 'Top right', opts: { position: 'top-right' } },
  { where: 'Outer edges (book)', opts: { position: 'bottom-right', mirror: true, font: 'serif' } },
  { where: 'Roman, serif', opts: { style: 'roman', font: 'serif' } },
  { where: 'Bold, larger', opts: { fontSize: 16, bold: true } },
  { where: 'Legal / Bates', opts: { format: 'DOC-{n}', pad: 4, position: 'bottom-right', font: 'mono', fontSize: 9 } },
  { where: 'Top centre', opts: { format: 'Appendix {n}', style: 'ALPHA', position: 'top-center' } },
  { where: 'Top right, blue', opts: { format: 'Page {n} of {total}', position: 'top-right', bold: true, color: '#2563eb', fontSize: 10 } },
];

const presetOptions = (p: Preset): PageNumberOptions => ({ ...DEFAULT_PAGE_NUMBERS, ...p.opts });

/** Settings that define a preset's look (start number / skip-first / margin are kept from the user). */
const LOOK: (keyof PageNumberOptions)[] = ['position', 'format', 'fontSize', 'style', 'pad', 'font', 'bold', 'color', 'mirror'];
const DEFAULT_LOOK: Partial<PageNumberOptions> = { style: 'decimal', pad: 0, font: 'sans', bold: false, color: '#000000', mirror: false };
const sameLook = (a: PageNumberOptions, b: PageNumberOptions) =>
  LOOK.every((k) => (a[k] ?? DEFAULT_LOOK[k]) === (b[k] ?? DEFAULT_LOOK[k]));

const POSITIONS: { value: NumberPosition; label: string; cls: string }[] = [
  { value: 'top-left', label: 'Top left', cls: 'top-1.5 left-1.5' },
  { value: 'top-center', label: 'Top centre', cls: 'top-1.5 left-1/2 -translate-x-1/2' },
  { value: 'top-right', label: 'Top right', cls: 'top-1.5 right-1.5' },
  { value: 'bottom-left', label: 'Bottom left', cls: 'bottom-1.5 left-1.5' },
  { value: 'bottom-center', label: 'Bottom centre', cls: 'bottom-1.5 left-1/2 -translate-x-1/2' },
  { value: 'bottom-right', label: 'Bottom right', cls: 'bottom-1.5 right-1.5' },
];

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

const COLORS: { value: string; name: string; light?: boolean }[] = [
  { value: '#000000', name: 'Black' },
  { value: '#4b5563', name: 'Grey' },
  { value: '#2563eb', name: 'Blue' },
  { value: '#dc2626', name: 'Red' },
  { value: '#16a34a', name: 'Green' },
  { value: '#7c3aed', name: 'Purple' },
];

const cssFont = (f?: NumberFont) =>
  f === 'serif' ? "'Times New Roman', serif" : f === 'mono' ? "'Courier New', monospace" : 'Helvetica, Arial, sans-serif';

/** Label + control, compact. */
function Field({ label, htmlFor, children, className }: { label: string; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className={labelClass} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

export function PageNumbersDialog() {
  const doc = useActiveDoc();
  const last = useStore((s) => s.pageNumbers);
  const sources = useStore((s) => s.sources);
  const { setDocNumbers, setDialog } = useStore.getState();
  const pages = doc?.pages ?? [];
  const textRef = useRef<HTMLInputElement>(null);

  const [opts, setOpts] = useState<PageNumberOptions>(doc?.numbers ?? last);
  const set = <K extends keyof PageNumberOptions>(k: K, v: PageNumberOptions[K]) => setOpts((o) => ({ ...o, [k]: v }));
  const [previewIdx, setPreviewIdx] = useState(() => (opts.skipFirst && pages.length > 1 ? 1 : 0));
  const previewPage = pages[Math.min(previewIdx, pages.length - 1)];

  const close = () => setDialog(null);
  // As tall as the settings column, and never so tall that the dialog has to scroll at 1080p.
  // As tall as the window allows; on a phone, as wide as the screen allows.
  const previewSize = Math.round(Math.min(Math.max(240, window.innerHeight * 0.94 - 190), IS_PHONE ? window.innerWidth - 56 : Infinity));
  if (!doc) return null;

  const numbered = pages.length - (opts.skipFirst && pages.length ? 1 : 0);
  const sample = (o: PageNumberOptions) => pageNumberText({ ...o, skipFirst: false, startAt: 1 }, 2, 18) ?? '';

  /** Insert a placeholder at the cursor in the Text field. */
  const insertToken = (token: string) => {
    const el = textRef.current;
    const start = el?.selectionStart ?? opts.format.length;
    const end = el?.selectionEnd ?? start;
    set('format', opts.format.slice(0, start) + token + opts.format.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <Dialog
      title="Page numbers"
      width="max-w-[min(94vw,1500px)]"
      onClose={close}
      footer={
        <>
          {doc.numbers && (
            <Button
              variant="danger"
              onClick={() => {
                setDocNumbers(doc.id, null);
                close();
              }}
            >
              Remove numbers
            </Button>
          )}
          <span className="mr-auto self-center pl-1 text-xs text-ink-muted">
            Numbers {numbered} of {pages.length} page{pages.length === 1 ? '' : 's'} · stamped when you save, export or print
          </span>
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
            {doc.numbers ? 'Update numbers' : 'Add page numbers'}
          </Button>
        </>
      }
    >
      <div className="flex gap-6 max-md:flex-col-reverse">
        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <span className={labelClass}>Style</span>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5">
              {PRESETS.map((p, k) => {
                const po = presetOptions(p);
                const on = sameLook(opts, po);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setOpts((o) => ({ ...po, startAt: o.startAt, skipFirst: o.skipFirst, margin: o.margin }))}
                    className={cx(
                      'flex min-w-0 flex-col items-start rounded-lg px-2.5 py-1.5 text-left ring-1 transition-[background-color,box-shadow] duration-150',
                      on ? 'bg-accent-500/12 ring-2 ring-accent-500' : 'bg-canvas ring-line hover:bg-hover hover:ring-line-strong',
                    )}
                  >
                    <span
                      className="max-w-full truncate text-[13px] text-ink"
                      style={{
                        fontFamily: cssFont(po.font),
                        fontWeight: po.bold ? 700 : 400,
                        color: po.color && po.color !== '#000000' ? po.color : undefined,
                      }}
                    >
                      {sample(po)}
                    </span>
                    <span className="max-w-full truncate text-xs text-ink-muted">{p.where}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex gap-4">
            <div className="shrink-0">
              <span className={labelClass}>Position</span>
              {/* A page outline with the six spots on it. */}
              <div className="relative h-[104px] w-[80px] rounded-md border border-line-strong bg-white/90 shadow-sm dark:bg-white/85">
                <span className="absolute inset-x-3 top-1/2 -translate-y-1/2 space-y-1.5">
                  <span className="block h-[3px] rounded bg-black/10" />
                  <span className="block h-[3px] w-3/4 rounded bg-black/10" />
                  <span className="block h-[3px] rounded bg-black/10" />
                </span>
                {POSITIONS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    title={p.label}
                    aria-label={p.label}
                    aria-pressed={opts.position === p.value}
                    onClick={() => set('position', p.value)}
                    className={cx(
                      'absolute h-3.5 w-5 rounded-[3px] transition-colors',
                      p.cls,
                      opts.position === p.value ? 'bg-accent-600' : 'bg-black/12 hover:bg-accent-500/50',
                    )}
                  />
                ))}
              </div>
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <Field label="Text" htmlFor="fmt">
                <input
                  ref={textRef}
                  id="fmt"
                  className={inputClass}
                  value={opts.format}
                  onChange={(e) => set('format', e.target.value)}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  Insert:
                  <button type="button" onClick={() => insertToken('{n}')} className="rounded-md bg-tile px-2 py-0.5 text-ink hover:bg-tile-hover">
                    Page number
                  </button>
                  <button type="button" onClick={() => insertToken('{total}')} className="rounded-md bg-tile px-2 py-0.5 text-ink hover:bg-tile-hover">
                    Total pages
                  </button>
                </div>
              </Field>
              <Field label="Numbering" htmlFor="style">
                <div className="relative">
                  <select
                    id="style"
                    className={cx(inputClass, 'appearance-none pr-8')}
                    value={opts.style ?? 'decimal'}
                    onChange={(e) => set('style', e.target.value as NumberStyle)}
                  >
                    {STYLES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon
                    width={14}
                    height={14}
                    className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-ink-muted"
                  />
                </div>
              </Field>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <Field label="Font">
              <div className="flex gap-1.5">
                <Segmented value={opts.font ?? 'sans'} onChange={(v) => set('font', v)} options={FONTS} />
                <Button
                  pressed={!!opts.bold}
                  variant="outline"
                  onClick={() => set('bold', !opts.bold)}
                  className="w-9 font-bold"
                  title="Bold"
                  aria-label="Bold"
                >
                  B
                </Button>
              </div>
            </Field>
            <Field label="Colour">
              <div className="flex h-8 items-center gap-2">
                {COLORS.map((c) => {
                  const on = (opts.color ?? '#000000') === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      title={c.name}
                      aria-label={c.name}
                      aria-pressed={on}
                      onClick={() => set('color', c.value)}
                      className={cx(
                        'grid h-6 w-6 place-items-center rounded-full ring-offset-2 ring-offset-elevated transition-shadow',
                        // A light border keeps black visible on dark themes.
                        on ? 'ring-2 ring-accent-500' : 'ring-1 ring-line-strong outline outline-1 -outline-offset-2 outline-white/25',
                      )}
                      style={{ background: c.value }}
                    >
                      {on && <CheckIcon width={13} height={13} strokeWidth={3} className="text-white" />}
                    </button>
                  );
                })}
              </div>
            </Field>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Field label="First number" htmlFor="start">
              <input
                id="start"
                type="number"
                className={inputClass}
                value={opts.startAt}
                onChange={(e) => set('startAt', Math.floor(Number(e.target.value) || 1))}
              />
            </Field>
            <Field label="Size (pt)" htmlFor="size">
              <input
                id="size"
                type="number"
                min={6}
                max={48}
                className={inputClass}
                value={opts.fontSize}
                onChange={(e) => set('fontSize', Math.min(48, Math.max(6, Number(e.target.value) || 11)))}
              />
            </Field>
            <Field label="From edge (pt)" htmlFor="margin">
              <input
                id="margin"
                type="number"
                min={0}
                max={144}
                className={inputClass}
                value={opts.margin}
                onChange={(e) => set('margin', Math.min(144, Math.max(0, Number(e.target.value) || 0)))}
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-ink">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-accent-600"
                checked={opts.skipFirst}
                onChange={(e) => set('skipFirst', e.target.checked)}
              />
              Skip the first page (cover)
            </label>
            <label className="flex items-center gap-2" title="Left and right swap on even pages, so numbers sit on the outer edge">
              <input
                type="checkbox"
                className="h-4 w-4 accent-accent-600"
                checked={!!opts.mirror}
                onChange={(e) => set('mirror', e.target.checked)}
              />
              Mirror on even pages (books)
            </label>
          </div>
        </div>

        <div className="shrink-0 self-start">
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
