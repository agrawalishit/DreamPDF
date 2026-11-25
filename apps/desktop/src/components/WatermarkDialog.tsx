import { IS_PHONE } from '../lib/phone';
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { placeWatermark, type TextFont, type WatermarkOptions } from '@dreampdf/engine';
import { toolPages } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { totalRotation, viewport } from '../lib/geometry';
import { usePageInfo } from './Annotations';
import { ColorPicker } from './ColorPicker';
import { FontMenu } from './MarkEditor';
import { Thumb } from './PageCard';
import { DialogButtons } from './parts/DialogButtons';
import { Button, Dialog, cx, inputClass, labelClass } from './ui';
import { tip } from './parts/tip';

function Range({
  label,
  value,
  min,
  max,
  step = 0.01,
  shown,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  shown: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <span className="flex items-center gap-2">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-accent-600" />
        <span className="w-10 text-right text-xs text-ink tabular-nums">{shown}</span>
      </span>
    </label>
  );
}

const SPOTS = [0, 0.5, 1];
const SPOT_NAMES = ['Top left', 'Top centre', 'Top right', 'Middle left', 'Centre', 'Middle right', 'Bottom left', 'Bottom centre', 'Bottom right'];
/** A corner can't hold page-sized diagonal text, so moving to an edge starts it level and smaller. */
const EDGE_SCALE = 0.4;

/** Text across every page: where it goes, and how it looks. */
export function WatermarkDialog() {
  const doc = useActiveDoc();
  const last = useStore((s) => s.watermark);
  const sources = useStore((s) => s.sources);
  const { setDocWatermark, setDialog } = useStore.getState();
  const [opts, setOpts] = useState<WatermarkOptions>(doc?.watermark ?? last);
  const set = (patch: Partial<WatermarkOptions>) => setOpts((o) => ({ ...o, ...patch }));
  const close = () => setDialog(null);
  const preview = useRef<HTMLDivElement>(null);

  const page = doc ? (toolPages(doc)[0] ?? doc.pages[0]) : undefined;
  const source = page && sources.get(page.sourceId);
  const info = usePageInfo(source, page?.pageIndex ?? 0);
  if (!doc) return null;

  const vp = info && page ? viewport(info, totalRotation(info, page.rotation)) : null;
  const diagonal = vp ? Math.round((Math.atan2(vp.height, vp.width) * 180) / Math.PI) : 45;
  const angle = opts.angle ?? diagonal;
  const previewSize = Math.round(Math.min(Math.max(320, window.innerHeight * 0.92 - 190), IS_PHONE ? window.innerWidth - 56 : Infinity));
  const text = opts.text.trim();

  const spot = (x: number, y: number) => {
    const middle = x === 0.5 && y === 0.5;
    if (middle) return set({ x, y, tile: false });
    set({ x, y, tile: false, angle: opts.angle ?? 0, scale: Math.min(opts.scale, EDGE_SCALE) });
  };

  /** Drag the watermark on the preview. */
  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const svg = preview.current?.querySelector('svg[data-watermark]') as SVGSVGElement | null;
    if (e.button !== 0 || !svg || !text || opts.tile) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const { width, height } = svg.viewBox.baseVal;
    const rect = svg.getBoundingClientRect();
    const k = width / rect.width;
    const move = (ev: PointerEvent) => {
      setOpts((o) => ({ ...o, ...placeWatermark(o, width, height, (ev.clientX - rect.left) * k, (ev.clientY - rect.top) * k) }));
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    move(e.nativeEvent);
  };

  return (
    <Dialog
      title="Watermark"
      width="max-w-[min(94vw,1500px)]"
      onClose={close}
      footer={
        <DialogButtons
          start={
            doc.watermark
              ? {
                  label: 'Remove watermark',
                  danger: true,
                  onClick: () => {
                    setDocWatermark(doc.id, null);
                    close();
                  },
                }
              : undefined
          }
          note={`On all ${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'} · added when you save, export or print`}
          onCancel={close}
          main={{
            label: doc.watermark ? 'Update watermark' : 'Add watermark',
            disabled: !text,
            why: 'Type the watermark’s text first',
            onClick: () => {
              setDocWatermark(doc.id, { ...opts, text });
              close();
            },
          }}
        />
      }
    >
      <div className="flex gap-6 max-md:flex-col-reverse">
        <div className="w-80 max-w-full shrink-0 space-y-4">
          <label className="block">
            <span className={labelClass}>Text</span>
            <input autoFocus={!IS_PHONE} value={opts.text} placeholder="Your name" onChange={(e) => set({ text: e.target.value })} className={inputClass} />
          </label>
          <div>
            <span className={labelClass}>Position</span>
            <div className="flex items-start gap-3">
              <div role="radiogroup" aria-label="Position" className="grid grid-cols-3 gap-1 rounded-lg bg-sunken p-1.5">
                {SPOTS.flatMap((y, r) =>
                  SPOTS.map((x, c) => {
                    const on = !opts.tile && opts.x === x && opts.y === y;
                    return (
                      <button
                        key={`${x}-${y}`}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        aria-label={SPOT_NAMES[r * 3 + c]}
                        {...tip(SPOT_NAMES[r * 3 + c])}
                        onClick={() => spot(x, y)}
                        className={cx('h-8 w-10 rounded-md ring-1 ring-line', on ? 'bg-accent-500' : 'bg-panel hover:bg-hover')}
                      />
                    );
                  }),
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <Button variant={opts.tile ? 'primary' : 'outline'} className="w-full" aria-pressed={opts.tile} onClick={() => set({ tile: !opts.tile })}>
                  Fill page
                </Button>
                <p className="text-xs leading-snug text-ink-faint">Or drag the text on the page.</p>
              </div>
            </div>
          </div>
          <Range label="Rotation" value={angle} min={-90} max={90} step={1} shown={`${angle}°`} onChange={(v) => set({ angle: v })} />
          <button type="button" className="-mt-2 text-xs text-accent-700 dark:text-accent-300 hover:underline" onClick={() => set({ angle: null })}>
            Along the diagonal
          </button>
          <Range label="Opacity" value={opts.opacity} min={0.03} max={1} shown={`${Math.round(opts.opacity * 100)}%`} onChange={(opacity) => set({ opacity })} />
          <Range label="Size" value={opts.scale} min={0.1} max={1} shown={`${Math.round(opts.scale * 100)}%`} onChange={(scale) => set({ scale })} />
          <div className="flex items-end gap-4">
            <div className="min-w-0">
              <span className={labelClass}>Font</span>
              <FontMenu value={opts.font} onChange={(font: TextFont) => set({ font })} />
            </div>
            <div>
              <span className={labelClass}>Colour</span>
              <ColorPicker label="Watermark colour" palette="ink" value={opts.color} onChange={(color) => set({ color })} />
            </div>
          </div>
        </div>
        {page && (
          <div
            ref={preview}
            className={cx('grid min-w-0 flex-1 touch-none place-items-center rounded-lg bg-sunken', text && !opts.tile && 'cursor-move')}
            onPointerDown={onDown}
          >
            <Thumb source={source} page={page} size={previewSize} watermark={text ? { ...opts, text } : undefined} />
          </div>
        )}
      </div>
    </Dialog>
  );
}
