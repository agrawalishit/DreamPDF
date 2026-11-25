/** The only speeds (ms) and the curve, for scripts. CSS has the same as tokens in index.css. */
export const SPEED = { fast: 90, mid: 160, slow: 260 } as const;
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
