import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IS_PHONE } from '../../lib/phone';
import { Kbd, cx } from '../ui';
import { SPEED } from './motion';
import { placeBeside, type Side } from './place';
import { keysOf, splitKeys } from './tip';
import { useLeave } from './useLeave';

/** How long the pointer rests first. */
const REST = 400;
/** Another one within this time opens at once. */
const WARM = 300;
const GAP = 8;

interface Shown {
  target: HTMLElement;
  name: string;
  keys?: string;
  line?: string;
  side?: Side;
  instant: boolean;
}

const squeeze = (s: string) => s.replace(/\s+/g, '');
const clipped = (el: HTMLElement) =>
  [el, ...el.querySelectorAll<HTMLElement>('*')].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible');

/** What to say about it, or null when there is nothing to add to what it already shows. */
function read(target: HTMLElement): Omit<Shown, 'instant'> | null {
  const d = target.dataset;
  // Its menu is open: that says more.
  if (!d.tip || target.getAttribute('aria-expanded') === 'true') return null;
  const { name, keys: inName } = splitKeys(d.tip);
  const keys = d.tipKeys ? keysOf(d.tipKeys) : inName;
  const off = target.matches(':disabled, [aria-disabled="true"]');
  const line = (off && d.tipWhy) || d.tipMore;
  if (!keys && !line && squeeze(target.innerText ?? '') === squeeze(name) && !clipped(target)) return null;
  return { target, name, keys, line, side: d.tipSide as Side | undefined };
}

/** Hover text for the whole app: one set of listeners, one bubble. Mounted once. */
export function TooltipLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (IS_PHONE) return;
    /** What the pointer is on, also after its hover text was closed by a press. */
    let over: HTMLElement | null = null;
    let open: HTMLElement | null = null;
    let byKeyboard = false;
    let timer = 0;
    let closedAt = -Infinity;
    let movedByKeyAt = -Infinity;
    let rest = { x: 0, y: 0 };

    const cancel = () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', onMove, true);
    };
    const close = () => {
      cancel();
      if (!open) return;
      open = null;
      byKeyboard = false;
      closedAt = performance.now();
      setShown(null);
    };
    const show = (target: HTMLElement, instant: boolean) => {
      cancel();
      const what = target.isConnected ? read(target) : null;
      if (!what) return close();
      open = target;
      byKeyboard = false;
      setShown({ ...what, instant });
    };
    const wait = (target: HTMLElement) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(target, false), REST);
    };
    // "Rest": the time starts again while the pointer is still travelling.
    function onMove(e: PointerEvent) {
      if (Math.hypot(e.clientX - rest.x, e.clientY - rest.y) < 3) return;
      rest = { x: e.clientX, y: e.clientY };
      if (over) wait(over);
    }
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !(e.target instanceof Element)) return;
      if (bubble.current?.contains(e.target)) return;
      const target = e.target.closest<HTMLElement>('[data-tip]');
      if (target === over) return;
      over = target;
      if (!target || e.buttons) return close();
      if (target === open) return;
      if (open || performance.now() - closedAt < WARM) return show(target, true);
      cancel();
      rest = { x: e.clientX, y: e.clientY };
      wait(target);
      window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    };
    const onOut = (e: PointerEvent) => {
      if (e.relatedTarget) return;
      over = null;
      close();
    };
    // The press was the answer: nothing opens until the pointer comes back.
    const onDown = () => {
      close();
      closedAt = -Infinity;
    };
    const onFocus = (e: FocusEvent) => {
      // Only when the keyboard moved it there, not when a closing menu gives it back.
      if (!(e.target instanceof Element) || performance.now() - movedByKeyAt > 60 || !e.target.matches(':focus-visible')) return;
      if (!(e.target instanceof HTMLElement) || !e.target.dataset.tip) return close();
      show(e.target, true);
      byKeyboard = open === e.target;
    };
    const onBlur = () => byKeyboard && close();
    const onKey = (e: KeyboardEvent) => {
      if (/^(Tab|Arrow|Home|End)/.test(e.key)) movedByKeyAt = performance.now();
      if (!/^(Tab|Shift|Control|Alt|Meta)$/.test(e.key)) close();
    };
    const onScroll = (e: Event) => {
      if (open && e.target instanceof Node && e.target.contains(open)) close();
    };

    const on = { capture: true, passive: true } as const;
    window.addEventListener('pointerover', onOver, on);
    window.addEventListener('pointerout', onOut, on);
    window.addEventListener('pointerdown', onDown, on);
    window.addEventListener('focusin', onFocus, on);
    window.addEventListener('focusout', onBlur, on);
    window.addEventListener('keydown', onKey, on);
    window.addEventListener('scroll', onScroll, on);
    window.addEventListener('wheel', close, on);
    window.addEventListener('blur', close);
    return () => {
      close();
      window.removeEventListener('pointerover', onOver, on);
      window.removeEventListener('pointerout', onOut, on);
      window.removeEventListener('pointerdown', onDown, on);
      window.removeEventListener('focusin', onFocus, on);
      window.removeEventListener('focusout', onBlur, on);
      window.removeEventListener('keydown', onKey, on);
      window.removeEventListener('scroll', onScroll, on);
      window.removeEventListener('wheel', close, on);
      window.removeEventListener('blur', close);
    };
  }, []);

  return shown ? createPortal(<Bubble shown={shown} bubble={bubble} />, document.body) : null;
}

const ID = 'dreampdf-tip';

function Bubble({ shown, bubble }: { shown: Shown; bubble: RefObject<HTMLDivElement | null> }) {
  const { target, name, keys, line, instant } = shown;
  useLeave(bubble, 'fade');

  useLayoutEffect(() => {
    const el = bubble.current!;
    const at = placeBeside(target.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, GAP, shown.side);
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
    el.dataset.side = at.side;
  }, [shown, target, bubble]);

  // Read out with the button, when it says more than the button's own name.
  const says = !!(keys || line || target.getAttribute('aria-label') !== name);
  useEffect(() => {
    if (!says) return;
    const was = target.getAttribute('aria-describedby');
    target.setAttribute('aria-describedby', was ? `${was} ${ID}` : ID);
    return () => {
      if (was) target.setAttribute('aria-describedby', was);
      else target.removeAttribute('aria-describedby');
    };
  }, [target, says]);

  return (
    <div
      ref={bubble}
      id={ID}
      role="tooltip"
      // The unseen edge (`tip` in index.css) bridges the gap, so the pointer can move onto it.
      className={cx(
        'tip fixed top-0 left-0 z-[70] w-max max-w-72 rounded-md border border-line-strong bg-elevated px-2 py-1.5 text-xs text-ink shadow-lg shadow-black/20',
        !instant && 'anim-fade',
      )}
      style={{ animationDuration: `${SPEED.fast}ms` }}
    >
      <div className="flex items-center gap-2 leading-5">
        <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
        {keys && <Kbd>{keys}</Kbd>}
      </div>
      {line && <p className="text-ink-muted">{line}</p>}
    </div>
  );
}
