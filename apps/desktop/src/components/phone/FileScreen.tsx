import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SHAPES, shapePath } from '@dreampdf/engine';
import { save, shareDoc } from '../../actions';
import { fileAccess } from '../../lib/fileAccess';
import { haptic } from '../../lib/haptics';
import { useOcrPending } from '../../lib/ocr';
import { usePhone, useBackLayer } from '../../lib/phone';
import { HIGHLIGHT_COLORS, INK_COLORS, STROKE_RANGE, useStore, type Doc, type StrokeTool, type Tool } from '../../store';
import { PageGrid } from '../PageGrid';
import { ReadView } from '../ReadView';
import {
  BookIcon,
  CheckIcon,
  ChevronLeftIcon,
  EraserIcon,
  ExtractIcon,
  FilePlusIcon,
  FilesIcon,
  HandIcon,
  HighlighterIcon,
  LineIcon,
  PenIcon,
  PlusIcon,
  RedoIcon,
  RotateRightIcon,
  SaveIcon,
  SearchIcon,
  ShareIcon,
  ShapesIcon,
  TextBoxIcon,
  ToolsIcon,
  TrashIcon,
  UndoIcon,
} from '../icons';
import { cx } from '../ui';
import { IconTap, Sheet, ToolTile } from './parts';
import { BackChip, FastScroll, GoToPage, noteSpot, useJump } from './Navigate';
import { SearchBar, SearchTop, clearSearch } from './Search';
import { smartZoom } from './SmartZoom';
import { measureTrim } from '../../lib/trim';
import { keepAwakeWhileReading, useReading, type PageTone } from '../../lib/reading';
import { GROUPS, PHONE_TOOLS, toolById } from './tools';
import { TextSelectionBar, TextSelectionLayer, clearTextSelection, followFinger, startTextSelection, useTextSel } from './TextSelect';

/** One open file, full screen: top bar, the reader or the pages, and a bottom bar. */
export function FileScreen({ doc }: { doc: Doc }) {
  const bars = usePhone((s) => s.bars);
  const [tools, setTools] = useState(false);
  const [goTo, setGoTo] = useState(false);
  const reading = doc.view === 'read' && doc.pages.length > 0;
  const [searchOpen, setSearching] = useState(false);
  const searching = searchOpen && reading;
  const shown = bars || !reading || searching;
  const closeSearch = () => {
    clearSearch();
    setSearching(false);
  };
  useBackLayer(searching, closeSearch);
  // The screen stays on while reading, if that's wanted (lib/reading.ts).
  const awake = useReading((r) => r.awake);
  useEffect(() => (reading && awake ? keepAwakeWhileReading() : undefined), [reading, awake]);
  // Leaving the file (or the reader) ends the search.
  useEffect(
    () => () => {
      clearSearch();
      setSearching(false);
    },
    [doc.id],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-sunken">
      {searching ? (
        <SearchTop doc={doc} onClose={closeSearch} />
      ) : (
        <TopBar
          doc={doc}
          reading={reading}
          shown={shown}
          onGoTo={() => setGoTo(true)}
          onSearch={() => {
            // Closing the search offers "Back to page N" if it moved the reader.
            noteSpot(doc);
            setSearching(true);
          }}
        />
      )}
      <div className="relative min-h-0 flex-1">
        {reading ? <PhoneReader key={doc.id} doc={doc} /> : <PageGrid />}
        {reading && <FastScroll doc={doc} />}
        {reading && !searching && <BackChip doc={doc} raised={shown} />}
      </div>
      {searching ? <SearchBar /> : reading ? <ReaderBar shown={shown} onTools={() => setTools(true)} /> : <PagesBar doc={doc} onTools={() => setTools(true)} />}
      {reading && <TextSelectionLayer />}
      {reading && <TextSelectionBar />}
      {tools && <ToolsSheet reading={reading} onClose={() => setTools(false)} />}
      {goTo && <GoToPage doc={doc} onClose={() => setGoTo(false)} />}
    </div>
  );
}

// ---- top bar ------------------------------------------------------------------

function TopBar({ doc, reading, shown, onGoTo, onSearch }: { doc: Doc; reading: boolean; shown: boolean; onGoTo: () => void; onSearch: () => void }) {
  const s = useStore.getState();
  const selecting = usePhone((p) => p.selecting);
  const selected = useStore((st) => st.selected.size);
  const reading_ = useOcrPending();
  // A moment of reassurance after saving: the save icon turns into a green tick.
  const [saved, setSaved] = useState(false);
  const wasDirty = useRef(doc.dirty);
  useEffect(() => {
    if (wasDirty.current && !doc.dirty) {
      setSaved(true);
      const t = window.setTimeout(() => setSaved(false), 1400);
      wasDirty.current = doc.dirty;
      return () => window.clearTimeout(t);
    }
    wasDirty.current = doc.dirty;
  }, [doc.dirty]);
  const n = doc.pages.length;
  const subtitle = reading
    ? `Page ${Math.min(doc.readIndex + 1, n)} of ${n}`
    : selecting
      ? selected
        ? `${selected} selected`
        : 'Tap pages to select them'
      : `${n} ${n === 1 ? 'page' : 'pages'}`;

  return (
    <header
      className={cx(
        'z-20 flex h-14 shrink-0 items-center gap-0.5 border-b border-line bg-panel pr-1 transition-transform duration-200 ease-out',
        reading && 'absolute inset-x-0 top-0',
        !shown && '-translate-y-full',
      )}
    >
      <IconTap label="Back to files" onClick={() => usePhone.getState().setHome(true)}>
        <ChevronLeftIcon width={24} height={24} />
      </IconTap>
      {/* Reading: tapping the name or page number opens Go to page (and the contents). */}
      <div
        role={reading ? 'button' : undefined}
        aria-label={reading ? 'Go to page' : undefined}
        className={cx('min-w-0 flex-1 rounded-xl py-1 leading-tight', reading && 'active:bg-hover')}
        onClick={() => {
          if (!reading) return;
          haptic.light();
          onGoTo();
        }}
      >
        <div className="truncate text-[15px] font-semibold text-ink">{doc.name}</div>
        <div className="truncate text-xs text-ink-muted">
          {reading ? <span className="underline decoration-dotted underline-offset-2">{subtitle}</span> : subtitle}
          {doc.dirty && <span className="text-amber-500"> · Not saved</span>}
          {reading_ > 0 && <span> · Reading text…</span>}
        </div>
      </div>
      {reading && (
        <IconTap
          label="Search in this file"
          onClick={() => {
            haptic.light();
            onSearch();
          }}
        >
          <SearchIcon width={22} height={22} />
        </IconTap>
      )}
      {/* Reading: undo shows once something was changed, leaving room for the name. */}
      {(!reading || doc.past.length > 0 || doc.future.length > 0) && (
        <IconTap
          label="Undo"
          disabled={!doc.past.length}
          onClick={() => {
            haptic.light();
            s.undo();
          }}
        >
          <UndoIcon width={22} height={22} />
        </IconTap>
      )}
      {/* Redo shows once there's something to redo, leaving room for the name. */}
      {(!reading || doc.future.length > 0) && (
        <IconTap
          label="Redo"
          disabled={!doc.future.length}
          onClick={() => {
            haptic.light();
            s.redo();
          }}
        >
          <RedoIcon width={22} height={22} />
        </IconTap>
      )}
      {reading && fileAccess.share && (
        <IconTap
          label="Share"
          onClick={() => {
            haptic.light();
            shareDoc(doc);
          }}
        >
          <ShareIcon width={22} height={22} />
        </IconTap>
      )}
      <IconTap
        label={reading ? 'See all pages' : 'Read'}
        onClick={() => {
          haptic.select();
          usePhone.getState().setSelecting(false);
          s.setView(reading ? 'pages' : 'read');
        }}
      >
        {reading ? <FilesIcon width={22} height={22} /> : <BookIcon width={22} height={22} />}
      </IconTap>
      <IconTap label={doc.dirty ? 'Save (not saved yet)' : 'Save'} tone={doc.dirty ? 'text-accent-500' : 'text-ink'} onClick={() => save()}>
        {saved ? <CheckIcon width={22} height={22} className="anim-pop text-emerald-500" strokeWidth={2.6} /> : <SaveIcon width={22} height={22} />}
        {doc.dirty && <span className="anim-pop absolute top-2 right-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-panel" />}
      </IconTap>
    </header>
  );
}

// ---- the reader ------------------------------------------------------------

/** The reader, full screen. A tap shows or hides the bars (or clears a text selection); a hold selects text. */
function PhoneReader({ doc }: { doc: Doc }) {
  const down = useRef<{ id: number; x: number; y: number; t: number; sel: boolean } | null>(null);
  const hold = useRef(0);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const barsTimer = useRef(0);
  const index = doc.readIndex;
  const [bubble, setBubble] = useState(false);
  const fastScrolling = useJump((j) => j.dragging);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setBubble(true);
    const t = window.setTimeout(() => setBubble(false), 1200);
    return () => window.clearTimeout(t);
  }, [index]);
  useEffect(
    () => () => {
      window.clearTimeout(hold.current);
      window.clearTimeout(barsTimer.current);
    },
    [],
  );
  // Find the text's margins, so "fit width" can trim them (lib/trim.ts).
  useEffect(() => {
    measureTrim(doc);
    // Once per file; its pages don't change size while reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  return (
    <div
      className="h-full select-none [-webkit-touch-callout:none]"
      onPointerDownCapture={(e) => {
        window.clearTimeout(hold.current);
        // The fast-scroll handle and the Back chip handle their own touches.
        if (!e.isPrimary || (e.target instanceof Element && e.target.closest('[data-nav-ui]'))) {
          // A second finger: a pinch, not a hold or a tap.
          down.current = null;
          return;
        }
        const s = useStore.getState();
        down.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, sel: !!s.markSel };
        // Holding still on text selects the word there.
        if (e.pointerType === 'touch' && !s.markSel && (s.tool === 'pointer' || s.tool === 'hand')) {
          const { clientX, clientY, pointerId } = e;
          hold.current = window.setTimeout(() => {
            if (down.current?.id !== pointerId) return;
            if (startTextSelection(clientX, clientY)) {
              down.current = null;
              followFinger(pointerId);
            }
          }, HOLD_TEXT_MS);
        }
      }}
      onPointerMoveCapture={(e) => {
        const d = down.current;
        if (d && e.pointerId === d.id && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) window.clearTimeout(hold.current);
      }}
      onPointerCancelCapture={() => {
        window.clearTimeout(hold.current);
        down.current = null;
      }}
      onPointerUpCapture={(e) => {
        window.clearTimeout(hold.current);
        const d = down.current;
        down.current = null;
        const s = useStore.getState();
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || e.timeStamp - d.t > 350) return;
        // A tap with text selected just clears the selection, like everywhere else.
        if (useTextSel.getState().sel) {
          clearTextSelection();
          return;
        }
        if (d.sel || s.markSel || (s.tool !== 'pointer' && s.tool !== 'hand')) return;
        if (e.target instanceof Element && e.target.closest('[data-mark-ui], button')) return;
        // A second tap soon after, close by: smart zoom. A single tap shows or hides the
        // bars, a moment later (once it's clear no second tap is coming).
        const last = lastTap.current;
        window.clearTimeout(barsTimer.current);
        if (last && e.timeStamp - last.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40) {
          lastTap.current = null;
          smartZoom(doc, e.clientX, e.clientY);
          return;
        }
        lastTap.current = { t: e.timeStamp, x: e.clientX, y: e.clientY };
        barsTimer.current = window.setTimeout(() => {
          const p = usePhone.getState();
          p.setBars(!p.bars);
        }, DOUBLE_TAP_MS);
      }}
    >
      <ReadView doc={doc} />
      <div
        className={cx(
          'pointer-events-none absolute top-[4.25rem] left-1/2 z-10 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[13px] font-medium text-white tabular-nums transition-opacity duration-300',
          bubble && !fastScrolling ? 'opacity-100' : 'opacity-0',
        )}
      >
        {index + 1} / {doc.pages.length}
      </div>
    </div>
  );
}

/** How long a finger holds still on text before the word under it is selected. */
const HOLD_TEXT_MS = 320;
/** Two taps within this make a double tap. */
const DOUBLE_TAP_MS = 280;

// ---- reader bottom bar --------------------------------------------------------

type BarTool = 'pointer' | 'pen' | 'highlighter' | 'text' | 'shape' | 'eraser';

const TOOLS: { tool: BarTool; label: string; icon: ReactNode }[] = [
  { tool: 'pointer', label: 'Hand', icon: <HandIcon width={24} height={24} /> },
  { tool: 'pen', label: 'Pen', icon: <PenIcon width={24} height={24} /> },
  { tool: 'highlighter', label: 'Marker', icon: <HighlighterIcon width={24} height={24} /> },
  { tool: 'text', label: 'Text', icon: <TextBoxIcon width={24} height={24} /> },
  { tool: 'shape', label: 'Shapes', icon: <ShapesIcon width={24} height={24} /> },
  { tool: 'eraser', label: 'Eraser', icon: <EraserIcon width={24} height={24} /> },
];

/** Which bar icon a tool belongs to (the line lives under Shapes). */
const barToolOf = (t: Tool): BarTool => (t === 'hand' ? 'pointer' : t === 'line' ? 'shape' : t);
const hasOptions = (t: BarTool) => t !== 'pointer' && t !== 'eraser';

/** Tools as icons; holding one (or tapping the one in use) opens its colours and sizes. */
function ReaderBar({ shown, onTools }: { shown: boolean; onTools: () => void }) {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const [options, setOptions] = useState<BarTool | null>(null);
  // A line under the tools that draw in a colour, in that colour.
  const pen = useStore((s) => s.penColor);
  const highlight = useStore((s) => s.highlightColor);
  const text = useStore((s) => s.textStyle.color);
  const outline = useStore((s) => s.shapeStyle.color);
  const ink: Partial<Record<BarTool, string>> = { pen, highlighter: highlight, text, shape: tool === 'line' ? pen : outline };
  useBackLayer(!!options, () => setOptions(null));
  useEffect(() => {
    if (!shown) setOptions(null);
  }, [shown]);
  const current = barToolOf(tool);

  const pick = (t: BarTool) => {
    if (current === t) {
      if (hasOptions(t)) setOptions((o) => (o === t ? null : t));
      return;
    }
    haptic.select();
    setOptions(null);
    // Shapes keeps the line if that's what was in use.
    if (!(t === 'shape' && tool === 'line')) setTool(t);
  };

  return (
    <>
      {options && <ToolOptions tool={options} onClose={() => setOptions(null)} />}
      <nav
        className={cx(
          'absolute inset-x-0 bottom-0 z-30 flex h-16 items-center border-t border-line bg-panel px-1 transition-transform duration-200 ease-out',
          !shown && 'translate-y-full',
        )}
      >
        <div className="relative flex h-full flex-[6]">
        {/* One soft pill that glides to the tool in use, so the eye follows the change. */}
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 h-10 -translate-y-1/2 transition-[left] duration-300 ease-[var(--ease-spring)]"
          style={{ left: `${(TOOLS.findIndex((t) => t.tool === current) / TOOLS.length) * 100}%`, width: `${100 / TOOLS.length}%` }}
        >
          <span className="mx-auto block h-10 w-11 rounded-2xl bg-accent-500/15" />
        </span>
        {TOOLS.map((t) => (
          <BarButton
            key={t.tool}
            label={t.label}
            on={current === t.tool}
            onClick={() => pick(t.tool)}
            onHold={
              hasOptions(t.tool)
                ? () => {
                    haptic.medium();
                    if (current !== t.tool) setTool(t.tool);
                    setOptions(t.tool);
                  }
                : undefined
            }
          >
            <span className="relative grid place-items-center">
              {t.icon}
              {ink[t.tool] && (
                <span aria-hidden className="absolute -bottom-1.5 h-[3px] w-5 rounded-full ring-1 ring-black/15 dark:ring-white/25" style={{ background: ink[t.tool] }} />
              )}
            </span>
          </BarButton>
        ))}
        </div>
        <span className="mx-0.5 h-7 w-px shrink-0 bg-line" />
        <BarButton label="Tools" onClick={() => (setOptions(null), onTools())}>
          <ToolsIcon width={24} height={24} />
        </BarButton>
      </nav>
    </>
  );
}

const HOLD_MS = 400;

/** A bottom bar icon. Holding it calls `onHold` (and the tap that follows is ignored). */
function BarButton({ label, on, onClick, onHold, children }: { label: string; on?: boolean; onClick: () => void; onHold?: () => void; children: ReactNode }) {
  const timer = useRef(0);
  const held = useRef(false);
  const cancel = () => window.clearTimeout(timer.current);
  return (
    <button
      aria-label={label}
      className={cx(
        'group relative flex h-full flex-1 items-center justify-center transition-colors duration-200 select-none [-webkit-touch-callout:none]',
        on ? 'text-accent-600 dark:text-accent-300' : 'text-ink-muted',
      )}
      onPointerDown={() => {
        held.current = false;
        if (!onHold) return;
        cancel();
        timer.current = window.setTimeout(() => {
          held.current = true;
          onHold();
        }, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        onClick();
      }}
    >
      <span className="grid h-10 w-11 place-items-center rounded-2xl transition-transform duration-150 ease-out group-active:scale-90">{children}</span>
    </button>
  );
}

/** A tool's colours and sizes, in a panel just above the bottom bar. Tapping outside closes it. */
function ToolOptions({ tool, onClose }: { tool: BarTool; onClose: () => void }) {
  const st = useStore();
  const isLine = st.tool === 'line';
  let color: string;
  let setColor: (c: string) => void;
  let colors = INK_COLORS;
  if (tool === 'pen' || (tool === 'shape' && isLine)) {
    color = st.penColor;
    setColor = (c) => useStore.setState({ penColor: c });
  } else if (tool === 'highlighter') {
    color = st.highlightColor;
    colors = HIGHLIGHT_COLORS;
    setColor = (c) => useStore.setState({ highlightColor: c });
  } else if (tool === 'text') {
    color = st.textStyle.color;
    setColor = (c) => st.setTextStyle({ color: c });
  } else {
    color = st.shapeStyle.color;
    setColor = (c) => st.setShapeStyle({ color: c });
  }
  const stroke: StrokeTool | null = tool === 'pen' ? 'pen' : tool === 'highlighter' ? 'highlighter' : tool === 'shape' ? (isLine ? 'line' : 'shape') : null;

  return (
    <>
      <div className="fixed inset-0 z-20" onPointerDown={onClose} />
      <div className="anim-rise absolute inset-x-2 bottom-[4.5rem] z-30 rounded-3xl border border-line bg-elevated p-4 shadow-2xl shadow-black/30">
        {tool === 'shape' && (
          <div className="mb-4 grid grid-cols-7 gap-1">
            <ShapeChoice
              label="Line"
              on={isLine}
              onClick={() => {
                haptic.select();
                st.setTool('line');
              }}
            >
              <LineIcon width={22} height={22} />
            </ShapeChoice>
            {SHAPES.map((sh) => (
              <ShapeChoice
                key={sh.id}
                label={sh.label}
                on={!isLine && st.shapeStyle.type === sh.id}
                onClick={() => {
                  haptic.select();
                  st.setShapeStyle({ type: sh.id });
                  st.setTool('shape');
                }}
              >
                <svg width={22} height={22} viewBox="-1 -1 20 20" fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden>
                  <path d={shapePath(sh.id, 18, 18)} />
                </svg>
              </ShapeChoice>
            ))}
          </div>
        )}
        <div className="flex justify-between gap-1">
          {colors.map((c) => (
            <button
              key={c}
              aria-label={`Colour ${c}`}
              className={cx(
                'h-9 w-9 rounded-full ring-offset-2 ring-offset-elevated transition-transform active:scale-90',
                sameColor(c, color) ? 'ring-2 ring-accent-500' : 'ring-1 ring-line-strong',
              )}
              style={{ background: c }}
              onClick={() => {
                haptic.select();
                setColor(c);
              }}
            />
          ))}
        </div>
        {stroke && (
          <Slider
            label="Thickness"
            min={STROKE_RANGE[stroke][0]}
            max={STROKE_RANGE[stroke][1]}
            step={0.5}
            value={st.strokeWidths[stroke]}
            onChange={(v) => st.setStrokeWidth(stroke, v)}
          />
        )}
        {tool === 'text' && <Slider label="Text size" min={6} max={72} step={1} value={st.textStyle.size} onChange={(v) => st.setTextStyle({ size: v })} />}
      </div>
    </>
  );
}

/** Plain black and the palette's near-black count as the same swatch. */
const sameColor = (a: string, b: string) => {
  const n = (c: string) => (c.toLowerCase() === '#000000' ? '#111827' : c.toLowerCase());
  return n(a) === n(b);
};

function ShapeChoice({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      aria-label={label}
      className={cx('grid h-10 place-items-center rounded-xl', on ? 'bg-accent-500/15 text-accent-600 dark:text-accent-300' : 'text-ink active:bg-hover')}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Slider({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="mt-4 block">
      <span className="mb-1 flex justify-between text-sm">
        <span className="text-ink">{label}</span>
        <span className="text-ink-muted tabular-nums">{value} pt</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 w-full accent-accent-600" />
    </label>
  );
}

// ---- pages view bottom bar ----------------------------------------------------

function PagesBar({ doc, onTools }: { doc: Doc; onTools: () => void }) {
  const selecting = usePhone((p) => p.selecting);
  const selected = useStore((s) => s.selected);
  const setSelecting = usePhone((p) => p.setSelecting);
  useBackLayer(selecting, () => setSelecting(false));
  const s = useStore.getState();
  const none = selected.size === 0;

  return (
    <nav className="z-30 flex h-16 shrink-0 items-stretch border-t border-line bg-panel px-1">
      {selecting ? (
        <>
          <LabeledButton label="Rotate" disabled={none} onClick={() => (haptic.light(), s.rotate(selected, 90))}>
            <RotateRightIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Delete" disabled={none} onClick={() => toolById('delete').run()}>
            <TrashIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Extract" disabled={none} onClick={() => s.setDialog('extract')}>
            <ExtractIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Done" accent onClick={() => (haptic.select(), setSelecting(false))}>
            <CheckIcon width={22} height={22} />
          </LabeledButton>
        </>
      ) : (
        <>
          <LabeledButton
            label="Select"
            onClick={() => {
              haptic.select();
              s.clearSelection();
              setSelecting(true);
            }}
          >
            <CheckIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Add pages" onClick={() => toolById('addPages').run()}>
            <PlusIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Blank page" onClick={() => toolById('blank').run()}>
            <FilePlusIcon width={22} height={22} />
          </LabeledButton>
          <LabeledButton label="Tools" onClick={onTools}>
            <ToolsIcon width={22} height={22} />
          </LabeledButton>
        </>
      )}
      <span className="sr-only">{doc.pages.length} pages</span>
    </nav>
  );
}

function LabeledButton({ label, disabled, accent, onClick, children }: { label: string; disabled?: boolean; accent?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      disabled={disabled}
      className={cx('flex flex-1 flex-col items-center justify-center gap-1 text-xs active:bg-hover disabled:opacity-35', accent ? 'text-accent-600 dark:text-accent-300' : 'text-ink')}
      onClick={onClick}
    >
      {children}
      {label}
    </button>
  );
}

// ---- tools sheet ----------------------------------------------------------------

/** Every tool for this file, by group (Acrobat's "More tools"). */
const TONES: { tone: PageTone; label: string; page: string; ink: string }[] = [
  { tone: 'normal', label: 'White', page: '#ffffff', ink: '#1f2937' },
  { tone: 'sepia', label: 'Sepia', page: '#f4e8d0', ink: '#3b2f22' },
  { tone: 'dark', label: 'Dark', page: '#1f1f22', ink: '#e7e5e4' },
];

/** Reading comfort: the page colour and keeping the screen on. */
function ReadingSection() {
  const { tone, setTone, awake, setAwake } = useReading();
  return (
    <section className="mb-5">
      <h3 className="mb-2 px-1 text-xs font-semibold tracking-wide text-ink-muted uppercase">Reading</h3>
      <div className="grid grid-cols-3 gap-2 px-1">
        {TONES.map((t) => (
          <button
            key={t.tone}
            aria-pressed={tone === t.tone}
            className={cx(
              'flex flex-col items-center gap-1.5 rounded-2xl p-2 text-[13px] font-medium transition-colors active:scale-[0.97]',
              tone === t.tone ? 'bg-accent-500/12 text-accent-600 dark:text-accent-300' : 'text-ink',
            )}
            onClick={() => {
              if (tone !== t.tone) haptic.select();
              setTone(t.tone);
            }}
          >
            <span
              className={cx('grid h-14 w-full place-items-center rounded-xl text-xl font-semibold ring-1 transition-shadow', tone === t.tone ? 'ring-2 ring-accent-500' : 'ring-line')}
              style={{ background: t.page, color: t.ink, fontFamily: 'Georgia, serif' }}
            >
              Aa
            </span>
            {t.label}
          </button>
        ))}
      </div>
      <button
        role="switch"
        aria-checked={awake}
        className="mt-2 flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-left active:bg-hover"
        onClick={() => {
          haptic.select();
          setAwake(!awake);
        }}
      >
        <span className="flex-1">
          <span className="block text-[15px] text-ink">Keep screen on while reading</span>
          <span className="block text-[13px] text-ink-muted">It can sleep after 15 minutes without a touch</span>
        </span>
        <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', awake ? 'bg-accent-600' : 'bg-tile')}>
          <span className={cx('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left]', awake ? 'left-6' : 'left-1')} />
        </span>
      </button>
    </section>
  );
}

function ToolsSheet({ onClose, reading }: { onClose: () => void; reading: boolean }) {
  return (
    <Sheet title="Tools" onClose={onClose}>
      {reading && <ReadingSection />}
      {GROUPS.map((g) => {
        const tools = PHONE_TOOLS.filter((t) => t.group === g && t.needsFile);
        if (!tools.length) return null;
        return (
          <section key={g} className="mb-4">
            <h3 className="mb-2 px-1 text-xs font-semibold tracking-wide text-ink-muted uppercase">{g}</h3>
            <div className="grid grid-cols-4 gap-y-2">
              {tools.map((t) => (
                <ToolTile
                  key={t.id}
                  icon={t.icon}
                  label={t.label}
                  tone={t.tone}
                  onClick={() => {
                    onClose();
                    t.run();
                  }}
                />
              ))}
            </div>
          </section>
        );
      })}
    </Sheet>
  );
}
