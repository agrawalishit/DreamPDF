import { useCallback, useEffect, useState } from 'react';
import { SHAPES, shapePath } from '@dreampdf/engine';
import { keyLabel, type ShortcutId } from '../lib/shortcuts';
import { pickAndInsert } from '../actions';
import { getActiveDoc, useStore, type Doc, type Tool, type StrokeTool } from '../store';
import { closeFind, openFind, useFind } from './FindBar';
import { ColorPicker, NO_COLOR, ThicknessPicker } from './ColorPicker';
import {
  BookIcon,
  ChevronDownIcon,
  EraserIcon,
  FilesIcon,
  GridIcon,
  HandIcon,
  HighlighterIcon,
  ImageIcon,
  LineIcon,
  MergeIcon,
  PenIcon,
  PlusIcon,
  PointerIcon,
  RulerIcon,
  SearchIcon,
  ShapesIcon,
  TextBoxIcon,
  FilePlusIcon,
} from './icons';
import { addBlankPage } from '../pageTools';
import { readerApi } from './ReadView';
import { Button, Divider, IconButton, MenuList, Segmented, cx, useDismiss } from './ui';
import { tip } from './parts/tip';

const TOOLS: { tool: Tool; label: string; key: ShortcutId; icon: React.ReactNode }[] = [
  { tool: 'hand', label: 'Hand (scroll and pan)', key: 'toolHand', icon: <HandIcon width={20} height={20} /> },
  { tool: 'pointer', label: 'Pointer (select, move and resize marks)', key: 'toolPointer', icon: <PointerIcon width={20} height={20} /> },
  { tool: 'pen', label: 'Pen', key: 'toolPen', icon: <PenIcon width={20} height={20} /> },
  { tool: 'highlighter', label: 'Highlighter (follows the words; hold Alt to draw freely)', key: 'toolHighlighter', icon: <HighlighterIcon width={20} height={20} /> },
  { tool: 'line', label: 'Line (hold Shift for 45°)', key: 'toolLine', icon: <LineIcon width={20} height={20} /> },
  { tool: 'eraser', label: 'Eraser (click a mark)', key: 'toolEraser', icon: <EraserIcon width={20} height={20} /> },
  { tool: 'text', label: 'Text box (drag on the page)', key: 'toolText', icon: <TextBoxIcon width={20} height={20} /> },
];

/** Insertion point: after the last selected page, else at the end. */
function insertionIndex(): number {
  const doc = getActiveDoc();
  const { selected } = useStore.getState();
  if (!doc) return 0;
  const idxs = doc.pages.flatMap((p, i) => (selected.has(p.id) ? [i] : []));
  return idxs.length ? Math.max(...idxs) + 1 : doc.pages.length;
}

function InsertMenu() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const setDialog = useStore((s) => s.setDialog);
  return (
    <div ref={ref} className="relative">
      <Button variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open} tip="Insert pages">
        <PlusIcon width={16} height={16} />
        <span className="@max-[34rem]:hidden">Insert</span>
        <ChevronDownIcon width={14} height={14} className="-mr-0.5 text-ink-muted" />
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1.5">
          <MenuList
            onClose={close}
            items={[
              { label: 'Blank page', icon: <FilePlusIcon width={16} height={16} />, onSelect: () => addBlankPage() },
              { label: 'Pages from open files…', icon: <FilesIcon width={16} height={16} />, onSelect: () => setDialog('insert') },
              { label: 'PDF or image from computer…', icon: <PlusIcon width={16} height={16} />, onSelect: () => pickAndInsert(insertionIndex()) },
              {
                label: 'Images as pages…',
                icon: <ImageIcon width={16} height={16} />,
                onSelect: () => pickAndInsert(insertionIndex(), { imagesOnly: true }),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/** The shape tool: opens the shapes to pick from, like Paint's. */
function ShapeMenu() {
  const on = useStore((s) => s.tool === 'shape');
  const current = useStore((s) => s.shapeStyle.type);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const { setTool, setShapeStyle } = useStore.getState();
  return (
    <div ref={ref} className="relative">
      <IconButton label={`Shapes (${keyLabel('toolShape')})`} pressed={on} onClick={() => setOpen((o) => !o)}>
        <ShapesIcon width={20} height={20} />
      </IconButton>
      {open && (
        <div role="menu" aria-label="Shapes" className="anim-menu absolute top-full left-0 z-30 mt-1.5 grid w-[11.25rem] grid-cols-5 gap-0.5 rounded-xl border border-line bg-elevated p-1.5 shadow-xl shadow-black/20">
          {SHAPES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="menuitemradio"
              aria-checked={s.id === current}
              aria-label={s.label}
              {...tip(s.label)}
              onClick={() => {
                setShapeStyle({ type: s.id });
                setTool('shape');
                close();
              }}
              className={cx('grid h-8 w-8 place-items-center rounded-md text-ink hover:bg-hover', s.id === current && on && 'bg-accent-500/14 text-accent-700 dark:text-accent-300')}
            >
              <svg width={20} height={20} viewBox="-1 -1 20 20" fill="none" stroke="currentColor" strokeWidth={1.3} aria-hidden>
                <path d={shapePath(s.id, 18, 18)} />
              </svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Go-to-page box: shows the current page, Enter jumps. */
function PageBox({ doc }: { doc: Doc }) {
  const [text, setText] = useState(String(doc.readIndex + 1));
  useEffect(() => setText(String(doc.readIndex + 1)), [doc.readIndex]);
  return (
    <label className="flex items-center gap-1.5 text-[13px] text-ink-muted">
      <input
        aria-label="Page number"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const n = Math.min(doc.pages.length, Math.max(1, Number(text) || 1));
            readerApi.goTo?.(n - 1);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
        onBlur={() => setText(String(doc.readIndex + 1))}
        className="h-7 w-11 rounded-md border border-line-strong bg-canvas text-center text-[13px] text-ink tabular-nums outline-none focus:border-accent-500"
      />
      <span className="whitespace-nowrap tabular-nums">/ {doc.pages.length}</span>
    </label>
  );
}

export function DocToolbar({ doc }: { doc: Doc }) {
  const tool = useStore((s) => s.tool);
  const rulers = useStore((s) => s.rulers);
  const shapeStyle = useStore((s) => s.shapeStyle);
  const penColor = useStore((s) => s.penColor);
  const highlightColor = useStore((s) => s.highlightColor);
  const { setView, setTool, setInkColor, setRulers, setShapeStyle } = useStore.getState();
  const reading = doc.view === 'read';
  const finding = useFind((s) => s.open);
  const current = tool === 'highlighter' ? highlightColor : penColor;
  const showColors = tool === 'pen' || tool === 'highlighter' || tool === 'line';

  return (
    <div className="@container shrink-0 border-b border-line bg-panel">
      <div className="flex h-11 min-w-0 items-center gap-1 px-2">
        <Segmented
          value={doc.view}
          onChange={(v) => setView(v)}
          options={[
            { value: 'pages', label: <><GridIcon width={16} height={16} /><span className="@max-[42rem]:hidden">Pages</span></> },
            { value: 'read', label: <><BookIcon width={16} height={16} /><span className="@max-[42rem]:hidden">Read</span></> },
          ]}
        />

        {doc.kind === 'merge' && !reading && (
          <span className="ml-2 hidden items-center gap-1.5 text-xs text-ink-muted @[44rem]:flex">
            <MergeIcon width={14} height={14} /> Drag to reorder · colours show each page's source file
          </span>
        )}

        {reading && (
          <>
            <Divider />
            {TOOLS.map((t) => (
              <IconButton
                key={t.tool}
                label={`${t.label} (${keyLabel(t.key)})`}
                pressed={tool === t.tool}
                onClick={() => setTool(t.tool)}
              >
                {t.icon}
              </IconButton>
            ))}
            <ShapeMenu />
            <Divider />
            <IconButton label={`Rulers and guides (${keyLabel('toggleRulers')})`} pressed={rulers} onClick={() => setRulers(!rulers)}>
              <RulerIcon width={20} height={20} />
            </IconButton>
            {showColors && (
              <>
                <Divider />
                <ColorPicker value={current} palette={tool === 'highlighter' ? 'highlight' : 'ink'} onChange={setInkColor} />
                <ThicknessPicker tool={tool as StrokeTool} color={current} />
              </>
            )}
            {tool === 'shape' && (
              <>
                <Divider />
                <ColorPicker label="Outline colour" value={shapeStyle.color} palette="ink" onChange={(color) => setShapeStyle({ color })} />
                <ThicknessPicker tool="shape" color={shapeStyle.color} />
                <ColorPicker
                  label="Fill colour"
                  value={shapeStyle.fill}
                  palette="fill"
                  onChange={(fill) => setShapeStyle({ fill })}
                  onNone={() => setShapeStyle({ fill: null })}
                  trigger={<span className="h-5 w-5 rounded ring-1 ring-black/25" style={{ background: shapeStyle.fill ?? NO_COLOR }} />}
                />
              </>
            )}
          </>
        )}

        <div className="min-w-2 flex-1" />

        {doc.pages.length > 0 && (
          <IconButton label={`Find in this file (${keyLabel('find')})`} pressed={finding && reading} onClick={() => (finding && reading ? closeFind() : openFind())}>
            <SearchIcon width={20} height={20} />
          </IconButton>
        )}
        {reading ? <PageBox doc={doc} /> : <InsertMenu />}
      </div>
    </div>
  );
}
