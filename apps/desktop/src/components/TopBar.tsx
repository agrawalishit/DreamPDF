import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { keyHint } from '../lib/shortcuts';
import { keyLabel } from '../lib/shortcuts';

/** Header width (px) below which the quick tools move into the More tools menu. */
const QUICK_TOOLS_MIN = 1180;
import { exportSelected, pickAndOpen, printActive, quitApp, save, saveCopy } from '../actions';
import { installUpdate } from '../lib/updates';
import { isTauri } from '../lib/fileAccess';
import { actionTargets, describeTargets, useActionTargets, useActiveDoc, useStore } from '../store';
import {
  ChevronDownIcon,
  CompressIcon,
  CropIcon,
  DownloadIcon,
  DropletIcon,
  ExtractIcon,
  FilesIcon,
  FolderIcon,
  HashIcon,
  ImageDownIcon,
  ImageIcon,
  LockIcon,
  MergeIcon,
  PanelRightIcon,
  PowerIcon,
  PrinterIcon,
  RedoIcon,
  RotateLeftIcon,
  RotateRightIcon,
  SaveIcon,
  ScissorsIcon,
  SettingsIcon,
  SidebarIcon,
  SparklesIcon,
  ToolsIcon,
  TrashIcon,
  UndoIcon,
  UnlockIcon,
  FilePlusIcon,
} from './icons';
import { addBlankPage } from '../pageTools';
import { Button, Divider, IconButton, MenuList, cx, useDismiss, type MenuItem } from './ui';
import { tip } from './parts/tip';

function useMenu() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return { open, setOpen, close, ref };
}

/** Icon-over-label toolbar button with a coloured icon. */
function ToolButton({
  label,
  icon,
  tone,
  onClick,
  disabled,
  title,
  pressed,
}: {
  label: string;
  icon: ReactNode;
  tone: string;
  onClick: (e: React.MouseEvent) => void;
  disabled?: boolean;
  title?: string;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      {...tip(title ?? label)}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'group flex h-11 min-w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs font-medium',
        'transition-[background-color,color,transform] duration-fast enabled:active:scale-[0.96] disabled:opacity-40',
        pressed ? 'bg-accent-500/14 text-accent-700 dark:text-accent-300' : 'text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink',
      )}
    >
      <span className={cx('transition-transform duration-mid group-enabled:group-hover:-translate-y-px', tone)}>{icon}</span>
      {label}
    </button>
  );
}

/** App mark: a gradient tile, like the window icon. */
function Brand() {
  return (
    <div className="mr-1 flex shrink-0 items-center gap-2.5 pl-1">
      <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-gradient-to-br from-accent-400 via-accent-500 to-accent-700 text-[15px] font-bold text-white shadow-md shadow-accent-600/30">
        D
      </span>
      <span className="text-[14px] font-semibold text-ink @max-[72rem]:hidden">DreamPDF</span>
    </div>
  );
}

/**
 * Header: brand · open · history · quick tools · Tools menu ··· panels · settings · save.
 * It's a size container: the quick tools and labels drop out as the window narrows
 * (everything stays reachable through Tools), and Save never shrinks.
 */
export function TopBar() {
  const doc = useActiveDoc();
  const hasDocs = useStore((s) => s.docs.length > 0);
  const selected = useStore((s) => s.selected);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const previewOpen = useStore((s) => s.previewOpen);
  const update = useStore((s) => s.update);
  const printPinned = useStore((s) => s.printPinned);
  const railOpen = useStore((s) => s.railOpen);
  const { undo, redo, setDialog, setSidebarOpen, setPreviewOpen, setRailOpen, setPrintPinned, rotate, remove } = useStore.getState();

  const tools = useMenu();
  const exportMenu = useMenu();
  const hasPages = (doc?.pages.length ?? 0) > 0;
  const selectedCount = selected.size;
  const numbersOn = !!doc?.numbers;
  const watermarkOn = !!doc?.watermark;
  const inPages = doc?.view !== 'read';
  const targetState = useActionTargets();
  const targets = inPages ? actionTargets(targetState) : new Set<string>();
  const targetText = describeTargets(targetState);

  // In the reader: the pages selected in its pages panel, else the page being read.
  const readTargets = (() => {
    if (inPages || !doc) return new Set<string>();
    const sel = doc.pages.filter((p) => selected.has(p.id));
    const cur = doc.pages[doc.readIndex];
    return new Set(sel.length ? sel.map((p) => p.id) : cur ? [cur.id] : []);
  })();
  const pageTargets = inPages ? targets : readTargets;
  const pageText = inPages
    ? targetText
    : selectedCount
      ? `${pageTargets.size} selected page${pageTargets.size === 1 ? '' : 's'}`
      : 'this page';

  // The quick tools sit in the bar when there is room; in a narrow window they move into
  // the More tools menu instead (never both).
  const header = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = header.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth < QUICK_TOOLS_MIN);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const quick: { item: MenuItem; short: string; tone: string; big: ReactNode; title: string }[] = [
    {
      item: { label: 'Rotate left', icon: <RotateLeftIcon width={16} height={16} className="text-tool-arrange" />, disabled: !pageTargets.size, onSelect: () => rotate(pageTargets, -90) },
      short: 'Rotate left',
      tone: 'text-tool-arrange',
      big: <RotateLeftIcon width={20} height={20} />,
      title: `Rotate ${pageText} left (${keyLabel('rotateLeft')})`,
    },
    {
      item: { label: 'Rotate right', icon: <RotateRightIcon width={16} height={16} className="text-tool-arrange" />, disabled: !pageTargets.size, onSelect: () => rotate(pageTargets, 90) },
      short: 'Rotate right',
      tone: 'text-tool-arrange',
      big: <RotateRightIcon width={20} height={20} />,
      title: `Rotate ${pageText} right (${keyLabel('rotateRight')})`,
    },
    {
      item: { label: 'Delete pages', icon: <TrashIcon width={16} height={16} className="text-tool-delete" />, disabled: !pageTargets.size, onSelect: () => remove(pageTargets) },
      short: 'Delete',
      tone: 'text-tool-delete',
      big: <TrashIcon width={20} height={20} />,
      title: `Delete ${pageText} (${keyLabel('delete')})`,
    },
    {
      item: { label: 'Insert pages…', icon: <FilesIcon width={16} height={16} className="text-tool-arrange" />, disabled: !doc, onSelect: () => setDialog('insert') },
      short: 'Insert',
      tone: 'text-tool-arrange',
      big: <FilesIcon width={20} height={20} />,
      title: 'Insert pages from open files or your computer',
    },
    {
      item: { label: 'Crop & straighten…', icon: <CropIcon width={16} height={16} className="text-tool-look" />, disabled: !hasPages, onSelect: () => setDialog('crop') },
      short: 'Crop',
      tone: 'text-tool-look',
      big: <CropIcon width={20} height={20} />,
      title: `Crop or straighten ${pageText}`,
    },
    {
      item: { label: 'Enhance for print…', icon: <SparklesIcon width={16} height={16} className="text-tool-look" />, disabled: !hasPages, onSelect: () => setDialog('enhance') },
      short: 'Enhance',
      tone: 'text-tool-look',
      big: <SparklesIcon width={20} height={20} />,
      title: `Clean up ${pageText} for printing`,
    },
    {
      item: {
        label: 'Compress PDF…',
        icon: <CompressIcon width={16} height={16} className="text-tool-new-file" />,
        disabled: !hasPages,
        onSelect: () => setDialog('compress'),
      },
      short: 'Compress',
      tone: 'text-tool-new-file',
      big: <CompressIcon width={20} height={20} />,
      title: 'Make the PDF smaller',
    },
  ];

  const moreItems: (MenuItem | 'sep')[] = [
    ...(narrow ? [...quick.map((q) => q.item), 'sep' as const] : []),
    { label: 'Add blank page', icon: <FilePlusIcon width={16} height={16} className="text-tool-arrange" />, disabled: !doc, onSelect: () => addBlankPage() },
    'sep',
    { label: 'Merge PDFs…', icon: <MergeIcon width={16} height={16} className="text-accent-500" />, onSelect: () => setDialog('merge') },
    { label: 'Split…', icon: <ScissorsIcon width={16} height={16} className="text-tool-new-file" />, disabled: !hasPages, onSelect: () => setDialog('split') },
    { label: 'Extract pages…', icon: <ExtractIcon width={16} height={16} className="text-tool-new-file" />, disabled: !hasPages, onSelect: () => setDialog('extract') },
    {
      label: numbersOn ? 'Page numbers (on)…' : 'Page numbers…',
      icon: <HashIcon width={16} height={16} className="text-tool-stamp" />,
      disabled: !hasPages,
      onSelect: () => setDialog('pageNumbers'),
    },
    {
      label: watermarkOn ? 'Watermark (on)…' : 'Watermark…',
      icon: <DropletIcon width={16} height={16} className="text-tool-stamp" />,
      disabled: !hasPages,
      onSelect: () => setDialog('watermark'),
    },
    'sep',
    { label: 'Lock with password…', icon: <LockIcon width={16} height={16} className="text-tool-secure" />, disabled: !hasPages, onSelect: () => setDialog('lock') },
    { label: 'Remove password…', icon: <UnlockIcon width={16} height={16} className="text-tool-secure" />, onSelect: () => setDialog('unlock') },
    'sep',
    { label: 'Images to PDF…', icon: <ImageIcon width={16} height={16} className="text-tool-new-file" />, onSelect: () => setDialog('imagesToPdf') },
    { label: 'PDF to images…', icon: <ImageDownIcon width={16} height={16} className="text-tool-new-file" />, disabled: !hasPages, onSelect: () => setDialog('toImages') },
  ];

  return (
    <header ref={header} className="@container shrink-0 bg-canvas">
      <div className="flex h-14 min-w-0 items-center gap-1 px-2">
        {/* Each panel's toggle sits on its own side: files on the left, preview on the right. */}
        <IconButton
          label={sidebarOpen ? 'Hide files panel' : 'Show files panel'}
          pressed={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          <SidebarIcon width={20} height={20} />
        </IconButton>
        <Brand />

        {/* The main call to action only while nothing is open; then Save is the one primary button. */}
        <Button
          variant={hasDocs ? 'outline' : 'primary'}
          onClick={() => pickAndOpen()}
          tip={`Open PDFs or images (${keyLabel('open')})`}
          className="h-9 px-3"
        >
          <FolderIcon width={16} height={16} />
          <span className="@max-[40rem]:hidden">Open</span>
        </Button>

        <Divider />

        <IconButton label={`Undo (${keyLabel('undo')})`} disabled={!doc?.past.length} onClick={undo}>
          <UndoIcon width={20} height={20} />
        </IconButton>
        <IconButton label={`Redo (${keyLabel('redo')})`} disabled={!doc?.future.length} onClick={redo}>
          <RedoIcon width={20} height={20} />
        </IconButton>

        <Divider />

        {!narrow && (
          <div className="flex items-center gap-0.5">
            {quick.map((q) => (
              <ToolButton
                key={q.short}
                label={q.short}
                tone={q.tone}
                icon={q.big}
                disabled={q.item.disabled}
                onClick={q.item.onSelect}
                title={q.title}
              />
            ))}
          </div>
        )}

        <div ref={tools.ref} className="relative">
          <Button onClick={() => tools.setOpen((o) => !o)} aria-expanded={tools.open} pressed={tools.open} tip="More tools">
            <ToolsIcon width={16} height={16} />
            <span className="@max-[40rem]:hidden">More tools</span>
            <ChevronDownIcon width={14} height={14} className="-mr-0.5 text-ink-muted" />
          </Button>
          {tools.open && (
            <div className="absolute top-full left-0 z-30 mt-1.5">
              <MenuList onClose={tools.close} items={moreItems} />
            </div>
          )}
        </div>

        {numbersOn && (
          <Button pressed onClick={() => setDialog('pageNumbers')} tip="Page numbers are added when you save">
            <HashIcon width={16} height={16} />
            <span className="@max-[86rem]:hidden">Numbers on</span>
          </Button>
        )}
        {watermarkOn && (
          <Button pressed onClick={() => setDialog('watermark')} tip="The watermark is added when you save">
            <DropletIcon width={16} height={16} />
            <span className="@max-[86rem]:hidden">Watermark on</span>
          </Button>
        )}

        <div className="min-w-2 flex-1" />

        {update && (
          <Button
            variant="outline"
            className="h-9 shrink-0 border-accent-500 px-2.5 text-accent-700 dark:text-accent-300"
            tip={update.notes ? `DreamPDF ${update.version}: ${update.notes}` : `Update to DreamPDF ${update.version}`}
            onClick={() => installUpdate()}
          >
            <DownloadIcon width={16} height={16} />
            <span className="@max-[60rem]:hidden">New update available</span>
          </Button>
        )}

        {hasDocs && (
          <IconButton
            label={
              inPages
                ? previewOpen
                  ? 'Hide preview panel'
                  : 'Show preview panel'
                : railOpen
                  ? 'Hide pages panel'
                  : 'Show pages panel'
            }
            pressed={inPages ? previewOpen : railOpen}
            onClick={() => (inPages ? setPreviewOpen(!previewOpen) : setRailOpen(!railOpen))}
          >
            <PanelRightIcon width={20} height={20} />
          </IconButton>
        )}
        {isTauri() && (
          <IconButton label="Quit DreamPDF" className="hover:text-tool-delete" onClick={() => quitApp()}>
            <PowerIcon width={20} height={20} />
          </IconButton>
        )}
        <IconButton label="Settings" onClick={() => setDialog('settings')}>
          <SettingsIcon width={20} height={20} />
        </IconButton>

        {printPinned && (
          <Button
            variant="outline"
            className="ml-1 h-9 px-3"
            disabled={!hasPages}
            onClick={() => printActive()}
            tip={`Print (${keyLabel('print')})`}
          >
            <PrinterIcon width={16} height={16} />
            <span className="@max-[52rem]:hidden">Print</span>
          </Button>
        )}

        <div ref={exportMenu.ref} className="relative ml-1 flex shrink-0">
          <Button
            variant="primary"
            className="h-9 rounded-r-none pr-3 pl-3"
            disabled={!hasPages}
            onClick={() => save()}
            tip={`${doc?.path ? 'Save changes to the file' : 'Save as a PDF file'} (${keyLabel('save')})`}
          >
            <SaveIcon width={16} height={16} /> Save
          </Button>
          <Button
            variant="primary"
            className={cx('h-9 w-7 rounded-l-none px-0', hasPages && 'border-l border-white/25')}
            disabled={!hasPages}
            aria-label="More save options"
            aria-expanded={exportMenu.open}
            onClick={() => exportMenu.setOpen((o) => !o)}
          >
            <ChevronDownIcon width={16} height={16} />
          </Button>
          {exportMenu.open && (
            <div className="absolute top-full right-0 z-30 mt-1.5">
              <MenuList
                onClose={exportMenu.close}
                items={[
                  {
                    label: doc?.path ? 'Save (replace original)' : 'Save…',
                    icon: <SaveIcon width={16} height={16} />,
                    shortcut: keyHint('save'),
                    onSelect: save,
                  },
                  { label: 'Save a copy…', icon: <DownloadIcon width={16} height={16} />, shortcut: keyHint('saveCopy'), onSelect: saveCopy },
                  {
                    label: selectedCount ? `Export ${selectedCount} selected pages` : 'Export selected pages',
                    icon: <ExtractIcon width={16} height={16} />,
                    shortcut: keyHint('exportSelected'),
                    disabled: !selectedCount,
                    onSelect: exportSelected,
                  },
                  'sep',
                  { label: 'Split into files…', icon: <ScissorsIcon width={16} height={16} />, onSelect: () => setDialog('split') },
                  'sep',
                  {
                    label: 'Print…',
                    icon: <PrinterIcon width={16} height={16} />,
                    shortcut: keyHint('print'),
                    onSelect: printActive,
                    pin: {
                      pinned: printPinned,
                      label: printPinned ? 'Unpin Print from the top bar' : 'Pin Print next to Save',
                      onToggle: () => setPrintPinned(!printPinned),
                    },
                  },
                ]}
              />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
