import { useLayoutEffect, type RefObject } from 'react';
import { IS_PHONE } from '../../lib/phone';
import { EASE_OUT, SPEED, reducedMotion } from './motion';

/**
 * Lets a thing fade out instead of vanishing. React removes it as usual, so its component is gone
 * at once: no keys, no clicks, no work, and nothing waits for the animation. The removed element
 * itself is then put back, unusable and out of the layout, for as long as it takes to leave.
 *
 * Parts inside marked `data-leave="pop"` move in their own way (a dialog's window inside its
 * backdrop). A phone keeps things as they were: they go at once.
 */
export type LeaveKind = 'fade' | 'menu' | 'pop' | 'rise';

const EXIT: Record<LeaveKind, Keyframe> = {
  fade: { opacity: 0 },
  menu: { opacity: 0, transform: 'scale(0.98)' },
  pop: { opacity: 0, transform: 'translateY(4px) scale(0.98)' },
  rise: { opacity: 0, transform: 'translateY(8px)' },
};

interface Options {
  /** Opening the same thing again while it leaves turns it round from where it is. */
  key?: string;
  ms?: number;
}

interface Look {
  opacity: string;
  transform: string;
}

interface Leaving {
  el: HTMLElement;
  key?: string;
  x: number;
  y: number;
  /** How each moving part looked when it was removed. */
  looks: Look[];
  /** On screen and fading, rather than removed in this very update. */
  placed: boolean;
  timer: number;
}

const leaving = new Set<Leaving>();

const movingParts = (el: HTMLElement) => [el, ...el.querySelectorAll<HTMLElement>('[data-leave]')];
const look = (el: HTMLElement): Look => {
  const { opacity, transform } = getComputedStyle(el);
  return { opacity, transform };
};

function drop(g: Leaving) {
  leaving.delete(g);
  window.clearTimeout(g.timer);
  if (g.placed) g.el.remove();
}

/** A thing that has just appeared: carry on from its own leaving self, if that is still there. */
function arrive(el: HTMLElement, key: string | undefined) {
  if (!leaving.size) return;
  const box = el.getBoundingClientRect();
  for (const g of leaving) {
    if (g.el === el) return drop(g); // only React's development double-mount
    if (!key || g.key !== key || Math.abs(g.x - box.left) > 8 || Math.abs(g.y - box.top) > 8) continue;
    const looks = g.placed ? movingParts(g.el).map(look) : g.looks;
    // One dialog replacing another: the backdrop stays as it is, the new window still enters.
    const parts = g.placed ? movingParts(el) : [el];
    drop(g);
    parts.forEach((p, i) => {
      const from = looks[i];
      if (!from) return;
      p.style.animation = 'none';
      if (!reducedMotion()) p.animate([{ ...from }, { opacity: 1, transform: 'none' }], { duration: SPEED.mid, easing: EASE_OUT });
    });
    return;
  }
}

function layerOf(el: HTMLElement): string {
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    const z = getComputedStyle(p).zIndex;
    if (z !== 'auto') return z;
  }
  return '';
}

/** Called just before React takes the element out. */
function leave(el: HTMLElement, kind: LeaveKind, { key, ms = SPEED.fast }: Options) {
  if (!el.isConnected || document.hidden) return;
  const box = el.getBoundingClientRect();
  const parts = movingParts(el);
  const size = { w: el.offsetWidth, h: el.offsetHeight, z: layerOf(el) };
  // An element taken out of the page forgets how far it was scrolled.
  const scrolled = [el, ...el.querySelectorAll<HTMLElement>('*')]
    .filter((n) => n.scrollTop || n.scrollLeft)
    .map((n) => ({ n, top: n.scrollTop, left: n.scrollLeft }));
  const g: Leaving = { el, key, x: box.left, y: box.top, looks: parts.map(look), placed: false, timer: 0 };
  leaving.add(g);

  // After React's update, before the screen is drawn.
  queueMicrotask(() => {
    if (!leaving.has(g)) return;
    if (el.isConnected) return void leaving.delete(g);
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    el.classList.add('leaving');
    Object.assign(el.style, {
      position: 'fixed',
      inset: 'auto',
      margin: '0',
      pointerEvents: 'none',
      zIndex: size.z,
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${size.w}px`,
      height: `${size.h}px`,
    });
    parts.forEach((p, i) => Object.assign(p.style, g.looks[i]));
    document.body.append(el);
    g.placed = true;
    // Where it lands depends on how far its entrance had got.
    const at = el.getBoundingClientRect();
    el.style.left = `${2 * box.left - at.left}px`;
    el.style.top = `${2 * box.top - at.top}px`;
    for (const s of scrolled) {
      s.n.scrollTop = s.top;
      s.n.scrollLeft = s.left;
    }
    const calm = reducedMotion();
    parts.forEach((p, i) => {
      const to = EXIT[i ? (p.dataset.leave as LeaveKind) : kind];
      p.animate([{ ...g.looks[i] }, calm ? { opacity: 0 } : { ...to }], { duration: ms, easing: EASE_OUT, fill: 'forwards' });
    });
    g.timer = window.setTimeout(() => drop(g), ms);
  });
}

export function useLeave(ref: RefObject<HTMLElement | null>, kind: LeaveKind, { key, ms }: Options = {}) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || IS_PHONE) return;
    arrive(el, key);
    return () => leave(el, kind, { key, ms });
  }, [ref, kind, key, ms]);
}
