import { useCallback, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useStore, type Doc, type SplitSide } from '../store';
import { ChevronDownIcon, SwapIcon, XIcon } from './icons';
import { ReadView } from './ReadView';
import { IconButton, MenuList, MiddleTruncate, cx, useDismiss } from './ui';
import { tip } from './parts/tip';

const MIN_RATIO = 0.2;

/** Which file a side shows, chosen from the open files. */
function FilePicker({ doc, side }: { doc: Doc; side: SplitSide }) {
  const docs = useStore((s) => s.docs);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      <button
        type="button"
        aria-expanded={open}
        {...tip(`Change the file on the ${side}`)}
        onClick={() => setOpen((o) => !o)}
        className="flex h-7 max-w-full items-center gap-1 rounded-md px-1.5 text-xs font-medium text-ink hover:bg-hover"
      >
        <MiddleTruncate text={doc.name} title={doc.path ?? doc.name} />
        {doc.dirty && <span className="shrink-0 text-status">edited</span>}
        <ChevronDownIcon width={14} height={14} className="shrink-0 text-ink-muted" />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-30 mt-1">
          <MenuList
            onClose={close}
            items={docs.map((d) => ({ label: d.name, onSelect: () => useStore.getState().openSplit(d.id, side) }))}
          />
        </div>
      )}
    </div>
  );
}

function Pane({ doc, side, grow }: { doc: Doc; side: SplitSide; grow: number }) {
  const active = useStore((s) => s.activeId === doc.id);
  const { closeSplit, activate } = useStore.getState();
  return (
    <section
      aria-label={`${side} file`}
      className="flex min-w-0 flex-col"
      style={{ flex: `${grow} 1 0`, order: side === 'left' ? 0 : 2 }}
      // Whatever is pressed next acts on this file, so it has to be active first.
      onPointerDownCapture={() => activate(doc.id)}
    >
      <header className={cx('flex h-9 shrink-0 items-center gap-0.5 border-t-2 border-b border-b-line bg-panel px-1.5', active ? 'border-t-accent-500' : 'border-t-transparent')}>
        <FilePicker doc={doc} side={side} />
        <IconButton label="Close split screen" className="h-7 w-7" onClick={closeSplit}>
          <XIcon width={14} height={14} />
        </IconButton>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-sunken">
        {doc.pages.length > 0 ? <ReadView doc={doc} /> : <p className="p-6 text-center text-xs text-ink-faint">This file has no pages.</p>}
      </div>
    </section>
  );
}

/** The side of the main area at a spot on screen, or null when it's elsewhere. */
export function splitSideAt(x: number, y: number): SplitSide | null {
  const r = document.querySelector('[data-split-drop]')?.getBoundingClientRect();
  if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const ratio = useStore.getState().split?.ratio ?? 0.5;
  return x < r.left + r.width * ratio ? 'left' : 'right';
}

/** Whether dragging this file onto the main area can make a split screen. */
export const canSplitWith = (docId: string) => {
  const s = useStore.getState();
  return s.docs.length > 1 && (!!s.split || docId !== s.activeId);
};

/** While a file's tab (side or top) is dragged out: where it would land, over the main area. */
export function SplitDropPreview() {
  const drag = useStore((s) => s.tabDrag);
  const ratio = useStore((s) => s.split?.ratio ?? 0.5);
  const dragged = useStore((s) => s.docs.find((d) => d.id === s.tabDrag?.docId));
  if (!drag || !dragged || !canSplitWith(drag.docId)) return null;
  const side = splitSideAt(drag.x, drag.y);
  if (!side) return null;
  const left = `${ratio * 100}%`;
  const right = `${(1 - ratio) * 100}%`;
  return (
    <>
      <div className="pointer-events-none absolute inset-0 z-30 bg-black/30" />
      <div
        className="pointer-events-none absolute inset-y-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-accent-500 bg-accent-500/20 transition-[left,right] duration-fast"
        style={side === 'left' ? { left: 8, right: `calc(${right} + 4px)` } : { left: `calc(${left} + 4px)`, right: 8 }}
      >
        <span className="max-w-[80%] truncate rounded-lg bg-accent-600 px-3 py-1.5 text-[13px] font-medium text-white shadow-lg">{dragged.name}</span>
      </div>
      {createPortal(
        <div className="pointer-events-none fixed top-0 left-0 z-[60] max-w-56 truncate rounded-md bg-elevated px-2 py-1 text-xs font-medium text-ink shadow-xl ring-1 ring-accent-500" style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 10}px)` }}>
          {dragged.name}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Two files side by side. The active one is what the toolbars and shortcuts act on. */
export function SplitView() {
  const split = useStore((s) => s.split);
  const docs = useStore((s) => s.docs);
  const box = useRef<HTMLDivElement>(null);
  if (!split) return null;
  const left = docs.find((d) => d.id === split.left);
  const right = docs.find((d) => d.id === split.right);
  if (!left || !right) return null;

  const resize = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (r) useStore.getState().setSplitRatio(Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, (ev.clientX - r.left) / r.width)));
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  // A fixed DOM order, placed with CSS: moving an element would lose its scroll position.
  const panes = [left, right].sort((a, b) => a.id.localeCompare(b.id));
  return (
    <div ref={box} className="flex h-full">
      {panes.map((doc) => (
        <Pane key={doc.id} doc={doc} side={doc === left ? 'left' : 'right'} grow={doc === left ? split.ratio : 1 - split.ratio} />
      ))}
      <div className="group relative z-10 w-1.5 shrink-0" style={{ order: 1 }}>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the two files"
          className="absolute inset-y-0 -inset-x-1 cursor-col-resize touch-none"
          onPointerDown={resize}
        />
        <div className="pointer-events-none absolute inset-0 bg-line transition-colors group-hover:bg-accent-500" />
        <button
          type="button"
          aria-label="Swap sides"
          {...tip('Swap sides')}
          onClick={() => useStore.getState().swapSplit()}
          className="absolute top-1/2 left-1/2 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-accent-500 text-white opacity-0 shadow-lg transition-opacity duration-fast group-hover:opacity-100 focus-visible:opacity-100"
        >
          <SwapIcon width={16} height={16} />
        </button>
      </div>
    </div>
  );
}
