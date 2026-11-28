import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { IS_PHONE } from '../../lib/phone';
import { EASE_OUT, SPEED, reducedMotion } from './motion';

/**
 * A side panel that slides in and out from its edge without laying the page out on every frame.
 * Its room in the layout changes once, at the start, and only its picture moves (a transform), so
 * the page beside it (the reader's pdf.js pages) is measured and drawn once, not 16 times.
 *
 * Put `ref` on the panel's content (inside a box that clips it). Returns `true` while the panel is
 * on its way out: its room is already gone, so keep drawing its content out of the layout
 * (`absolute`, against its edge, over the main card) and inert until it has slid away. Pressing
 * again mid-way turns it round from where it is. With reduced motion it only fades.
 *
 * `instant`: no movement for this change (a view switch, or a drag that already hid it).
 */
export function useSlide(ref: RefObject<HTMLElement | null>, open: boolean, from: 'left' | 'right', instant: boolean): boolean {
  const [was, setWas] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (was !== open) {
    setWas(open);
    setLeaving(!open && !instant && !IS_PHONE);
  }
  const anim = useRef<Animation | null>(null);
  // What the last slide was towards; nothing moves when the panel first appears.
  const seen = useRef(open);

  useLayoutEffect(() => {
    if (seen.current === open) return;
    seen.current = open;
    const el = ref.current;
    const running = anim.current;
    anim.current = null;
    if (!el || IS_PHONE || instant || document.hidden) {
      running?.cancel();
      setLeaving(false);
      return;
    }
    const calm = reducedMotion();
    const off: Keyframe = calm ? { opacity: 0 } : { transform: `translateX(${from === 'left' ? '-' : ''}100%)` };
    const on: Keyframe = calm ? { opacity: 1 } : { transform: 'none' };
    // Mid-way: carry on from where it is.
    let start: Keyframe = open ? off : on;
    if (running) {
      const now = getComputedStyle(el);
      start = calm ? { opacity: now.opacity } : { transform: now.transform === 'none' ? 'none' : now.transform };
      running.cancel();
    }
    // Leaving is quicker than coming.
    const duration = calm ? SPEED.fast : open ? SPEED.slow : SPEED.mid;
    const a = el.animate([start, open ? on : off], { duration, easing: EASE_OUT, fill: open ? 'none' : 'forwards' });
    anim.current = a;
    // A window that isn't drawn (hidden to the tray) runs no frames: end it on time anyway.
    const timer = window.setTimeout(() => a.playState === 'running' && a.finish(), duration + 50);
    a.finished.then(
      () => {
        window.clearTimeout(timer);
        if (anim.current !== a) return;
        anim.current = null;
        if (open) return;
        // The last frame stays until React has taken the content out (below).
        gone.current = a;
        setLeaving(false);
      },
      () => window.clearTimeout(timer),
    );
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const gone = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (leaving) return;
    gone.current?.cancel();
    gone.current = null;
  }, [leaving]);

  return leaving;
}
