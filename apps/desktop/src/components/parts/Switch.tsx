import { useId, type ReactNode } from 'react';
import { cx } from '../ui';
import { tip } from './tip';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Why it can't be changed now (hover text). */
  why?: string;
}

/** On or off, at once. For a choice between named things use `Segmented`. */
export function Switch({ checked, onChange, disabled, why, label, id, describedBy }: SwitchProps & { label?: string; id?: string; describedBy?: string }) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      {...tip(disabled ? why : undefined)}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-fast',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:opacity-45',
        checked ? 'border-accent-600 bg-accent-600 enabled:hover:bg-accent-700' : 'border-ink-faint bg-canvas enabled:hover:bg-tile',
      )}
    >
      <span
        aria-hidden
        className={cx(
          'absolute top-[3px] left-[3px] size-4 rounded-full transition-[transform,background-color] duration-mid ease-out',
          checked ? 'translate-x-5 bg-white' : 'bg-ink-faint',
        )}
      />
    </button>
  );
}

/** A setting: its words on the left, the switch on the right, and the whole row presses it. */
export function SwitchRow({ label, hint, ...props }: SwitchProps & { label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-9 items-center justify-between gap-4 py-1">
      <span className="min-w-0">
        <span className={cx('block text-[13px] font-medium', props.disabled ? 'text-ink-faint' : 'text-ink')}>{label}</span>
        {hint && (
          <span id={`${id}-hint`} className="block text-xs leading-relaxed text-ink-muted">
            {hint}
          </span>
        )}
      </span>
      <Switch {...props} id={id} describedBy={hint ? `${id}-hint` : undefined} />
    </label>
  );
}
