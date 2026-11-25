export type Side = 'top' | 'bottom' | 'left' | 'right';

interface Size {
  width: number;
  height: number;
}

/** Kept free at the window's edges. */
const EDGE = 8;
const clamp = (v: number, size: number, room: number) => Math.max(EDGE, Math.min(v, room - size - EDGE));

/** Beside `at`, never over it and never outside the window. Below, unless it is low on the screen. */
export function placeBeside(at: DOMRect, box: Size, gap: number, want?: Side): { left: number; top: number; side: Side } {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const room: Record<Side, number> = { top: at.top, bottom: H - at.bottom, left: at.left, right: W - at.right };
  const fits = (s: Side) => room[s] >= (s === 'top' || s === 'bottom' ? box.height : box.width) + gap + EDGE;
  const updown: Side[] = (at.top + at.bottom) / 2 > H * 0.6 ? ['top', 'bottom'] : ['bottom', 'top'];
  const order: Side[] = [...(want ? [want] : []), ...updown, 'right', 'left'];
  const side = order.find(fits) ?? updown[0]!;
  const midX = clamp((at.left + at.right - box.width) / 2, box.width, W);
  const midY = clamp((at.top + at.bottom - box.height) / 2, box.height, H);
  if (side === 'left') return { left: at.left - gap - box.width, top: midY, side };
  if (side === 'right') return { left: at.right + gap, top: midY, side };
  return { left: midX, top: side === 'top' ? at.top - gap - box.height : at.bottom + gap, side };
}

/** A menu under (or over) its button, lined up with one of its edges, or at a point. `origin` is the corner it grows from. */
export function placeMenu(at: DOMRect | { x: number; y: number }, box: Size, align: 'start' | 'end', gap = 6) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const point = !('width' in at);
  const r = point ? { left: at.x, right: at.x, top: at.y, bottom: at.y } : at;
  const g = point ? 0 : gap;
  const below = H - r.bottom - g - EDGE;
  const above = r.top - g - EDGE;
  const up = box.height > below && above > below;
  // At a point it may slide along; under a button it must not cover the button.
  const maxHeight = Math.max(120, point ? H - 2 * EDGE : up ? above : below);
  const height = Math.min(box.height, maxHeight);
  let right = align === 'end';
  if (!right && r.left + box.width > W - EDGE) right = true;
  else if (right && r.right - box.width < EDGE) right = false;
  return {
    left: clamp(right ? r.right - box.width : r.left, box.width, W),
    top: clamp(up ? r.top - g - height : r.bottom + g, height, H),
    maxHeight,
    origin: `${up ? 'bottom' : 'top'} ${right ? 'right' : 'left'}`,
  };
}
