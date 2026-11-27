import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { comboOf, isFree, isTyping, matches, pressesControl } from '../lib/shortcuts';
import { useStore } from '../store';
import { cx } from './ui';

/**
 * Space in the reader: pressed and let go, it scrolls a screen (Shift+Space goes up). Held, the
 * mouse drags the page whatever the tool is, through a sheet over the reader, so the tool
 * underneath never notices; letting go brings it back.
 */
export function SpacePan({ scroller, docId }: { scroller: RefObject<HTMLDivElement | null>; docId: string }) {
  const [held, setHeld] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  /** This press of Space moved the page, so letting go doesn't scroll. */
  const used = useRef(false);

  useEffect(() => {
    let down = false;
    const end = () => {
      down = false;
      setHeld(false);
    };
    const onDown = (e: KeyboardEvent) => {
      const c = comboOf(e);
      if (c !== 'Space' && c !== 'Shift+Space') return;
      const s = useStore.getState();
      if (s.dialog || s.busy || s.drag || s.place === 'home' || isTyping(e.target) || pressesControl(e)) return;
      const mine = matches(c, 'screenDown') || matches(c, 'screenUp');
      if (!mine && !isFree('Space', 'reader')) return; // someone gave Space to another action
      e.preventDefault();
      if (e.repeat || down) return;
      down = true;
      used.current = false;
      setHeld(true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !down) return;
      end();
      e.preventDefault(); // a button that was clicked before would press itself again
      const el = scroller.current;
      const s = useStore.getState();
      if (!el || used.current || s.activeId !== docId || s.dialog || s.busy) return;
      const c = e.shiftKey ? 'Shift+Space' : 'Space';
      const by = matches(c, 'screenDown') ? 1 : matches(c, 'screenUp') ? -1 : 0;
      el.scrollTop += by * el.clientHeight * 0.9;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', end);
    };
  }, [scroller, docId]);

  if (!held && !dragging) return null;
  const stop = () => {
    pan.current = null;
    setDragging(false);
  };
  return (
    <div
      // A press here doesn't close the selected mark or the bar over text.
      data-mark-ui
      className={cx('absolute inset-0 z-30', dragging ? 'cursor-grabbing' : 'cursor-grab')}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        const el = scroller.current;
        if (e.button !== 0 || !el) return;
        e.preventDefault();
        e.stopPropagation();
        used.current = true;
        pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const [p, el] = [pan.current, scroller.current];
        if (!p || !el) return;
        el.scrollLeft = p.left - (e.clientX - p.x);
        el.scrollTop = p.top - (e.clientY - p.y);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onWheel={(e) => {
        used.current = true;
        if (!e.ctrlKey) scroller.current?.scrollBy(e.deltaX, e.deltaY);
      }}
    />
  );
}
