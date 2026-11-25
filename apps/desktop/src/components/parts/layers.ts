import { useEffect, useRef, useState, type RefObject } from 'react';
import { IS_PHONE } from '../../lib/phone';

/**
 * What is on top: menus, popovers, dialogs and questions. Esc closes only the newest, Tab stays
 * inside it if it's a window, Enter presses its main button. One pair of listeners for the app.
 */
interface Layer {
  close(): void;
  /** Windows only: where the keyboard stays. */
  root?: () => HTMLElement | null;
}

const layers: Layer[] = [];

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || t.tagName === 'TEXTAREA' || (t instanceof HTMLInputElement && !/^(checkbox|radio|range|button|color|file)$/.test(t.type)));

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** What Tab can reach inside, in order. */
const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);

function escape(e: KeyboardEvent) {
  const top = layers.at(-1);
  if (!top) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  top.close();
}

function keepInside(e: KeyboardEvent) {
  const root = layers.findLast((l) => l.root)?.root?.();
  if (!root) return;
  const list = focusables(root);
  const at = document.activeElement;
  // A menu opened from the window closes itself on Tab.
  if (at instanceof Element && at.closest('[role="menu"]') && !root.contains(at)) return;
  const first = list[0];
  const last = list.at(-1);
  if (!first || !last) {
    e.preventDefault();
    root.focus();
  } else if (!root.contains(at) || (at === root && e.shiftKey) || at === (e.shiftKey ? first : last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

/** Enter presses the main button, from the window itself or a field with nothing better to do. */
function mainButton(e: KeyboardEvent) {
  const root = layers.at(-1)?.root?.();
  if (!root || e.repeat || e.defaultPrevented || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
  const t = e.target;
  const onField = t instanceof HTMLInputElement && root.contains(t) && !/^(button|submit|color|file)$/.test(t.type);
  if (t !== document.body && t !== root && !onField) return;
  const main = root.querySelector<HTMLButtonElement>('[data-main]');
  if (!main || main.disabled) return;
  e.preventDefault();
  main.click();
}

if (!IS_PHONE) {
  // Before anything else in the app, except that a field may want Esc for itself first.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !typing(e.target)) escape(e);
      else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) keepInside(e);
    },
    true,
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') escape(e);
    else if (e.key === 'Enter') mainButton(e);
  });
}

/** While `on`, this is the top layer: Esc calls `close`. */
export function useLayer(on: boolean, close: () => void, root?: RefObject<HTMLElement | null>) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!on) return;
    const layer: Layer = { close: () => latest.current(), root: root && (() => root.current) };
    layers.push(layer);
    return () => void layers.splice(layers.indexOf(layer), 1);
  }, [on, root]);
}

/** Where the focus goes back to when a window or menu closes, also through one it replaced. */
const returnTo = new WeakMap<Element, Element | null>();

/**
 * Takes the keyboard into a window or menu when it opens and gives it back when it closes.
 * `first` is what to focus, else a field that asked for it (autoFocus), else the thing itself.
 */
export function useFocusInside(ref: RefObject<HTMLElement | null>, first?: () => HTMLElement | null | undefined) {
  // Read while rendering: by the time effects run, autoFocus has moved it.
  const [before] = useState(() => document.activeElement);
  const latest = useRef(first);
  latest.current = first;
  useEffect(() => {
    const el = ref.current;
    if (!el || IS_PHONE) return;
    el.setAttribute('data-focus-scope', '');
    returnTo.set(el, before);
    if (!el.contains(document.activeElement)) (latest.current?.() ?? el).focus({ preventScroll: true });
    return () => {
      queueMicrotask(() => {
        if (el.isConnected && !el.inert) return; // React's development double-mount
        if (document.activeElement && document.activeElement !== document.body) return;
        let t: Element | null | undefined = before;
        while (t && (!t.isConnected || t.closest('.leaving'))) {
          const scope: Element | null = t.closest('[data-focus-scope]');
          t = scope ? returnTo.get(scope) : null;
        }
        if (t instanceof HTMLElement && t !== document.body) t.focus({ preventScroll: true });
      });
    };
  }, [ref, before]);
}
