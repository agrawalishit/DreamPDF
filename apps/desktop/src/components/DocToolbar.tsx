import { useCallback, useEffect, useState } from 'react';
import { keyLabel, type ShortcutId } from '../lib/shortcuts';
import { pickAndInsert } from '../actions';
import { getActiveDoc, useStore, type Doc, type Tool, type StrokeTool } from '../store';
import { ColorPicker, ThicknessPicker } from './ColorPicker';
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
  TextBoxIcon,
  FilePlusIcon,
} from './icons';
import { addBlankPage } from '../pageTools';
import { readerApi } from './ReadView';
import { Button, Divider, IconButton, MenuList, Segmented, useDismiss } from './ui';

const TOOLS: { tool: Tool; label: string; key: ShortcutId; icon: React.ReactNode }[] = [
  { tool: 'hand', label: 'Hand (scroll and pan)', key: 'toolHand', icon: <HandIcon width={17} height={17} /> },
  { tool: 'pointer', label: 'Pointer (select, move and resize marks)', key: 'toolPointer', icon: <PointerIcon width={17} height={17} /> },
  { tool: 'pen', label: 'Pen', key: 'toolPen', icon: <PenIcon width={17} height={17} /> },
  { tool: 'highlighter', label: 'Highlighter', key: 'toolHighlighter', icon: <HighlighterIcon width={17} height={17} /> },
  { tool: 'line', label: 'Line (hold Shift for 45°)', key: 'toolLine', icon: <LineIcon width={17} height={17} /> },
  { tool: 'eraser', label: 'Eraser (click a mark)', key: 'toolEraser', icon: <EraserIcon width={17} height={17} /> },
  { tool: 'text', label: 'Text box (drag on the page)', key: 'toolText', icon: <TextBoxIcon width={17} height={17} /> },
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
      <Button variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Insert pages">
        <PlusIcon width={16} height={16} />
        <span className="@max-[34rem]:hidden">Insert</span>
        <ChevronDownIcon width={14} height={14} className="-mr-0.5 text-ink-muted" />
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1.5">
          <MenuList
            onClose={close}
            items={[
              { label: 'Blank page', icon: <FilePlusIcon width={15} />, onSelect: () => addBlankPage() },
              { label: 'Pages from open files…', icon: <FilesIcon width={15} />, onSelect: () => setDialog('insert') },
              { label: 'PDF or image from computer…', icon: <PlusIcon width={15} />, onSelect: () => pickAndInsert(insertionIndex()) },
              {
                label: 'Images as pages…',
                icon: <ImageIcon width={15} />,
                onSelect: () => pickAndInsert(insertionIndex(), { imagesOnly: true }),
              },
            ]}
          />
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
      <span className="tabular-nums">/ {doc.pages.length}</span>
    </label>
  );
}

export function DocToolbar({ doc }: { doc: Doc }) {
  const tool = useStore((s) => s.tool);
  const rulers = useStore((s) => s.rulers);
  const penColor = useStore((s) => s.penColor);
  const highlightColor = useStore((s) => s.highlightColor);
  const { setView, setTool, setInkColor, setRulers } = useStore.getState();
  const reading = doc.view === 'read';
  const current = tool === 'highlighter' ? highlightColor : penColor;
  const showColors = tool === 'pen' || tool === 'highlighter' || tool === 'line';

  return (
    <div className="@container shrink-0 border-b border-line bg-panel">
      <div className="flex h-11 min-w-0 items-center gap-1 px-2">
        <Segmented
          value={doc.view}
          onChange={(v) => setView(v)}
          options={[
            { value: 'pages', label: <><GridIcon width={15} height={15} /><span className="@max-[34rem]:hidden">Pages</span></> },
            { value: 'read', label: <><BookIcon width={15} height={15} /><span className="@max-[34rem]:hidden">Read</span></> },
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
            <Divider />
            <IconButton label={`Rulers and guides (${keyLabel('toggleRulers')})`} pressed={rulers} onClick={() => setRulers(!rulers)}>
              <RulerIcon width={17} height={17} />
            </IconButton>
            {showColors && (
              <>
                <Divider />
                <ColorPicker value={current} palette={tool === 'highlighter' ? 'highlight' : 'ink'} onChange={setInkColor} />
                <ThicknessPicker tool={tool as StrokeTool} color={current} />
              </>
            )}
          </>
        )}

        <div className="min-w-2 flex-1" />

        {reading ? <PageBox doc={doc} /> : <InsertMenu />}
      </div>
    </div>
  );
}
