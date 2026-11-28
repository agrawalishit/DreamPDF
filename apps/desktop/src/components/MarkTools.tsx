import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SHAPES, shapePath } from '@dreampdf/engine';
import { keyHint, type ShortcutId } from '../lib/shortcuts';
import { useStore, type StrokeTool, type Tool } from '../store';
import { ColorPicker, NO_COLOR, ThicknessPicker } from './ColorPicker';
import {
  CheckIcon,
  ChevronDownIcon,
  EraserIcon,
  HandIcon,
  HighlighterIcon,
  LineIcon,
  MoreIcon,
  PenIcon,
  PointerIcon,
  ShapesIcon,
  TextBoxIcon,
} from './icons';
import { MenuButton } from './parts/Menu';
import { tip } from './parts/tip';
import { Popover } from './Popover';
import { Button, cx, useDismiss, type MenuItem } from './ui';

interface MarkTool {
  tool: Tool;
  name: string;
  key: ShortcutId;
  icon: (p: { className?: string }) => ReactNode;
  /** A second line of hover text, only where the name isn't enough. */
  more?: string;
}

const T: Record<Tool, MarkTool> = {
  pointer: { tool: 'pointer', name: 'Select', key: 'toolPointer', icon: PointerIcon, more: 'Pick text, move and resize marks' },
  hand: { tool: 'hand', name: 'Hand', key: 'toolHand', icon: HandIcon, more: 'Drag to scroll' },
  highlighter: { tool: 'highlighter', name: 'Highlight', key: 'toolHighlighter', icon: HighlighterIcon, more: 'Follows the words. Hold Alt to draw freely' },
  pen: { tool: 'pen', name: 'Pen', key: 'toolPen', icon: PenIcon },
  text: { tool: 'text', name: 'Text', key: 'toolText', icon: TextBoxIcon, more: 'Drag a box on the page' },
  shape: { tool: 'shape', name: 'Shapes', key: 'toolShape', icon: ShapesIcon, more: 'Drag on the page. Hold Shift for equal sides' },
  line: { tool: 'line', name: 'Line', key: 'toolLine', icon: LineIcon, more: 'Hold Shift to keep it straight' },
  eraser: { tool: 'eraser', name: 'Eraser', key: 'toolEraser', icon: EraserIcon, more: 'Click a mark to remove it' },
};

/** The bar's order. The ones at the end go into the More menu first. */
const BAR: Tool[] = ['pointer', 'highlighter', 'pen', 'text', 'shape', 'eraser'];
/** How many of them can go into it. */
export const MARK_HIDEABLE = 4;
const INK: Tool[] = ['pen', 'highlighter', 'line'];

const pick = (t: Tool) => useStore.getState().setTool(t);

/** The tool's button. Tools that draw in a colour (pen, highlight, text, shapes, line) carry a line in it, like Word's font colour button. */
function ToolButton({ t, named, on, icon, className, ink, name = t.name }: { t: MarkTool; named: boolean; on: boolean; icon?: ReactNode; className?: string; ink?: string; name?: string }) {
  return (
    <Button
      aria-label={name}
      tip={name}
      shortcut={t.key}
      more={t.more}
      pressed={on}
      onClick={() => pick(t.tool)}
      className={cx('h-8', named ? 'px-2' : 'w-8 px-0', className)}
    >
      <span className="relative grid place-items-center">
        {icon ?? <t.icon className="size-icon-lg" />}
        {ink && <span aria-hidden className="absolute -bottom-1 h-[3px] w-5 rounded-full ring-1 ring-black/15 dark:ring-white/25" style={{ background: ink }} />}
      </span>
      {named && name}
    </Button>
  );
}

/** The narrow half of a tool that stands for several: opens the others. */
const caret = 'h-8 w-5 rounded-l-none px-0';

/** Select and Hand: the button is whichever was used last. */
function SelectTool({ named }: { named: boolean }) {
  const tool = useStore((s) => s.tool);
  const last = useRef<Tool>('pointer');
  if (tool === 'pointer' || tool === 'hand') last.current = tool;
  const on = tool === last.current;
  const t = T[last.current];
  const items: MenuItem[] = [T.pointer, T.hand].map((m) => ({
    label: m.name,
    icon: <m.icon className="size-icon-md" />,
    shortcut: keyHint(m.key),
    checked: on && m === t,
    onSelect: () => pick(m.tool),
  }));
  return (
    <div className="flex shrink-0">
      <ToolButton t={t} named={named} on={on} className="rounded-r-none pr-1" />
      <MenuButton items={items} menuLabel="Select or Hand" aria-label="Select or Hand" tip="Select or Hand" pressed={on || undefined} aria-pressed={undefined} className={caret}>
        <ChevronDownIcon className="size-icon-sm" />
      </MenuButton>
    </div>
  );
}

const ShapePicture = ({ id }: { id: (typeof SHAPES)[number]['id'] }) => (
  <svg viewBox="-1 -1 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} className="size-icon-lg" aria-hidden>
    <path d={shapePath(id, 18, 18)} />
  </svg>
);

/** Shapes and Line: the button draws the one used last, the arrow picks another. */
function ShapeTool({ named }: { named: boolean }) {
  const tool = useStore((s) => s.tool);
  const shape = useStore((s) => s.shapeStyle.type);
  const outline = useStore((s) => s.shapeStyle.color);
  const pen = useStore((s) => s.penColor);
  const last = useRef<Tool>('shape');
  if (tool === 'shape' || tool === 'line') last.current = tool;
  const on = tool === last.current;
  const t = T[last.current];
  const [open, setOpen] = useState<'mouse' | 'keyboard' | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const ref = useDismiss(!!open, close);
  const button = useRef<HTMLButtonElement>(null);
  const choose = (act: () => void) => {
    close();
    button.current?.focus({ preventScroll: true });
    act();
  };
  // Line on its own row, then the shapes five to a row.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: i === 0 ? 1 : 5, ArrowUp: i > 0 && i < 6 ? -i : -5 }[e.key];
    if (e.key === 'Tab') close();
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    all[Math.min(all.length - 1, Math.max(0, i + step))]?.focus();
  };
  return (
    <div ref={ref} className="relative flex shrink-0">
      <ToolButton
        t={t}
        named={named}
        on={on}
        name={on && t === T.line ? 'Line' : t.name}
        icon={on && t === T.shape ? <ShapePicture id={shape} /> : undefined}
        ink={t === T.line ? pen : outline}
        className="rounded-r-none pr-1"
      />
      <Button
        ref={button}
        aria-label="Choose a shape"
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-pressed={undefined}
        tip="Choose a shape"
        pressed={on || !!open || undefined}
        className={caret}
        onClick={(e) => setOpen(open ? null : e.detail === 0 ? 'keyboard' : 'mouse')}
      >
        <ChevronDownIcon className="size-icon-sm" />
      </Button>
      {open && (
        <Popover role="menu" aria-label="Shapes" className="w-[12.25rem] p-1.5" onKeyDown={onKeyDown}>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={tool === 'line'}
            autoFocus={open === 'keyboard'}
            onClick={() => choose(() => pick('line'))}
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-ink hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:outline-accent-500"
          >
            <LineIcon className="size-icon-md" />
            <span className="flex-1">Line</span>
            {tool === 'line' && <CheckIcon className="size-icon-md text-accent-600 dark:text-accent-300" />}
            <span className="text-xs text-ink-faint">{keyHint('toolLine')}</span>
          </button>
          <div className="mt-1 grid grid-cols-5 gap-0.5 border-t border-line pt-1">
            {SHAPES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="menuitemradio"
                aria-checked={tool === 'shape' && s.id === shape}
                aria-label={s.label}
                {...tip(s.label)}
                onClick={() =>
                  choose(() => {
                    useStore.getState().setShapeStyle({ type: s.id });
                    pick('shape');
                  })
                }
                className={cx(
                  'grid h-8 place-items-center rounded-md text-ink hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:outline-accent-500',
                  tool === 'shape' && s.id === shape && 'bg-accent-500/14 text-accent-700 dark:text-accent-300',
                )}
              >
                <ShapePicture id={s.id} />
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/** Tools the bar has no room for. */
function MoreTools({ tools }: { tools: Tool[] }) {
  const tool = useStore((s) => s.tool);
  const all = tools.flatMap((t): Tool[] => (t === 'shape' ? ['shape', 'line'] : [t]));
  const on = all.includes(tool);
  const Icon = on ? T[tool].icon : MoreIcon;
  return (
    <MenuButton
      items={all.map((t) => {
        const M = T[t].icon;
        return { label: T[t].name, icon: <M className="size-icon-md" />, shortcut: keyHint(T[t].key), checked: tool === t, onSelect: () => pick(t) };
      })}
      aria-label={on ? `More tools, ${T[tool].name} is on` : 'More tools'}
      tip="More tools"
      pressed={on || undefined}
      aria-pressed={undefined}
      className={cx('h-8 px-0', on ? 'w-12 gap-0.5' : 'w-8')}
    >
      <Icon className="size-icon-lg" />
      {/* The tool in use stands in for the menu's icon: the arrow says there are more. */}
      {on && <ChevronDownIcon className="size-icon-sm" />}
    </MenuButton>
  );
}

/** The marking tools: the last `hidden` of them are in a More menu. */
export function MarkTools({ named, hidden }: { named: boolean; hidden: number }) {
  const tool = useStore((s) => s.tool);
  const pen = useStore((s) => s.penColor);
  const highlight = useStore((s) => s.highlightColor);
  const text = useStore((s) => s.textStyle.color);
  const ink: Partial<Record<Tool, string>> = { pen, highlighter: highlight, text };
  const shown = BAR.slice(0, BAR.length - hidden);
  return (
    <div role="toolbar" aria-label="Marking tools" className="flex shrink-0 items-center gap-0.5">
      {shown.map((id) =>
        id === 'pointer' ? (
          <SelectTool key={id} named={named} />
        ) : id === 'shape' ? (
          <ShapeTool key={id} named={named} />
        ) : (
          <ToolButton key={id} t={T[id]} named={named} on={tool === id} ink={ink[id]} />
        ),
      )}
      {hidden > 0 && <MoreTools tools={BAR.slice(-hidden)} />}
    </div>
  );
}

/** The chosen tool's colour and thickness. Its place is kept when there is nothing to choose, so nothing moves. */
/** `reserve`: keep the room for the widest options, so switching tools doesn't move what follows. */
export function ToolStyle({ reserve = true }: { reserve?: boolean }) {
  const tool = useStore((s) => s.tool);
  const pen = useStore((s) => s.penColor);
  const highlight = useStore((s) => s.highlightColor);
  const shape = useStore((s) => s.shapeStyle);
  const { setInkColor, setShapeStyle } = useStore.getState();
  const color = tool === 'highlighter' ? highlight : pen;
  return (
    <div className={cx('flex shrink-0 items-center', reserve && 'w-[9.75rem]')}>
      {INK.includes(tool) && (
        <div key="ink" className="anim-fade flex items-center border-l border-line-strong pl-1.5">
          <ColorPicker label={`${T[tool].name} colour`} value={color} palette={tool === 'highlighter' ? 'highlight' : 'ink'} onChange={setInkColor} />
          <ThicknessPicker tool={tool as StrokeTool} color={color} />
        </div>
      )}
      {tool === 'shape' && (
        <div key="shape" className="anim-fade flex items-center border-l border-line-strong pl-1.5">
          <ColorPicker label="Outline colour" value={shape.color} palette="ink" onChange={(c) => setShapeStyle({ color: c })} />
          <ThicknessPicker tool="shape" color={shape.color} />
          <ColorPicker
            label="Fill colour"
            value={shape.fill}
            palette="fill"
            onChange={(fill) => setShapeStyle({ fill })}
            onNone={() => setShapeStyle({ fill: null })}
            trigger={<span className="h-5 w-5 rounded ring-1 ring-black/25" style={{ background: shape.fill ?? NO_COLOR }} />}
          />
        </div>
      )}
    </div>
  );
}
