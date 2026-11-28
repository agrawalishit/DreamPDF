/** The only speeds (ms) and the curve, for scripts. CSS has the same as tokens in index.css. */
export const SPEED = { fast: 90, mid: 160, slow: 260 } as const;
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The last thing pressed, by pointer or by Enter/Space on the focused control.
let press: { x: number; y: number; at: number } | null = null;
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pointerdown', (e) => void (press = { x: e.clientX, y: e.clientY, at: performance.now() }), true);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const r = (document.activeElement as HTMLElement | null)?.getBoundingClientRect();
      if (r?.width) press = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() };
    },
    true,
  );
}

/**
 * A window that has just opened grows from the control that was pressed for it (within the last
 * second), rather than from its own middle. Call from a layout effect, before it is drawn. A window
 * opened by a shortcut keeps its middle.
 */
export function growFromPress(el: HTMLElement) {
  if (!press || performance.now() - press.at > 1000) return;
  const r = el.getBoundingClientRect();
  el.style.transformOrigin = `${Math.round(press.x - r.left)}px ${Math.round(press.y - r.top)}px`;
}
