import type { ReactNode } from 'react';
import { usePref } from '../lib/prefs';
import { keyHint } from '../lib/shortcuts';
import { TONE, TOOLS, useToolContext, type Tool, type ToolContext, type ToolId } from '../lib/tools';
import { useStore, type Doc, type View } from '../store';
import { BookIcon, ChevronDownIcon, GridIcon, MoreIcon, PlusIcon } from './icons';
import { MARK_HIDEABLE, MarkTools, ToolStyle } from './MarkTools';
import { MenuButton } from './parts/Menu';
import { useFit } from './useFit';
import { Button, Divider, Segmented, cx, type MenuItem } from './ui';
import { PageNav, ThumbControls, ZoomControls } from './ViewControls';

/** What a bar gives up, one after the other, until it fits; `hide` puts one more tool into the More menu. */
type Give = 'slider' | 'names' | 'words' | 'arrows' | 'style' | 'fit' | 'zoom' | 'hide' | 'total';

/** The bar's measure: which things it has given up at the level that fits. */
function useGiving(order: Give[], key: string) {
  const names = usePref('toolNames');
  // `always`: names stay and tools go into More instead. `never`: they are gone from the start.
  const steps = names === 'auto' ? order : order.filter((g) => g !== 'names');
  const { ref, level } = useFit(steps.length + 1, `${key} ${names}`);
  const given = steps.slice(0, level);
  return {
    ref,
    gave: (g: Give) => given.includes(g) || (g === 'names' && names === 'never'),
    hidden: given.filter((g) => g === 'hide').length,
  };
}

const bar = 'flex h-11 min-w-0 items-center gap-1 px-2';
const room = <div data-room className="min-w-2 flex-1" />;

function ViewSwitch({ view, words }: { view: View; words: boolean }) {
  const label = (icon: ReactNode, text: string) => (
    <>
      {icon}
      <span className={words ? undefined : 'sr-only'}>{text}</span>
    </>
  );
  return (
    <Segmented
      label="View"
      className="shrink-0"
      value={view}
      onChange={(v) => useStore.getState().setView(v)}
      options={[
        { value: 'read', label: label(<BookIcon className="size-icon-md" />, 'Read') },
        { value: 'pages', label: label(<GridIcon className="size-icon-md" />, 'Pages') },
      ]}
    />
  );
}

/** Hover text: what it would do and to which pages, or why it can't. */
function toolTip(t: Tool, ctx: ToolContext) {
  const why = t.reason(ctx);
  return { tip: why ? t.name.replace('…', '') : t.hint(ctx), shortcut: t.shortcut, why, disabled: !!why };
}

const INSERT: [ToolId, string][] = [
  ['insertBlank', 'Blank page'],
  ['insertPages', 'Pages from open files…'],
  ['insertFiles', 'PDF or image from computer…'],
  ['insertImages', 'Images as pages…'],
];

const asItem = (t: Tool, ctx: ToolContext, label = t.name): MenuItem => ({
  label,
  icon: <t.icon className={cx('size-icon-md', TONE[t.group])} />,
  shortcut: t.shortcut && keyHint(t.shortcut),
  disabled: !!t.reason(ctx),
  why: t.reason(ctx),
  onSelect: () => t.run(),
});

/** In order; the ones at the end go into the More menu first. Delete stands apart and never goes there. */
const PAGE_TOOLS: ToolId[] = ['rotateLeft', 'rotateRight', 'duplicate', 'extractSelected', 'crop', 'enhance'];
const PAGES_GIVE: Give[] = ['slider', 'names', 'words', 'fit', ...PAGE_TOOLS.slice(2).map(() => 'hide' as const)];

function PageTool({ t, ctx, named, className }: { t: Tool; ctx: ToolContext; named: boolean; className?: string }) {
  return (
    <Button {...toolTip(t, ctx)} aria-label={t.shortName} onClick={() => t.run()} className={cx('h-8', named ? 'px-2' : 'w-8 px-0', className)}>
      <t.icon className={cx('size-icon-lg', TONE[t.group])} />
      {named && t.shortName}
    </Button>
  );
}

/** Pages: what can be done to the selected pages, else the one in the preview. */
function PagesBar() {
  const ctx = useToolContext();
  const { ref, gave, hidden } = useGiving(PAGES_GIVE, 'pages');
  const names = usePref('toolNames');
  const named = !gave('names');
  const shown = PAGE_TOOLS.slice(0, PAGE_TOOLS.length - hidden);
  return (
    <div ref={ref} className={bar}>
      <ViewSwitch view="pages" words={!gave('words')} />
      <Divider />
      <div role="toolbar" aria-label="Page tools" className="flex shrink-0 items-center gap-0.5">
        <MenuButton
          items={() => INSERT.map(([id, label]) => asItem(TOOLS[id], ctx, label))}
          menuLabel="Insert"
          aria-label="Insert pages"
          tip={ctx.what ? `Insert pages after ${ctx.what}` : 'Insert pages at the end'}
          className="h-8 px-2"
        >
          <PlusIcon className="size-icon-lg text-tool-arrange" />
          {(named || (!gave('words') && names !== 'never')) && 'Insert'}
          <ChevronDownIcon className="size-icon-sm -mr-0.5 text-ink-muted" />
        </MenuButton>
        {shown.map((id) => (
          <PageTool key={id} t={TOOLS[id]} ctx={ctx} named={named} />
        ))}
        {hidden > 0 && (
          <MenuButton items={() => PAGE_TOOLS.slice(-hidden).map((id) => asItem(TOOLS[id], ctx))} aria-label="More page tools" tip="More page tools" className="h-8 w-8 px-0">
            <MoreIcon className="size-icon-lg" />
          </MenuButton>
        )}
        <PageTool t={TOOLS.deletePages} ctx={ctx} named={named} className="ml-5" />
      </div>
      {room}
      <ThumbControls slider={!gave('slider')} fit={!gave('fit')} />
    </div>
  );
}

const READ_GIVE: Give[] = ['names', 'words', 'arrows', 'style', 'zoom', ...Array.from({ length: MARK_HIDEABLE }, () => 'hide' as const), 'total'];

/** Read: marking tools with the chosen one's colour beside them, then the page and the zoom. */
function ReadBar({ doc }: { doc: Doc }) {
  // Without its reserved room the colour options' width depends on the tool, so the tool is part of the measure.
  const tool = useStore((s) => s.tool);
  const { ref, gave, hidden } = useGiving(READ_GIVE, `read ${String(doc.pages.length).length} ${tool}`);
  return (
    <div ref={ref} className={bar}>
      <ViewSwitch view="read" words={!gave('words')} />
      <Divider />
      <MarkTools named={!gave('names')} hidden={hidden} />
      <ToolStyle reserve={!gave('style')} />
      {room}
      <PageNav doc={doc} arrows={!gave('arrows')} total={!gave('total')} />
      <Divider />
      <ZoomControls buttons={!gave('zoom')} />
    </div>
  );
}

/** The second bar: the view, then that view's own tools. */
export function DocToolbar({ doc }: { doc: Doc }) {
  // Above the page below it: its menus open over the page (the faded-in colour options are their own layer, so their z-index alone can't).
  return <div className="relative z-20 shrink-0 border-b border-line bg-panel">{doc.view === 'read' && doc.pages.length > 0 ? <ReadBar doc={doc} /> : <PagesBar />}</div>;
}
