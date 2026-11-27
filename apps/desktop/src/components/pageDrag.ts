import { clonePages } from '@dreampdf/engine';
import { getActiveDoc, useStore } from '../store';
import { gridMotion } from './gridMotion';
import { haptic } from '../lib/haptics';
import { usePhone } from '../lib/phone';

/**
 * Custom page dragging (instead of a sortable list) so that:
 *  - the dragged page stays visible, faded, where it was picked up,
 *  - other pages don't shift; a line shows where it will land,
 *  - hovering a document tab in the sidebar opens it, and dropping there copies pages in.
 */

const START_DISTANCE = 6;
/** A finger holds a page this long to pick it up; moving first scrolls instead. */
const HOLD_MS = 280;
const HOLD_SLOP = 8;
const TAB_HOVER_MS = 550;
const EDGE = 64; // px from the grid edge where auto-scroll kicks in

let suppressClick = false;
/** True right after a drag ends, so the click that follows doesn't change the selection. */
export const consumeDragClick = () => {
  const v = suppressClick;
  suppressClick = false;
  return v;
};

const grid = () => document.querySelector<HTMLElement>('[data-page-grid]');
const scroller = () => document.querySelector<HTMLElement>('[data-page-scroller]');

/** Index in the active document where something dropped at (x, y) would go, or null if not over the grid. */
export function insertionIndexAt(x: number, y: number): number | null {
  const sc = scroller();
  const g = grid();
  if (!sc || !g) return null;
  const box = sc.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  const cards = [...g.querySelectorAll<HTMLElement>('[data-page-id]')];
  if (cards.length === 0) return 0;
  const rects = cards.map((c) => c.getBoundingClientRect());

  // Group into rows by top edge.
  const rows: number[][] = [];
  rects.forEach((r, i) => {
    const row = rows.find((ix) => Math.abs(rects[ix[0]!]!.top - r.top) < 4);
    if (row) row.push(i);
    else rows.push([i]);
  });
  let row = rows.find((ix) => y <= rects[ix[0]!]!.bottom + 6) ?? rows.at(-1)!;
  if (y < rects[rows[0]![0]!]!.top) row = rows[0]!;
  for (const i of row) {
    const r = rects[i]!;
    if (x < r.left + r.width / 2) return i;
  }
  return row.at(-1)! + 1;
}

export function beginPageDrag(e: React.PointerEvent, pageId: string) {
  if (e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey) return;
  if (e.pointerType === 'touch') return beginTouchDrag(e, pageId);
  const startX = e.clientX;
  const startY = e.clientY;
  let started = false;
  let hoverTimer = 0;
  let hoverTarget: string | null = null;
  let raf = 0;
  let last = { x: startX, y: startY };

  const store = useStore.getState;

  const start = () => {
    started = true;
    const s = store();
    if (!s.selected.has(pageId)) s.select(pageId, 'single');
    const doc = getActiveDoc();
    if (!doc) return;
    const sel = store().selected;
    s.setDrag({
      fromDocId: doc.id,
      pageIds: doc.pages.filter((p) => sel.has(p.id)).map((p) => p.id),
      x: startX,
      y: startY,
      insertAt: null,
      overDocId: null,
    });
    document.body.style.cursor = 'grabbing';
    autoScroll();
  };

  const update = (x: number, y: number) => {
    last = { x, y };
    const drag = store().drag;
    if (!drag) return;
    const el = document.elementFromPoint(x, y);
    const tab = el?.closest<HTMLElement>('[data-doc-id]');
    const overDocId = tab?.dataset.docId ?? null;

    // Hovering another document's tab opens it, so the drop can land anywhere inside.
    if (overDocId !== hoverTarget) {
      clearTimeout(hoverTimer);
      hoverTarget = overDocId;
      if (overDocId && overDocId !== store().activeId) {
        hoverTimer = window.setTimeout(() => {
          const s = store();
          if (s.drag && hoverTarget === overDocId) {
            s.activate(overDocId);
            const d = s.docs.find((x) => x.id === overDocId);
            if (d?.view !== 'pages') s.setView('pages');
          }
        }, TAB_HOVER_MS);
      }
    }
    store().setDrag({ ...drag, x, y, overDocId, insertAt: overDocId ? null : insertionIndexAt(x, y) });
  };

  const autoScroll = () => {
    const sc = scroller();
    const drag = store().drag;
    if (!drag) return;
    if (sc) {
      const r = sc.getBoundingClientRect();
      const inX = last.x >= r.left && last.x <= r.right;
      let dy = 0;
      if (inX && last.y < r.top + EDGE) dy = -Math.ceil(((r.top + EDGE - last.y) / EDGE) * 18);
      else if (inX && last.y > r.bottom - EDGE) dy = Math.ceil(((last.y - (r.bottom - EDGE)) / EDGE) * 18);
      if (dy) {
        sc.scrollTop += dy;
        update(last.x, last.y);
      }
    }
    raf = requestAnimationFrame(autoScroll);
  };

  const finish = (drop: boolean) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey, true);
    clearTimeout(hoverTimer);
    cancelAnimationFrame(raf);
    document.body.style.cursor = '';
    if (!started) return;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    const drag = store().drag;
    store().setDrag(null);
    if (drop && drag) complete(drag, true);
  };

  const onMove = (ev: PointerEvent) => {
    if (!started) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < START_DISTANCE) return;
      start();
    }
    update(ev.clientX, ev.clientY);
  };
  const onUp = () => finish(true);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('keydown', onKey, true);
}

/** Apply a finished drag: reorder within the document, or copy into another one. */
function complete(drag: NonNullable<ReturnType<typeof useStore.getState>['drag']>, land = false) {
  const s = useStore.getState();
  const from = s.docs.find((d) => d.id === drag.fromDocId);
  if (!from) return;
  const ids = new Set(drag.pageIds);
  const moving = from.pages.filter((p) => ids.has(p.id));
  if (moving.length === 0) return;

  // Dropped on a tab: copy to the end of that document.
  if (drag.overDocId) {
    if (drag.overDocId === drag.fromDocId) return;
    const target = s.docs.find((d) => d.id === drag.overDocId);
    s.insertInto(drag.overDocId, clonePages(moving), null);
    s.toast('success', `Copied ${moving.length} page${moving.length === 1 ? '' : 's'} to ${target?.name}`);
    return;
  }
  if (drag.insertAt === null) return;

  const active = getActiveDoc();
  if (!active) return;
  if (active.id === drag.fromDocId) {
    // Reorder: insert before the first non-moving page at/after the target.
    if (land) gridMotion.dropped = { x: drag.x, y: drag.y, ids };
    const list = active.pages;
    let i = drag.insertAt;
    while (i < list.length && ids.has(list[i]!.id)) i++;
    s.move(ids, list[i]?.id ?? null);
  } else {
    // Different document: copy (the original stays where it was).
    const copies = clonePages(moving);
    if (land) gridMotion.dropped = { x: drag.x, y: drag.y, ids: new Set(copies.map((p) => p.id)) };
    s.insert(copies, drag.insertAt);
    s.toast('success', `Copied ${moving.length} page${moving.length === 1 ? '' : 's'} from ${from.name}`);
  }
}

/**
 * A finger: hold the page to pick it up (moving before that scrolls), then it follows the
 * finger as a small page, the grid scrolls near its top and bottom edges, and lifting drops it.
 */
function beginTouchDrag(e: React.PointerEvent, pageId: string) {
  const id = e.pointerId;
  const startX = e.clientX;
  const startY = e.clientY;
  let last = { x: startX, y: startY };
  let started = false;
  let raf = 0;
  let prevTime = 0;
  const store = useStore.getState;

  const hold = window.setTimeout(() => {
    started = true;
    const s = store();
    if (!s.selected.has(pageId)) s.select(pageId, 'single');
    const doc = getActiveDoc();
    if (!doc) return finish(false);
    const sel = store().selected;
    s.setDrag({
      fromDocId: doc.id,
      pageIds: doc.pages.filter((p) => sel.has(p.id)).map((p) => p.id),
      x: last.x,
      y: last.y,
      insertAt: insertionIndexAt(last.x, last.y),
      overDocId: null,
    });
    haptic.medium();
    raf = requestAnimationFrame(autoScroll);
  }, HOLD_MS);

  const update = () => {
    const drag = store().drag;
    if (drag) store().setDrag({ ...drag, x: last.x, y: last.y, insertAt: insertionIndexAt(last.x, last.y) });
  };

  // Scroll speed grows the deeper the finger goes into the edge band, past the edge too.
  const autoScroll = (time: number) => {
    const sc = scroller();
    const dt = prevTime ? Math.min(48, time - prevTime) : 16;
    prevTime = time;
    if (sc && store().drag) {
      const r = sc.getBoundingClientRect();
      const band = Math.min(110, r.height / 4);
      let depth = 0;
      if (last.y < r.top + band) depth = -(r.top + band - last.y) / band;
      else if (last.y > r.bottom - band) depth = (last.y - (r.bottom - band)) / band;
      depth = Math.max(-1.5, Math.min(1.5, depth));
      if (depth) {
        const before = sc.scrollTop;
        sc.scrollTop += depth * Math.abs(depth) * 1.1 * dt; // px per ms, eased in
        if (sc.scrollTop !== before) update();
      }
    }
    raf = requestAnimationFrame(autoScroll);
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    last = { x: ev.clientX, y: ev.clientY };
    if (!started) {
      // Moved before the hold: it's a scroll, let the phone have it.
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > HOLD_SLOP) finish(false);
      return;
    }
    update();
  };
  // Once a page is held, the finger moves it rather than the grid.
  const onTouchMove = (ev: TouchEvent) => {
    if (started) ev.preventDefault();
  };
  const onUp = (ev: PointerEvent) => ev.pointerId === id && finish(true);
  const onCancel = (ev: PointerEvent) => ev.pointerId === id && finish(false);

  function finish(drop: boolean) {
    clearTimeout(hold);
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('touchmove', onTouchMove);
    if (!started) return;
    started = false;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    const drag = store().drag;
    store().setDrag(null);
    if (drop && drag) {
      complete(drag);
      haptic.light();
    }
    if (!usePhone.getState().selecting) store().clearSelection();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('touchmove', onTouchMove, { passive: false });
}
