import type { ReactNode } from 'react';
import { pickAndInsert, pickAndOpen, saveCopy } from '../../actions';
import { addBlankPage } from '../../pageTools';
import { getActiveDoc, useStore, type Dialog, type Doc } from '../../store';
import { haptic } from '../../lib/haptics';
import {
  CompressIcon,
  CropIcon,
  DropletIcon,
  ExtractIcon,
  FilePlusIcon,
  FolderIcon,
  HashIcon,
  ImageIcon,
  LockIcon,
  MergeIcon,
  PlusIcon,
  RotateRightIcon,
  SaveIcon,
  SparklesIcon,
  TrashIcon,
  UnlockIcon,
} from '../icons';
import type { Tone } from './parts';

/**
 * Every tool the phone offers, in one list: the home screen shows the favourites, the
 * Tools tab and a file's Tools sheet show them by group.
 */
export interface PhoneTool {
  id: string;
  label: string;
  tone: Tone;
  icon: ReactNode;
  group: 'Create' | 'Pages' | 'Add to pages' | 'Shrink & protect';
  /** Works on an open file (asks which one when started from the home screen). */
  needsFile: boolean;
  run: () => void;
}

const icon = (C: (p: { width: number; height: number }) => ReactNode) => <C width={26} height={26} />;
const open = (d: Dialog) => () => useStore.getState().setDialog(d);

/** The page in view, or the selected pages in the Pages view. */
export function currentPages(doc: Doc | undefined = getActiveDoc()): Set<string> {
  if (!doc) return new Set();
  const sel = useStore.getState().selected;
  if (doc.view === 'pages' && sel.size) return new Set(sel);
  const p = doc.pages[Math.min(doc.readIndex, doc.pages.length - 1)];
  return new Set(p ? [p.id] : []);
}

/** Right after the page in view. */
const afterCurrent = () => {
  const doc = getActiveDoc();
  return doc ? Math.min(doc.readIndex + 1, doc.pages.length) : undefined;
};

export const PHONE_TOOLS: PhoneTool[] = [
  { id: 'open', label: 'Open PDF', tone: 'blue', icon: icon(FolderIcon), group: 'Create', needsFile: false, run: () => pickAndOpen() },
  { id: 'photos', label: 'Photos to PDF', tone: 'pink', icon: icon(ImageIcon), group: 'Create', needsFile: false, run: open('imagesToPdf') },
  { id: 'merge', label: 'Merge PDFs', tone: 'sky', icon: icon(MergeIcon), group: 'Create', needsFile: false, run: open('merge') },
  { id: 'unlock', label: 'Unlock PDF', tone: 'amber', icon: icon(UnlockIcon), group: 'Shrink & protect', needsFile: false, run: open('unlock') },

  { id: 'addPages', label: 'Add pages', tone: 'sky', icon: icon(PlusIcon), group: 'Pages', needsFile: true, run: () => pickAndInsert(afterCurrent()) },
  { id: 'blank', label: 'Blank page', tone: 'slate', icon: icon(FilePlusIcon), group: 'Pages', needsFile: true, run: () => addBlankPage(afterCurrent()) },
  {
    id: 'rotate',
    label: 'Rotate page',
    tone: 'sky',
    icon: icon(RotateRightIcon),
    group: 'Pages',
    needsFile: true,
    run: () => useStore.getState().rotate(currentPages(), 90),
  },
  {
    id: 'delete',
    label: 'Delete page',
    tone: 'rose',
    icon: icon(TrashIcon),
    group: 'Pages',
    needsFile: true,
    run: () => {
      const ids = currentPages();
      const doc = getActiveDoc();
      if (!doc || !ids.size || ids.size >= doc.pages.length) return useStore.getState().toast('info', "A PDF needs at least one page.");
      useStore.getState().remove(ids);
      haptic.warning();
      useStore.getState().toast('info', ids.size === 1 ? 'Page deleted. Undo brings it back.' : `${ids.size} pages deleted. Undo brings them back.`);
    },
  },
  { id: 'extract', label: 'Extract pages', tone: 'emerald', icon: icon(ExtractIcon), group: 'Pages', needsFile: true, run: open('extract') },
  { id: 'crop', label: 'Crop & straighten', tone: 'teal', icon: icon(CropIcon), group: 'Pages', needsFile: true, run: open('crop') },
  { id: 'enhance', label: 'Enhance scan', tone: 'indigo', icon: icon(SparklesIcon), group: 'Pages', needsFile: true, run: open('enhance') },

  { id: 'numbers', label: 'Page numbers', tone: 'violet', icon: icon(HashIcon), group: 'Add to pages', needsFile: true, run: open('pageNumbers') },
  { id: 'watermark', label: 'Watermark', tone: 'blue', icon: icon(DropletIcon), group: 'Add to pages', needsFile: true, run: open('watermark') },

  { id: 'compress', label: 'Compress', tone: 'emerald', icon: icon(CompressIcon), group: 'Shrink & protect', needsFile: true, run: open('compress') },
  { id: 'lock', label: 'Add password', tone: 'orange', icon: icon(LockIcon), group: 'Shrink & protect', needsFile: true, run: open('lock') },
  { id: 'saveCopy', label: 'Save a copy', tone: 'slate', icon: icon(SaveIcon), group: 'Shrink & protect', needsFile: true, run: () => saveCopy() },
];

export const toolById = (id: string) => PHONE_TOOLS.find((t) => t.id === id)!;

/** The home screen's row: what people reach for most. */
export const FAVOURITES = ['open', 'photos', 'merge', 'compress', 'numbers', 'watermark', 'lock', 'unlock'];

export const GROUPS: PhoneTool['group'][] = ['Create', 'Pages', 'Add to pages', 'Shrink & protect'];
