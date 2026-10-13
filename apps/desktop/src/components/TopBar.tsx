import { useCallback, useState, type ReactNode } from 'react';
import { exportSelected, imagesToPdf, pickAndOpen, printActive, save, saveCopy } from '../actions';
import { actionTargets, describeTargets, useActionTargets, useActiveDoc, useStore } from '../store';
import {
  ChevronDownIcon,
  DownloadIcon,
  ExtractIcon,
  FilesIcon,
  FolderIcon,
  HashIcon,
  ImageIcon,
  MergeIcon,
  PanelRightIcon,
  PrinterIcon,
  RedoIcon,
  RotateRightIcon,
  SaveIcon,
  ScissorsIcon,
  SettingsIcon,
  SidebarIcon,
  ToolsIcon,
  TrashIcon,
  UndoIcon,
} from './icons';
import { Button, Divider, IconButton, MenuList, cx, useDismiss, type MenuItem } from './ui';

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
      title={title ?? label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'group flex h-11 min-w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 text-xs font-medium',
        'transition-[background-color,color,transform] duration-150 enabled:active:scale-[0.96] disabled:opacity-40',
        pressed ? 'bg-accent-500/14 text-accent-700 dark:text-accent-300' : 'text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink',
      )}
    >
      <span className={cx('transition-transform duration-200 group-enabled:group-hover:-translate-y-px', tone)}>{icon}</span>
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
  const { undo, redo, setDialog, setSidebarOpen, setPreviewOpen, rotate, remove } = useStore.getState();

  const tools = useMenu();
  const exportMenu = useMenu();
  const hasPages = (doc?.pages.length ?? 0) > 0;
  const selectedCount = selected.size;
  const numbersOn = !!doc?.numbers;
  const inPages = doc?.view !== 'read';
  const targetState = useActionTargets();
  const targets = inPages ? actionTargets(targetState) : new Set<string>();
  const targetText = describeTargets(targetState);

  const toolItems: (MenuItem | 'sep')[] = [
    { label: 'Merge PDFs…', icon: <MergeIcon width={15} className="text-accent-500" />, onSelect: () => setDialog('merge') },
    { label: 'Split…', icon: <ScissorsIcon width={15} className="text-amber-500" />, disabled: !hasPages, onSelect: () => setDialog('split') },
    { label: 'Extract pages…', icon: <ExtractIcon width={15} className="text-emerald-500" />, disabled: !hasPages, onSelect: () => setDialog('extract') },
    { label: 'Insert pages…', icon: <FilesIcon width={15} className="text-sky-500" />, disabled: !doc, onSelect: () => setDialog('insert') },
    { label: 'Images to PDF…', icon: <ImageIcon width={15} className="text-pink-500" />, onSelect: () => imagesToPdf() },
    {
      label: numbersOn ? 'Page numbers (on)…' : 'Page numbers…',
      icon: <HashIcon width={15} className="text-violet-500" />,
      disabled: !hasPages,
      onSelect: () => setDialog('pageNumbers'),
    },
  ];

  return (
    <header className="@container shrink-0 bg-canvas">
      <div className="flex h-14 min-w-0 items-center gap-1 px-2">
        {/* Each panel's toggle sits on its own side: files on the left, preview on the right. */}
        <IconButton
          label={sidebarOpen ? 'Hide files panel' : 'Show files panel'}
          pressed={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          <SidebarIcon width={17} height={17} />
        </IconButton>
        <Brand />

        {/* The main call to action only while nothing is open; then Save is the one primary button. */}
        <Button
          variant={hasDocs ? 'outline' : 'primary'}
          onClick={() => pickAndOpen()}
          title="Open PDFs or images (Ctrl+O)"
          className="h-9 px-3"
        >
          <FolderIcon width={16} height={16} />
          <span className="@max-[40rem]:hidden">Open</span>
        </Button>

        <Divider />

        <IconButton label="Undo (Ctrl+Z)" disabled={!doc?.past.length} onClick={undo}>
          <UndoIcon width={17} height={17} />
        </IconButton>
        <IconButton label="Redo (Ctrl+Y)" disabled={!doc?.future.length} onClick={redo}>
          <RedoIcon width={17} height={17} />
        </IconButton>

        <Divider />

        {/* Quick tools for the common jobs (wide windows only). */}
        <div className="flex items-center gap-0.5 @max-[66rem]:hidden">
          <ToolButton label="Insert" tone="text-sky-500" icon={<FilesIcon width={18} height={18} />} disabled={!doc} onClick={() => setDialog('insert')} title="Insert pages from open files or your computer" />
          <ToolButton
            label="Rotate"
            tone="text-sky-500"
            icon={<RotateRightIcon width={18} height={18} />}
            disabled={!targets.size}
            onClick={(e) => rotate(targets, e.shiftKey ? -90 : 90)}
            title={targets.size ? `Rotate ${targetText} right (R) · Shift+click: left` : 'Select pages to rotate'}
          />
          <ToolButton
            label="Delete"
            tone="text-rose-500"
            icon={<TrashIcon width={18} height={18} />}
            disabled={!targets.size}
            onClick={() => remove(targets)}
            title={targets.size ? `Delete ${targetText} (Del)` : 'Select pages to delete'}
          />
          <ToolButton
            label="Numbers"
            tone="text-violet-500"
            icon={<HashIcon width={18} height={18} />}
            disabled={!hasPages}
            pressed={numbersOn}
            onClick={() => setDialog('pageNumbers')}
            title={numbersOn ? 'Page numbers are on (added when you save)' : 'Add page numbers'}
          />
          <ToolButton label="Split" tone="text-amber-500" icon={<ScissorsIcon width={18} height={18} />} disabled={!hasPages} onClick={() => setDialog('split')} />
          <ToolButton label="Extract" tone="text-emerald-500" icon={<ExtractIcon width={18} height={18} />} disabled={!hasPages} onClick={() => setDialog('extract')} />
        </div>

        <div ref={tools.ref} className="relative">
          <Button onClick={() => tools.setOpen((o) => !o)} aria-expanded={tools.open} pressed={tools.open} title="All tools">
            <ToolsIcon width={16} height={16} />
            <span className="@max-[40rem]:hidden">Tools</span>
            <ChevronDownIcon width={14} height={14} className="-mr-0.5 text-ink-muted" />
          </Button>
          {tools.open && (
            <div className="absolute top-full left-0 z-30 mt-1.5">
              <MenuList onClose={tools.close} items={toolItems} />
            </div>
          )}
        </div>

        {numbersOn && (
          <Button pressed onClick={() => setDialog('pageNumbers')} title="Page numbers are added when you save" className="@min-[66rem]:hidden">
            <HashIcon width={15} height={15} />
            <span className="@max-[52rem]:hidden">Numbers on</span>
          </Button>
        )}

        <div className="min-w-2 flex-1" />

        {hasDocs && (
          <IconButton
            label={previewOpen ? 'Hide preview panel' : 'Show preview panel'}
            pressed={previewOpen}
            disabled={!inPages}
            onClick={() => setPreviewOpen(!previewOpen)}
          >
            <PanelRightIcon width={17} height={17} />
          </IconButton>
        )}
        <IconButton label="Settings" onClick={() => setDialog('settings')}>
          <SettingsIcon width={17} height={17} />
        </IconButton>

        <div ref={exportMenu.ref} className="relative ml-1 flex shrink-0">
          <Button
            variant="primary"
            className="h-9 rounded-r-none pr-3 pl-3"
            disabled={!hasPages}
            onClick={() => save()}
            title={doc?.path ? 'Save changes to the file (Ctrl+S)' : 'Save as a PDF file (Ctrl+S)'}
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
            <ChevronDownIcon width={15} height={15} />
          </Button>
          {exportMenu.open && (
            <div className="absolute top-full right-0 z-30 mt-1.5">
              <MenuList
                onClose={exportMenu.close}
                items={[
                  {
                    label: doc?.path ? 'Save (replace original)' : 'Save…',
                    icon: <SaveIcon width={15} />,
                    shortcut: 'Ctrl+S',
                    onSelect: save,
                  },
                  { label: 'Save a copy…', icon: <DownloadIcon width={15} />, shortcut: 'Ctrl+Shift+S', onSelect: saveCopy },
                  {
                    label: selectedCount ? `Export ${selectedCount} selected pages` : 'Export selected pages',
                    icon: <ExtractIcon width={15} />,
                    shortcut: 'Ctrl+E',
                    disabled: !selectedCount,
                    onSelect: exportSelected,
                  },
                  'sep',
                  { label: 'Split into files…', icon: <ScissorsIcon width={15} />, onSelect: () => setDialog('split') },
                  'sep',
                  { label: 'Print…', icon: <PrinterIcon width={15} />, shortcut: 'Ctrl+P', onSelect: printActive },
                ]}
              />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
