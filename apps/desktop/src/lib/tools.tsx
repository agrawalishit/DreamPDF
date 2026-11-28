import type { ReactNode, SVGProps } from 'react';
import { docFileName, exportPages, pickAndInsert } from '../actions';
import {
  BookIcon,
  CompressIcon,
  DuplicateIcon,
  CropIcon,
  DropletIcon,
  ExtractIcon,
  FilePlusIcon,
  FilesIcon,
  HashIcon,
  ImageDownIcon,
  ImageIcon,
  LockIcon,
  MergeIcon,
  PlusIcon,
  RotateLeftIcon,
  RotateRightIcon,
  ScissorsIcon,
  SparklesIcon,
  TrashIcon,
  UnlockIcon,
} from '../components/icons';
import { addBlankPage } from '../pageTools';
import { actionTargets, describeTargets, useActionTargets, useStore, type Dialog, type Doc, type State, type View } from '../store';
import { removePages } from './pageActions';
import type { ShortcutId } from './shortcuts';

/**
 * Every tool of the PC app, in one list: what it's called, what it acts on, whether it can run
 * now and why not. Toolbars, menus, panels and Home draw from this, so a tool is described once.
 * (Opening, saving, printing, undo and the marking tools aren't here: they're commands with one
 * fixed place each. The phone has its own list, with its own wording.)
 *
 *   const ctx = useToolContext();
 *   const t = TOOLS.rotateRight;
 *   const no = t.reason(ctx);          // undefined = it can run
 *   <Button disabled={!!no} tip={no ?? t.hint(ctx)} onClick={() => t.run()}>
 */

/** What a tool does to things; its colour follows. `view` only looks at something else. */
export type ToolGroup = 'arrange' | 'delete' | 'look' | 'newFile' | 'stamp' | 'secure' | 'view';
/** `pages` = some particular pages (selected, or the one in view), `file` = an open file with pages, `doc` = any open file. */
export type ToolNeeds = 'nothing' | 'doc' | 'file' | 'pages';

export interface ToolContext {
  /** The file being worked on; none at Home. */
  doc?: Doc;
  /** The pages a page tool acts on. */
  targets: Set<string>;
  /** Those pages in words: "page 5", "3 selected pages"; '' if there are none. */
  what: string;
}

export interface Tool {
  id: ToolId;
  /** As in a menu; "…" means it asks something first. */
  name: string;
  /** As under an icon. */
  shortName: string;
  /** One line for hover text, about the pages it would act on. */
  hint(ctx: ToolContext): string;
  group: ToolGroup;
  icon: (p: SVGProps<SVGSVGElement>) => ReactNode;
  needs: ToolNeeds;
  /** The views it belongs in. One that needs nothing also belongs on Home. */
  views: View[];
  /** Whether it belongs in a view's own toolbar, or in the Tools menu. */
  place: 'view' | 'menu';
  shortcut?: ShortcutId;
  /** Switched on for this file (page numbers, watermark). */
  isOn?(ctx: ToolContext): boolean;
  /** Why it can't run now, for hover text; undefined if it can. */
  reason(ctx: ToolContext): string | undefined;
  run(): void;
}

type Pick_ = Pick<State, 'selected' | 'previewId' | 'previewOpen' | 'docs' | 'activeId' | 'place'>;

/** What tools would act on: in Pages the selection, else the previewed page; in Read the selection, else the page being read. */
export function toolContext(s: Pick_ = useStore.getState()): ToolContext {
  const doc = s.place === 'home' ? undefined : s.docs.find((d) => d.id === s.activeId);
  if (!doc) return { targets: new Set(), what: '' };
  if (doc.view === 'pages') return { doc, targets: actionTargets(s), what: describeTargets(s) };
  const picked = doc.pages.filter((p) => s.selected.has(p.id));
  if (picked.length) return { doc, targets: new Set(picked.map((p) => p.id)), what: `${picked.length} selected page${picked.length === 1 ? '' : 's'}` };
  const page = doc.pages[Math.min(doc.readIndex, doc.pages.length - 1)];
  return page ? { doc, targets: new Set([page.id]), what: 'this page' } : { doc, targets: new Set(), what: '' };
}

/** The same, re-rendering when it changes. */
export const useToolContext = (): ToolContext => toolContext(useActionTargets());

/** A tool's chosen pages, in document order. */
const chosen = ({ doc, targets }: ToolContext) => doc?.pages.filter((p) => targets.has(p.id)) ?? [];

/** Where new pages go: after the last chosen page (or before the first), else at the end. */
function insertAt(side: 'before' | 'after' = 'after'): number {
  const { doc, targets } = toolContext();
  const at = doc?.pages.flatMap((p, i) => (targets.has(p.id) ? [i] : [])) ?? [];
  if (!at.length) return doc?.pages.length ?? 0;
  return side === 'before' ? at[0]! : at.at(-1)! + 1;
}

const open = (d: Exclude<Dialog, null>) => () => useStore.getState().setDialog(d);
/** Page dialogs start from the selection; with none, the page in view becomes it. */
const openOnPages = (d: Exclude<Dialog, null>) => () => {
  const s = useStore.getState();
  const [first] = chosen(toolContext());
  if (first && !s.selected.size) s.select(first.id, 'single');
  s.setDialog(d);
};
const onTargets = (act: (s: State, targets: Set<string>) => void) => () => {
  const { targets } = toolContext();
  if (targets.size) act(useStore.getState(), targets);
};

const reasonFor = (needs: ToolNeeds) => ({ doc, targets }: ToolContext): string | undefined => {
  if (needs === 'nothing') return undefined;
  if (!doc) return 'Open a file first';
  if (needs === 'doc') return undefined;
  if (!doc.pages.length) return 'This file has no pages';
  if (needs === 'pages' && !targets.size) return 'Select a page first';
  return undefined;
};

type Entry = Omit<Tool, 'id' | 'reason' | 'hint'> & { hint?: string | ((what: string) => string); reason?: Tool['reason'] };
const BOTH: View[] = ['read', 'pages'];

const ENTRIES = {
  // ---- arrange
  rotateLeft: {
    name: 'Rotate left', shortName: 'Rotate left', group: 'arrange', icon: RotateLeftIcon, needs: 'pages', views: ['pages'], place: 'view', shortcut: 'rotateLeft',
    hint: (w) => `Rotate ${w} left`, run: onTargets((s, t) => s.rotate(t, -90)),
  },
  rotateRight: {
    name: 'Rotate right', shortName: 'Rotate right', group: 'arrange', icon: RotateRightIcon, needs: 'pages', views: ['pages'], place: 'view', shortcut: 'rotateRight',
    hint: (w) => `Rotate ${w} right`, run: onTargets((s, t) => s.rotate(t, 90)),
  },
  duplicate: {
    name: 'Duplicate', shortName: 'Duplicate', group: 'arrange', icon: DuplicateIcon, needs: 'pages', views: ['pages'], place: 'view', shortcut: 'duplicate',
    hint: (w) => `Duplicate ${w}`, run: onTargets((s, t) => s.duplicate(t)),
  },
  insertPages: {
    name: 'Insert pages…', shortName: 'Insert', group: 'arrange', icon: FilesIcon, needs: 'doc', views: ['pages'], place: 'view',
    hint: 'Insert pages from open files or your computer', run: open('insert'),
  },
  insertBlank: {
    name: 'Add blank page', shortName: 'Blank page', group: 'arrange', icon: FilePlusIcon, needs: 'doc', views: ['pages'], place: 'view',
    hint: (w) => (w ? `Add a blank page after ${w}` : 'Add a blank page'), run: () => void addBlankPage(),
  },
  insertFiles: {
    name: 'PDF or image from computer…', shortName: 'From computer', group: 'arrange', icon: PlusIcon, needs: 'doc', views: ['pages'], place: 'view',
    hint: (w) => (w ? `Insert a file after ${w}` : 'Insert a file at the end'), run: () => void pickAndInsert(insertAt()),
  },
  insertBefore: {
    name: 'Insert files before…', shortName: 'Insert before', group: 'arrange', icon: PlusIcon, needs: 'pages', views: ['pages'], place: 'view',
    hint: (w) => `Insert files before ${w}`, run: () => void pickAndInsert(insertAt('before')),
  },
  insertAfter: {
    name: 'Insert files after…', shortName: 'Insert after', group: 'arrange', icon: PlusIcon, needs: 'pages', views: ['pages'], place: 'view',
    hint: (w) => `Insert files after ${w}`, run: () => void pickAndInsert(insertAt()),
  },
  insertImages: {
    name: 'Images as pages…', shortName: 'Images', group: 'arrange', icon: ImageIcon, needs: 'doc', views: ['pages'], place: 'view',
    hint: (w) => (w ? `Insert images as pages after ${w}` : 'Insert images as pages at the end'), run: () => void pickAndInsert(insertAt(), { imagesOnly: true }),
  },
  merge: {
    name: 'Merge PDFs…', shortName: 'Merge', group: 'newFile', icon: MergeIcon, needs: 'nothing', views: BOTH, place: 'menu',
    hint: 'Join several files into one', run: open('merge'),
  },

  // ---- delete
  deletePages: {
    name: 'Delete pages', shortName: 'Delete', group: 'delete', icon: TrashIcon, needs: 'pages', views: ['pages'], place: 'view', shortcut: 'delete',
    hint: (w) => `Delete ${w}`, run: onTargets((_, t) => removePages(t)),
  },

  // ---- look
  crop: {
    name: 'Crop & straighten…', shortName: 'Crop', group: 'look', icon: CropIcon, needs: 'file', views: ['pages'], place: 'view',
    hint: (w) => `Crop or straighten ${w || 'pages'}`, run: openOnPages('crop'),
  },
  enhance: {
    name: 'Enhance for print…', shortName: 'Enhance', group: 'look', icon: SparklesIcon, needs: 'file', views: ['pages'], place: 'view',
    hint: (w) => `Clean up ${w || 'pages'} for printing`, run: openOnPages('enhance'),
  },

  // ---- newFile
  extract: {
    name: 'Extract pages…', shortName: 'Extract', group: 'newFile', icon: ExtractIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Choose pages to save as a new PDF', run: open('extract'),
  },
  extractSelected: {
    name: 'Extract to new PDF', shortName: 'Extract', group: 'newFile', icon: ExtractIcon, needs: 'pages', views: ['pages'], place: 'view', shortcut: 'exportSelected',
    hint: (w) => `Save ${w} as a new PDF`,
    run() {
      const ctx = toolContext();
      void exportPages(chosen(ctx), docFileName(ctx.doc, ' (extract)'));
    },
  },
  split: {
    name: 'Split…', shortName: 'Split', group: 'newFile', icon: ScissorsIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Split into several files', run: open('split'),
  },
  compress: {
    name: 'Compress PDF…', shortName: 'Compress', group: 'newFile', icon: CompressIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Make the PDF smaller', run: open('compress'),
  },
  imagesToPdf: {
    name: 'Images to PDF…', shortName: 'Images to PDF', group: 'newFile', icon: ImageIcon, needs: 'nothing', views: BOTH, place: 'menu',
    hint: 'Make a PDF from photos or pictures', run: open('imagesToPdf'),
  },
  pdfToImages: {
    name: 'PDF to images…', shortName: 'PDF to images', group: 'newFile', icon: ImageDownIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Save pages as PNG or JPG images', run: open('toImages'),
  },
  savePagesAsImages: {
    name: 'Save as image…', shortName: 'As image', group: 'newFile', icon: ImageDownIcon, needs: 'pages', views: ['pages'], place: 'view',
    hint: (w) => `Save ${w} as a PNG or JPG image`, run: openOnPages('toImages'),
  },

  // ---- stamp
  pageNumbers: {
    name: 'Page numbers…', shortName: 'Page numbers', group: 'stamp', icon: HashIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Add page numbers when you save', isOn: ({ doc }) => !!doc?.numbers, run: open('pageNumbers'),
  },
  watermark: {
    name: 'Watermark…', shortName: 'Watermark', group: 'stamp', icon: DropletIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Add text across every page when you save', isOn: ({ doc }) => !!doc?.watermark, run: open('watermark'),
  },

  // ---- secure
  lock: {
    name: 'Lock with password…', shortName: 'Lock', group: 'secure', icon: LockIcon, needs: 'file', views: BOTH, place: 'menu',
    hint: 'Ask for a password to open the PDF', isOn: ({ doc }) => !!doc?.protection, run: open('lock'),
  },
  unlock: {
    name: 'Remove password…', shortName: 'Unlock', group: 'secure', icon: UnlockIcon, needs: 'nothing', views: BOTH, place: 'menu',
    hint: 'Save a PDF without its password', run: open('unlock'),
  },

  // ---- view
  read: {
    name: 'Open in reader', shortName: 'Read', group: 'view', icon: BookIcon, needs: 'file', views: ['pages'], place: 'view', shortcut: 'toggleView',
    hint: (w) => `Read from ${w || 'where you were'}`,
    run() {
      const { doc, targets } = toolContext();
      const i = doc?.pages.findIndex((p) => targets.has(p.id)) ?? -1;
      useStore.getState().setView('read', i >= 0 ? i : undefined);
    },
  },
} satisfies Record<string, Entry>;

export type ToolId = keyof typeof ENTRIES;

export const TOOLS = Object.fromEntries(
  Object.entries(ENTRIES as Record<string, Entry>).map(([id, e]) => {
    const { hint, reason, ...rest } = e;
    const tool: Tool = {
      ...rest,
      id: id as ToolId,
      hint: ({ what }) => (typeof hint === 'function' ? hint(what) : (hint ?? e.name)),
      reason: reason ?? reasonFor(e.needs),
    };
    return [id, tool];
  }),
) as Record<ToolId, Tool>;

export const ALL_TOOLS: Tool[] = Object.values(TOOLS);

/** The tools of a group, in order ("Tools" menu, Home). */
export const toolsIn = (group: ToolGroup): Tool[] => ALL_TOOLS.filter((t) => t.group === group);

/** The Tools menu: what works on whole files, by meaning. Two columns, read down and then across. */
export const TOOL_SECTIONS: { title: string; tools: Tool[] }[] = [
  { title: 'Combine and split', tools: [TOOLS.merge, TOOLS.split, TOOLS.extract] },
  { title: 'On every page', tools: [TOOLS.pageNumbers, TOOLS.watermark] },
  { title: 'Shrink and convert', tools: [TOOLS.compress, TOOLS.imagesToPdf, TOOLS.pdfToImages] },
  { title: 'Password', tools: [TOOLS.lock, TOOLS.unlock] },
];

/** A tool's colour, as a class for its icon. */
export const TONE: Record<ToolGroup, string> = {
  arrange: 'text-tool-arrange',
  delete: 'text-tool-delete',
  look: 'text-tool-look',
  newFile: 'text-tool-new-file',
  stamp: 'text-tool-stamp',
  secure: 'text-tool-secure',
  view: 'text-ink-muted',
};
