import { useCallback, useState } from 'react';
import { ChevronDownIcon } from './icons';
import { cx, useDismiss } from './ui';

const INK = [
  '#111827', '#4b5563', '#9ca3af', '#7f1d1d', '#e11d48', '#ef4444',
  '#f97316', '#f59e0b', '#ca8a04', '#65a30d', '#16a34a', '#059669',
  '#0d9488', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed', '#c026d3',
];
const HIGHLIGHT = [
  '#fde047', '#facc15', '#fdba74', '#fb923c', '#fca5a5', '#f472b6',
  '#f0abfc', '#c4b5fd', '#a5b4fc', '#93c5fd', '#7dd3fc', '#67e8f9',
  '#5eead4', '#86efac', '#4ade80', '#bef264', '#d6d3d1', '#e5e7eb',
];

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
      title={color}
      onClick={onClick}
      className={cx(
        size,
        'rounded-full ring-offset-2 ring-offset-elevated transition-[box-shadow,transform] duration-150 hover:scale-110',
        active ? 'ring-2 ring-accent-500' : 'ring-1 ring-black/15',
      )}
      style={{ background: color }}
    />
  );
}

/** Current colour as a button; opens a palette with a custom colour option. */
export function ColorPicker({ value, highlighter, onChange }: { value: string; highlighter: boolean; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const [recent, setRecent] = useState(loadRecent);
  const palette = highlighter ? HIGHLIGHT : INK;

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
        aria-label="Colour"
        title="Colour"
        className="flex h-8 items-center gap-1 rounded-md px-1.5 transition-colors hover:bg-hover active:scale-[0.97]"
      >
        <span className="h-5 w-5 rounded-full ring-1 ring-black/15" style={{ background: value }} />
        <ChevronDownIcon width={13} height={13} className="text-ink-muted" />
      </button>
      {open && (
        <div className="anim-menu absolute top-full left-0 z-30 mt-1.5 w-[15.5rem] rounded-xl border border-line bg-elevated p-3 shadow-xl shadow-black/20">
          <div role="radiogroup" aria-label="Palette" className="grid grid-cols-6 gap-2">
            {palette.map((c) => (
              <Swatch
                key={c}
                color={c}
                active={c.toLowerCase() === value.toLowerCase()}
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
                value={value}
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
