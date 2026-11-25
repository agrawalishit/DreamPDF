import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { IS_PHONE } from '../lib/phone';
import { useLeave } from './parts/useLeave';
import { cx } from './ui';

/** A small panel under its button (in a `relative` parent). Stays inside the window, and fades as it goes. */
export function Popover({ className, ...props }: ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref, 'menu', { key: 'popover' });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || IS_PHONE) return;
    // Placed by layout, not as it grows: the entrance is a transform. Panels beside the page cover it too.
    const left = el.offsetParent!.getBoundingClientRect().left;
    const edge = Math.min(window.innerWidth, el.closest('main')?.getBoundingClientRect().right ?? Infinity) - 8;
    const over = left + el.offsetWidth - edge;
    if (over > 0) el.style.marginLeft = `${-over}px`;
  }, []);
  return (
    <div
      ref={ref}
      {...props}
      className={cx('anim-menu absolute top-full left-0 z-30 mt-1.5 rounded-xl border border-line bg-elevated shadow-xl shadow-black/20', className)}
    />
  );
}
