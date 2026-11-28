import { useLayoutEffect, useRef, type RefObject } from 'react';
import { IS_PHONE } from '../../lib/phone';
import { EASE_OUT, SPEED, reducedMotion } from './motion';

const rectsOf = (list: HTMLElement, attr: string) =>
  new Map([...list.querySelectorAll<HTMLElement>(`[${attr}]`)].map((el) => [el.getAttribute(attr)!, el.getBoundingClientRect()]));

/**
 * A row or column of tabs when one opens or closes: the new one grows in (from 0.96), and the others
 * slide to their new places instead of jumping, so closing a tab closes its gap. Only transforms
 * and opacity move; the list is laid out once. (The closed tab itself fades with `useLeave`.)
 *
 * Items are the elements inside `list` carrying `attr` (its value is the item's id). A reorder
 * moves nothing here: dragging already moved them. With reduced motion a new tab only fades.
 */
export function useListMotion(list: RefObject<HTMLElement | null>, ids: string[], attr: string, axis: 'x' | 'y') {
  const key = ids.join('\n');
  const shown = useRef<string | null>(null);
  const before = useRef<Map<string, DOMRect> | null>(null);
  // While rendering a changed list the screen still shows the old one: note where each item is.
  // Read only when the items change, so ordinary updates measure nothing.
  if (shown.current !== null && shown.current !== key && !before.current && list.current) before.current = rectsOf(list.current, attr);

  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = key;
    const from = before.current;
    before.current = null;
    const el = list.current;
    if (was === null || !from || !el || IS_PHONE || document.hidden) return;
    const old = new Set(was.split('\n'));
    if (old.size === ids.length && ids.every((id) => old.has(id))) return;
    const calm = reducedMotion();
    for (const item of el.querySelectorAll<HTMLElement>(`[${attr}]`)) {
      const at = from.get(item.getAttribute(attr)!);
      if (!at) {
        item.animate(calm ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], {
          duration: calm ? SPEED.fast : SPEED.mid,
          easing: EASE_OUT,
        });
        continue;
      }
      if (calm) continue;
      const now = item.getBoundingClientRect();
      const d = axis === 'x' ? at.left - now.left : at.top - now.top;
      if (Math.abs(d) < 0.5) continue;
      item.animate([{ transform: `translate${axis === 'x' ? 'X' : 'Y'}(${d}px)` }, { transform: 'none' }], { duration: SPEED.mid, easing: EASE_OUT });
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
