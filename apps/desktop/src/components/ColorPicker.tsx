import { useCallback, useState } from 'react';
import { STROKE_RANGE, useStore, type StrokeTool } from '../store';
import { ChevronDownIcon } from './icons';
import { cx, useDismiss } from './ui';
import { tip } from './parts/tip';

const INK = [
  '#000000', '#4b5563', '#9ca3af', '#7f1d1d', '#e11d48', '#ef4444',
  '#f97316', '#f59e0b', '#ca8a04', '#65a30d', '#16a34a', '#059669',
  '#0d9488', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed', '#c026d3',
];
const HIGHLIGHT = [
  '#fde047', '#facc15', '#fdba74', '#fb923c', '#fca5a5', '#f472b6',
  '#f0abfc', '#c4b5fd', '#a5b4fc', '#93c5fd', '#7dd3fc', '#67e8f9',
  '#5eead4', '#86efac', '#4ade80', '#bef264', '#d6d3d1', '#e5e7eb',
];

const FILL = [
  '#ffffff', '#fef08a', '#fed7aa', '#fecaca', '#fbcfe8', '#e9d5ff',
  '#c7d2fe', '#bfdbfe', '#a5f3fc', '#99f6e4', '#bbf7d0', '#d9f99d',
  '#e5e7eb', '#9ca3af', '#4b5563', '#111827', '#1e3a8a', '#7f1d1d',
];
const PALETTES = { ink: INK, highlight: HIGHLIGHT, fill: FILL };

/** A diagonal stroke through white: the usual sign for "no colour". */
export const NO_COLOR = 'linear-gradient(to top right, #fff calc(50% - 1.5px), #e11d48 calc(50% - 1.5px), #e11d48 calc(50% + 1.5px), #fff calc(50% + 1.5px))';

const RECENT_KEY = 'dreampdf.recentColors';
const loadRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((c) => typeof c === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
};

function Swatch({ color, active, onClick, size = 'h-6 w-6' }: { color: string; active?: boolean; onClick?: () => void; size?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={!!active}
      aria-label={color}
      {...tip(color)}
      onClick={onClick}
      className={cx(
        size,
        'rounded-full ring-offset-2 ring-offset-elevated transition-[box-shadow,transform] duration-fast hover:scale-110',
        active ? 'ring-2 ring-accent-500' : 'ring-1 ring-black/15',
      )}
      style={{ background: color }}
    />
  );
}

/** Current colour as a button; opens a palette with a custom colour option, and optionally "no colour". */
export function ColorPicker({
  value,
  palette: paletteName,
  onChange,
  onNone,
  label = 'Colour',
  trigger,
}: {
  value: string | null;
  palette: keyof typeof PALETTES;
  onChange: (c: string) => void;
  onNone?: () => void;
  label?: string;
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const [recent, setRecent] = useState(loadRecent);
  const palette = PALETTES[paletteName];

  const pickCustom = (c: string) => {
    onChange(c);
    const next = [c, ...recent.filter((r) => r !== c)].slice(0, 6);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={label}
        {...tip(label)}
        className="flex h-8 items-center gap-1 rounded-md px-1.5 transition-colors hover:bg-hover active:scale-[0.97]"
      >
        {trigger ?? <span className="h-5 w-5 rounded-full ring-1 ring-black/15" style={{ background: value ?? NO_COLOR }} />}
        <ChevronDownIcon width={14} height={14} className="text-ink-muted" />
      </button>
      {open && (
        <div className="anim-menu absolute top-full left-0 z-30 mt-1.5 w-[15.5rem] rounded-xl border border-line bg-elevated p-3 shadow-xl shadow-black/20">
          {onNone && (
            <button
              type="button"
              onClick={() => {
                onNone();
                close();
              }}
              className={cx('mb-2 flex h-8 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-ink hover:bg-hover', value === null && 'bg-accent-500/14')}
            >
              <span className="h-4 w-4 rounded-full ring-1 ring-black/15" style={{ background: NO_COLOR }} />
              No colour
            </button>
          )}
          <div role="radiogroup" aria-label="Palette" className="grid grid-cols-6 gap-2">
            {palette.map((c) => (
              <Swatch
                key={c}
                color={c}
                active={c.toLowerCase() === value?.toLowerCase()}
                onClick={() => {
                  onChange(c);
                  close();
                }}
              />
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
            <label className="relative flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-xs font-medium text-ink hover:bg-hover">
              <span
                className="h-4 w-4 rounded-full ring-1 ring-black/15"
                style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
              />
              Custom…
              <input
                type="color"
                value={value ?? '#ffffff'}
                onChange={(e) => onChange(e.target.value)}
                onBlur={(e) => pickCustom(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <div className="flex flex-1 justify-end gap-1.5">
              {recent.map((c) => (
                <Swatch key={c} color={c} size="h-5 w-5" active={c === value} onClick={() => onChange(c)} />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Thickness of the current drawing tool: a preview line as the button, a slider in the popover. */
export function ThicknessPicker({ tool, color }: { tool: StrokeTool; color: string }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const width = useStore((s) => s.strokeWidths[tool]);
  const setWidth = useStore((s) => s.setStrokeWidth);
  const [lo, hi] = STROKE_RANGE[tool];
  const highlighter = tool === 'highlighter';
  const step = highlighter ? 1 : 0.5;
  const presets = highlighter ? [8, 14, 22, 32] : [1, 2, 4, 8];
  // Keep the preview readable: it shows relative thickness, not the real size.
  const preview = (w: number) => Math.max(1, Math.round(1 + ((w - lo) / (hi - lo)) * 11));

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Thickness: ${width} pt`}
        {...tip(`Thickness: ${width} pt`)}
        className="flex h-8 items-center gap-1 rounded-md px-1.5 transition-colors hover:bg-hover active:scale-[0.97]"
      >
        <span className="flex h-5 w-6 items-center">
          <span className="w-full rounded-full ring-1 ring-black/10" style={{ height: preview(width), background: color, opacity: highlighter ? 0.7 : 1 }} />
        </span>
        <ChevronDownIcon width={14} height={14} className="text-ink-muted" />
      </button>
      {open && (
        <div className="anim-menu absolute top-full left-0 z-30 mt-1.5 w-56 rounded-xl border border-line bg-elevated p-3 shadow-xl shadow-black/20">
          <div className="mb-2 flex items-baseline justify-between text-xs">
            <span className="font-medium text-ink">Thickness</span>
            <span className="text-ink-muted tabular-nums">{width} pt</span>
          </div>
          <input
            type="range"
            min={lo}
            max={hi}
            step={step}
            value={width}
            onChange={(e) => setWidth(tool, Number(e.target.value))}
            aria-label="Thickness"
            className="w-full accent-accent-600"
          />
          <div className="mt-2 grid grid-cols-4 gap-1" role="radiogroup" aria-label="Thickness presets">
            {presets.map((w) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={w === width}
                aria-label={`${w} pt`}
                {...tip(`${w} pt`)}
                onClick={() => setWidth(tool, w)}
                className={cx('grid h-8 place-items-center rounded-md px-2 hover:bg-hover', w === width && 'bg-accent-500/14 ring-1 ring-accent-500')}
              >
                <span className="block w-full rounded-full" style={{ height: preview(w), background: color, opacity: highlighter ? 0.7 : 1 }} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
