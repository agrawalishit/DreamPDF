import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { PinIcon, XIcon } from './icons';
import { IS_PHONE } from '../lib/phone';
import { keyLabel } from '../lib/shortcuts';

/** How to take something back, in words that fit the device. */
export const undoHint = () => (IS_PHONE ? 'Undo (top bar) brings it back.' : `Undo with ${keyLabel('undo')}.`);

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

type Variant = 'primary' | 'ghost' | 'outline' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-accent-600 text-white shadow-sm hover:bg-accent-700 active:bg-accent-700 disabled:bg-tile disabled:text-ink-faint disabled:shadow-none',
  ghost: 'text-ink hover:bg-hover active:bg-press disabled:text-ink-faint disabled:opacity-60 disabled:hover:bg-transparent',
  outline:
    'bg-elevated text-ink ring-1 ring-line-strong ring-inset hover:bg-hover active:bg-press disabled:text-ink-faint disabled:opacity-60',
  danger: 'text-red-600 hover:bg-red-500/10 active:bg-red-500/15 dark:text-red-400',
};

/**
 * Whether the caller sets this itself, so the default must be left out: with both classes there
 * Tailwind's own order decides (h-8 beats h-6), not the order they're written in. A phone keeps
 * the bigger default, for fingers.
 */
const sets = (className: string | undefined, utility: string) =>
  !IS_PHONE && new RegExp(`(^|\\s)${utility}-`).test(className ?? '');

export function Button({
  variant = 'ghost',
  pressed,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-[13px] font-medium whitespace-nowrap',
        !sets(className, 'h') && 'h-8',
        !sets(className, 'px') && 'px-2.5',
        'transition-[background-color,color,box-shadow,transform] duration-150 ease-out enabled:active:scale-[0.97]',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-500 disabled:cursor-default',
        VARIANTS[variant],
        pressed &&
          'bg-accent-500/12 text-accent-700 hover:bg-accent-500/18 dark:bg-accent-400/15 dark:text-accent-300 dark:hover:bg-accent-400/22',
        className,
      )}
      {...props}
    />
  );
}

/** Icon-only button; `label` is the tooltip and accessible name. */
export function IconButton({
  label,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; variant?: Variant; pressed?: boolean }) {
  return <Button aria-label={label} title={label} className={cx(!sets(className, 'w') && 'w-8', 'px-0', className)} {...props} />;
}

export function Divider() {
  return <div className="mx-1 h-5 w-px shrink-0 bg-line-strong" />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong border-b-2 bg-elevated px-1 font-sans text-xs font-medium text-ink-muted">
      {children}
    </kbd>
  );
}

/** Closes on outside click / Escape. */
export function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  return ref;
}

const CM = 72 / 2.54;
const MARGIN_PRESETS = [
  { label: 'Small', cm: 0.4 },
  { label: 'Medium', cm: 0.85 },
  { label: 'Large', cm: 1.7 },
];
const MARGIN_MAX_CM = 2.5;

/** The margin around an image fitted to a page: presets plus a slider. Value in points. */
export function MarginPicker({ value, disabled, onChange }: { value: number; disabled?: boolean; onChange: (points: number) => void }) {
  const cm = value / CM;
  return (
    <div className={cx('flex flex-wrap items-center gap-2', disabled && 'pointer-events-none opacity-50')}>
      <span className="text-xs font-medium text-ink-muted">Margin</span>
      {MARGIN_PRESETS.map((p) => (
        <button
          key={p.label}
          type="button"
          disabled={disabled}
          aria-pressed={Math.abs(cm - p.cm) < 0.03}
          onClick={() => onChange(p.cm * CM)}
          className={cx(
            'h-7 rounded-md border px-2 text-xs',
            Math.abs(cm - p.cm) < 0.03 ? 'border-accent-500 bg-accent-500/14 text-ink' : 'border-line text-ink-muted hover:bg-hover',
          )}
        >
          {p.label}
        </button>
      ))}
      <input
        type="range"
        min={0}
        max={MARGIN_MAX_CM}
        step={0.05}
        value={cm}
        disabled={disabled}
        aria-label="Margin"
        onChange={(e) => onChange(Number(e.target.value) * CM)}
        className="min-w-24 flex-1 accent-accent-600"
      />
      <span className="w-12 text-right text-xs text-ink tabular-nums">{cm.toFixed(2)} cm</span>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Small tag after the label, e.g. "Soon". */
  badge?: string;
  /** A pin toggle at the end of the row (doesn't close the menu). */
  pin?: { pinned: boolean; onToggle(): void; label: string };
}

export function MenuList({ items, onClose }: { items: (MenuItem | 'sep')[]; onClose: () => void }) {
  return (
    <div
      role="menu"
      className="anim-menu max-h-[calc(100vh-5rem)] min-w-56 overflow-y-auto rounded-lg border border-line bg-elevated p-1 shadow-xl shadow-black/15"
    >
      {items.map((item, i) =>
        item === 'sep' ? (
          <div key={i} className="my-1 h-px bg-line" />
        ) : (
          <div key={item.label} className="flex items-center gap-0.5">
            <button
              role="menuitem"
              type="button"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={cx(
                'flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px]',
                'disabled:opacity-45 enabled:hover:bg-hover enabled:active:bg-press',
                item.danger ? 'text-red-600 dark:text-red-400' : 'text-ink',
              )}
            >
              <span className={cx('flex w-4 justify-center', item.danger ? '' : 'text-ink-muted')}>{item.icon}</span>
              <span className="flex-1 whitespace-nowrap">{item.label}</span>
              {item.badge && (
                <span className="rounded-full bg-accent-500/14 px-1.5 py-px text-xs font-semibold whitespace-nowrap text-accent-700 dark:text-accent-300">
                  {item.badge}
                </span>
              )}
              {item.shortcut && !IS_PHONE && <span className="text-xs text-ink-faint">{item.shortcut}</span>}
            </button>
            {item.pin && (
              <button
                type="button"
                aria-pressed={item.pin.pinned}
                aria-label={item.pin.label}
                title={item.pin.label}
                onClick={item.pin.onToggle}
                className={cx(
                  'grid h-8 w-8 shrink-0 place-items-center rounded-md transition-colors duration-150',
                  item.pin.pinned
                    ? 'bg-accent-500/14 text-accent-600 hover:bg-accent-500/20 dark:text-accent-300'
                    : 'text-ink-faint hover:bg-hover hover:text-ink',
                )}
              >
                <PinIcon width={14} height={14} fill={item.pin.pinned ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
        ),
      )}
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-3xl',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={cx('anim-fade fixed inset-0 z-40 flex items-center justify-center bg-black/40', !IS_PHONE && 'p-4')}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'anim-pop flex w-full flex-col overflow-hidden bg-elevated',
          // A phone gets the whole screen for a tool window.
          IS_PHONE ? 'h-full' : `max-h-[94vh] rounded-xl border border-line shadow-2xl shadow-black/30 ${width}`,
        )}
      >
        <div className="flex items-center justify-between py-3 pr-3 pl-5">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <XIcon width={16} height={16} />
          </IconButton>
        </div>
        {/* On a phone the window is the whole screen: the body takes the room, the buttons stay at the bottom. */}
        <div className={cx('overflow-y-auto px-5 pb-5', IS_PHONE && 'min-h-0 flex-1')}>{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-panel px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Segmented control (tabs / mutually exclusive options) with a sliding selection pill. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>('[aria-checked="true"]');
      if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div
      ref={wrap}
      role="radiogroup"
      className={cx('relative flex rounded-lg bg-canvas p-0.5 ring-1 ring-line ring-inset', className)}
    >
      {pill && (
        <span
          aria-hidden
          className="absolute top-0.5 bottom-0.5 rounded-md bg-elevated shadow-sm ring-1 ring-accent-500/45 transition-[left,width] duration-300 ease-[var(--ease-out)] dark:bg-accent-400/18"
          style={{ left: pill.left, width: pill.width }}
        />
      )}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'relative flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-200',
            value === o.value ? 'text-accent-700 dark:text-accent-300' : 'text-ink-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-canvas px-2.5 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-accent-500 focus:ring-2 focus:ring-accent-500/25';

export const labelClass = 'mb-1.5 block text-xs font-medium text-ink-muted';

/**
 * Single-line text that, when too long, is shortened in the middle so the end stays
 * visible ("3rd_Sem_all…(extract).pdf"): file names often differ only at the end.
 * The full text is in the tooltip.
 */
export function MiddleTruncate({
  text,
  tail = 15,
  className,
  title = text,
}: {
  text: string;
  tail?: number;
  className?: string;
  title?: string;
}) {
  const cut = text.length > tail + 4 ? text.length - tail : text.length;
  return (
    <span className={cx('flex min-w-0', className)} title={title}>
      <span className="truncate">{text.slice(0, cut)}</span>
      {cut < text.length && <span className="shrink-0 whitespace-pre">{text.slice(cut)}</span>}
    </span>
  );
}
