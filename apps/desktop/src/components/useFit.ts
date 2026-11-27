import { useLayoutEffect, useRef, useState } from 'react';

/**
 * How much a toolbar has to give up to fit: 0 = nothing, up to `levels - 1`. Put the ref on the bar
 * and `data-room` on its stretching gap; nothing else in it may stretch or shrink. Each level is
 * drawn once to see what it needs (in a layout effect, so nothing flickers) and remembered, so
 * resizing the window afterwards measures nothing. `key` is whatever changes what the bar holds.
 */
export function useFit(levels: number, key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const needs = useRef<{ key: string; widths: (number | undefined)[] }>({ key, widths: [] });
  const [width, setWidth] = useState(0);
  const [level, setLevel] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !width) return;
    if (needs.current.key !== key) needs.current = { key, widths: [] };
    const { widths } = needs.current;
    const room = el.querySelector<HTMLElement>(':scope > [data-room]');
    const last = el.lastElementChild;
    if (last && room) {
      const used = last.getBoundingClientRect().right - el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingRight);
      widths[level] = Math.ceil(used - room.offsetWidth + (parseFloat(getComputedStyle(room).minWidth) || 0));
    }
    // The first level that is known to fit, or isn't known yet.
    let next = 0;
    while (next < levels - 1 && (widths[next] ?? 0) > width) next++;
    if (next !== level) setLevel(next);
  }, [width, level, levels, key]);

  return { ref, level: Math.min(level, levels - 1) };
}
