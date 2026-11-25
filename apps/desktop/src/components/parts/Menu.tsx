import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Button, MenuList, type ButtonProps, type MenuItem } from '../ui';
import { useLayer } from './layers';
import { placeMenu } from './place';

type Items = (MenuItem | 'sep')[];

/**
 * A menu under its button, or at a point (right-click). Stays inside the window, scrolls when it
 * is too long, and grows from the corner nearest to what opened it.
 */
export function Menu({
  at,
  items,
  onClose,
  align = 'start',
  label,
  focusFirst,
}: {
  at: RefObject<HTMLElement | null> | { x: number; y: number };
  items: Items;
  onClose: () => void;
  /** Which edge of the button it lines up with. */
  align?: 'start' | 'end';
  label?: string;
  /** Opened by the keyboard: start on the first row. */
  focusFirst?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeMenu> | null>(null);
  useLayer(true, onClose);
  const button = 'current' in at ? at : null;

  useLayoutEffect(() => {
    const list = wrap.current!.firstElementChild as HTMLElement;
    const where = 'current' in at ? at.current!.getBoundingClientRect() : at;
    setPlace(placeMenu(where, { width: list.offsetWidth, height: list.scrollHeight + 2 }, align));
    // Placed once, when it opens: it shouldn't move under the pointer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !button?.current?.contains(t)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose, button]);

  // React passes a portal's events on to the parts it was opened from: they must not see them.
  const keep = (e: { stopPropagation(): void }) => e.stopPropagation();
  return createPortal(
    <div
      ref={wrap}
      className="fixed z-50"
      // Unseen until placed, but not `visibility: hidden`, which couldn't take the focus.
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, opacity: 0 }}
      onPointerDown={keep}
      onPointerMove={keep}
      onPointerUp={keep}
      onClick={keep}
      onDoubleClick={keep}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <MenuList
        items={items}
        onClose={onClose}
        label={label}
        focusFirst={focusFirst}
        className=""
        style={{ maxHeight: place?.maxHeight, maxWidth: 'calc(100vw - 16px)', '--origin': place?.origin } as CSSProperties}
      />
    </div>,
    document.body,
  );
}

/** A button with a menu. Enter, Space or Down opens it. */
export function MenuButton({
  items,
  align,
  menuLabel,
  ...props
}: Omit<ButtonProps, 'onClick'> & {
  items: Items | (() => Items);
  align?: 'start' | 'end';
  /** What the menu is called, when the button's own name isn't it. */
  menuLabel?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<'mouse' | 'keyboard' | null>(null);
  const close = useCallback(() => setOpen(null), []);
  return (
    <>
      <Button
        {...props}
        ref={ref}
        pressed={props.pressed ?? (open ? true : undefined)}
        aria-haspopup="menu"
        aria-expanded={!!open}
        // A click without a press behind it comes from the keyboard.
        onClick={(e) => setOpen(open ? null : e.detail === 0 ? 'keyboard' : 'mouse')}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || open) return;
          e.preventDefault();
          e.stopPropagation();
          setOpen('keyboard');
        }}
      />
      {open && (
        <Menu
          at={ref}
          align={align}
          items={typeof items === 'function' ? items() : items}
          onClose={close}
          label={menuLabel ?? props['aria-label'] ?? props.tip}
          focusFirst={open === 'keyboard'}
        />
      )}
    </>
  );
}
