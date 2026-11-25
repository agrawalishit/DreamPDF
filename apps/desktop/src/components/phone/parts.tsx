import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '../../lib/haptics';
import { useBackLayer } from '../../lib/phone';
import { cx } from '../ui';

/** A round icon button for the top bars: 44 px, the size of a fingertip. */
export function IconTap({
  label,
  onClick,
  disabled,
  tone = 'text-ink',
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: string;
  children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      disabled={disabled}
      className={cx('relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition-[background-color,transform,opacity] duration-150 active:scale-90 active:bg-hover disabled:opacity-35', tone)}
      onClick={(e) => {
        // A button inside a tappable row (the ⋯ on a file) must not also tap the row.
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/** A panel that slides up from the bottom; tapping outside or the back button closes it. */
export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  useBackLayer(true, onClose);
  return createPortal(
    <div className="anim-fade fixed inset-0 z-40 flex flex-col justify-end bg-black/45" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="anim-rise max-h-[85vh] overflow-y-auto rounded-t-[28px] bg-elevated px-4 pt-2.5 pb-6 shadow-2xl">
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line-strong" />
        {title && <div className="mb-3 truncate px-1 text-base font-semibold text-ink">{title}</div>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A row in a sheet. */
export function SheetItem({ icon, label, hint, danger, onClick }: { icon: ReactNode; label: string; hint?: string; danger?: boolean; onClick: () => void }) {
  return (
    <button
      className={cx('flex min-h-14 w-full items-center gap-4 rounded-2xl px-3 text-left active:bg-hover', danger ? 'text-red-500' : 'text-ink')}
      onClick={() => {
        haptic.light();
        onClick();
      }}
    >
      <span className={danger ? '' : 'text-ink-muted'}>{icon}</span>
      <span className="flex-1">
        <span className="block text-[15px]">{label}</span>
        {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
      </span>
    </button>
  );
}

/** Colour of a tool's tile. Literal class names, so Tailwind keeps them. */
export const TONES = {
  blue: 'bg-blue-500/15 text-blue-500 dark:text-blue-400',
  sky: 'bg-sky-500/15 text-sky-500 dark:text-sky-400',
  pink: 'bg-pink-500/15 text-pink-500 dark:text-pink-400',
  violet: 'bg-violet-500/15 text-violet-500 dark:text-violet-400',
  emerald: 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400',
  amber: 'bg-amber-500/15 text-amber-500 dark:text-amber-400',
  rose: 'bg-rose-500/15 text-rose-500 dark:text-rose-400',
  teal: 'bg-teal-500/15 text-teal-500 dark:text-teal-400',
  indigo: 'bg-indigo-500/15 text-indigo-500 dark:text-indigo-400',
  orange: 'bg-orange-500/15 text-orange-500 dark:text-orange-400',
  slate: 'bg-slate-500/15 text-slate-500 dark:text-slate-300',
} as const;
export type Tone = keyof typeof TONES;

/** A tool as a coloured square with its name under it, like Acrobat's. */
export function ToolTile({ icon, label, tone, onClick }: { icon: ReactNode; label: string; tone: Tone; onClick: () => void }) {
  return (
    <button
      className="flex w-full flex-col items-center gap-2 rounded-2xl py-1.5 active:scale-95 active:opacity-80 transition-transform"
      onClick={() => {
        haptic.light();
        onClick();
      }}
    >
      <span className={cx('grid h-14 w-14 place-items-center rounded-2xl', TONES[tone])}>{icon}</span>
      <span className="line-clamp-2 px-0.5 text-center text-xs leading-tight text-ink">{label}</span>
    </button>
  );
}
