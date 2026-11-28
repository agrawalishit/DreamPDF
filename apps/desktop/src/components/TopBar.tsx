import type { ReactNode } from 'react';
import { exportSelected, pickAndOpen, printActive, quitApp, save, saveCopy } from '../actions';
import { isTauri } from '../lib/fileAccess';
import { usePref } from '../lib/prefs';
import { keyHint } from '../lib/shortcuts';
import { installUpdate } from '../lib/updates';
import { useActiveDoc, useStore, type Doc } from '../store';
import { Mark } from './Mark';
import { closeFind, openFind, useFind } from './FindBar';
import {
  ChevronDownIcon,
  DownloadIcon,
  ExtractIcon,
  FolderIcon,
  HomeIcon,
  InfoIcon,
  KeyboardIcon,
  PanelRightIcon,
  PowerIcon,
  PrinterIcon,
  RedoIcon,
  SaveIcon,
  SearchIcon,
  SettingsIcon,
  SidebarIcon,
  UndoIcon,
} from './icons';
import { openSettings } from '../lib/settingsNav';
import { MenuButton } from './parts/Menu';
import { tip } from './parts/tip';
import { ToolsButton } from './ToolsMenu';
import { Button, Divider, IconButton, MiddleTruncate, cx, type MenuItem } from './ui';

/** The app itself: Home, settings, about, quit. */
function LogoMenu({ doc }: { doc: Doc | undefined }) {
  const { setDialog, goHome } = useStore.getState();
  const items: (MenuItem | 'sep')[] = [
    { label: 'Home', icon: <HomeIcon className="size-icon-md" />, disabled: !doc, why: 'You are at Home', onSelect: goHome },
    'sep',
    { label: 'Settings', icon: <SettingsIcon className="size-icon-md" />, onSelect: () => setDialog('settings') },
    { label: 'Keyboard shortcuts', icon: <KeyboardIcon className="size-icon-md" />, shortcut: keyHint('shortcuts'), onSelect: () => setDialog('shortcuts') },
    { label: 'About DreamPDF', icon: <InfoIcon className="size-icon-md" />, onSelect: () => openSettings('About') },
    ...(isTauri() ? (['sep', { label: 'Quit', icon: <PowerIcon className="size-icon-md" />, onSelect: quitApp }] as const) : []),
  ];
  return (
    <>
      <MenuButton items={items} menuLabel="DreamPDF" aria-label="DreamPDF menu" tip="Home, settings and more" className="h-10 gap-2 px-1.5">
        <Mark />
        <span className="text-[14px] font-semibold text-ink @max-[64rem]:hidden">DreamPDF</span>
        <ChevronDownIcon className="size-icon-sm text-ink-muted" />
      </MenuButton>
    </>
  );
}

function FileName({ doc }: { doc: Doc }) {
  return (
    <div className="flex min-w-0 items-center justify-center gap-2 px-2 text-[13px] font-medium text-ink">
      <MiddleTruncate text={doc.name} title={doc.path ?? doc.name} tail={12} />
      {doc.dirty && (
        <span role="img" aria-label="Unsaved changes" className="grid size-4 shrink-0 place-items-center" {...tip('Unsaved changes')}>
          <span className="size-2 rounded-full bg-status" />
        </span>
      )}
    </div>
  );
}

function SaveButton({ doc }: { doc: Doc }) {
  const selected = useStore((s) => s.selected.size);
  const empty = doc.pages.length === 0;
  return (
    <div className="ml-1 flex shrink-0">
      <Button
        variant="primary"
        className="h-9 rounded-r-none px-3"
        disabled={empty}
        onClick={() => save()}
        tip={doc.path ? 'Save changes to the file' : 'Save as a PDF file'}
        shortcut="save"
        why="This file has no pages"
      >
        <SaveIcon className="size-icon-md" /> Save
      </Button>
      <MenuButton
        variant="primary"
        // It stays the one filled button, also while its menu is open.
        pressed={false}
        aria-pressed={undefined}
        className={cx('h-9 w-7 rounded-l-none px-0', !empty && 'border-l border-white/25')}
        disabled={empty}
        aria-label="More ways to save"
        tip="More ways to save"
        align="end"
        items={() => [
          { label: doc.path ? 'Save (replace original)' : 'Save…', icon: <SaveIcon className="size-icon-md" />, shortcut: keyHint('save'), onSelect: save },
          { label: 'Save a copy…', icon: <DownloadIcon className="size-icon-md" />, shortcut: keyHint('saveCopy'), onSelect: saveCopy },
          'sep',
          {
            label: selected ? `Save ${selected} selected page${selected === 1 ? '' : 's'} as a new PDF…` : 'Save selected pages as a new PDF…',
            icon: <ExtractIcon className="size-icon-md" />,
            shortcut: keyHint('exportSelected'),
            disabled: !selected,
            why: 'Select pages first',
            onSelect: exportSelected,
          },
        ]}
      >
        <ChevronDownIcon className="size-icon-md" />
      </MenuButton>
    </div>
  );
}

/** A button for this file: its icon, and its name when there is room. */
function Named({ label, name, icon, ...props }: { label: string; name: string; icon: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Button aria-label={label} tip={props.tip ?? label} className="h-9" {...props}>
      {icon}
      <span className={name}>{label}</span>
    </Button>
  );
}

/**
 * The same in both views: the app · open, undo, redo · the file's name · find, print, tools, save,
 * with each panel's button at its own side. It's a size container: names go as the window narrows,
 * the file's name takes what is left. Without a file there is only what can be used.
 */
export function TopBar() {
  const doc = useActiveDoc();
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const previewOpen = useStore((s) => s.previewOpen);
  const railOpen = useStore((s) => s.railOpen);
  const update = useStore((s) => s.update);
  const atHome = useStore((s) => s.place === 'home');
  const anyOpen = useStore((s) => s.docs.length > 0);
  const finding = useFind((s) => s.open);
  const names = usePref('toolNames');
  const { undo, redo, setSidebarOpen, setPreviewOpen, setRailOpen } = useStore.getState();

  const reading = doc?.view === 'read';
  const hasPages = !!doc?.pages.length;
  const panelOpen = reading ? railOpen : previewOpen;
  const panel = reading ? 'pages panel' : 'preview panel';
  const name = (room: string) => (names === 'never' ? 'hidden' : names === 'always' ? '@max-[40rem]:hidden' : room);
  // With tabs on top there is no files panel, and the page panel sits on the left: its button follows it.
  const tabsOnTop = usePref('fileTabs') === 'top';
  const panelButton = hasPages && (
    <IconButton
      label={`${panelOpen ? 'Hide' : 'Show'} ${panel}`}
      className={cx('h-9 w-9', !tabsOnTop && 'ml-1')}
      pressed={panelOpen}
      onClick={() => (reading ? setRailOpen(!railOpen) : setPreviewOpen(!previewOpen))}
    >
      {tabsOnTop ? <SidebarIcon className="size-icon-lg" /> : <PanelRightIcon className="size-icon-lg" />}
    </IconButton>
  );

  return (
    <header className="@container shrink-0 bg-canvas">
      <div className="grid h-14 min-w-0 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center px-2">
        <div className="flex items-center gap-1">
          {tabsOnTop ? (
            panelButton
          ) : (
            // No file open, no files panel: nothing for it to show.
            anyOpen && <IconButton label={sidebarOpen ? 'Hide files panel' : 'Show files panel'} className="h-9 w-9" pressed={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}>
              <SidebarIcon className="size-icon-lg" />
            </IconButton>
          )}
          <LogoMenu doc={doc} />
          <Divider />
          {/* Home has its own Open a file. */}
          {/* What comes with a file fades in rather than popping up (Home → file). */}
          {!atHome && (
            <span className="anim-fade flex">
              <Named label="Open" name={name('@max-[44rem]:hidden')} icon={<FolderIcon className="size-icon-lg" />} tip="Open PDFs or images" shortcut="open" onClick={() => pickAndOpen()} />
            </span>
          )}
          {doc && (
            <span className="anim-fade flex items-center gap-1">
              <IconButton label="Undo" shortcut="undo" why="Nothing to undo" className="h-9 w-9" disabled={!doc.past.length} onClick={undo}>
                <UndoIcon className="size-icon-lg" />
              </IconButton>
              <IconButton label="Redo" shortcut="redo" why="Nothing to redo" className="h-9 w-9" disabled={!doc.future.length} onClick={redo}>
                <RedoIcon className="size-icon-lg" />
              </IconButton>
            </span>
          )}
        </div>

        {doc ? <FileName doc={doc} /> : <span />}

        <div className="flex items-center justify-end gap-1">
          {update && (
            <Button
              variant="outline"
              className="h-9 border-accent-500 px-2.5 text-accent-700 dark:text-accent-300"
              aria-label="New update available"
              tip={`Update to DreamPDF ${update.version}`}
              more={update.notes}
              onClick={() => installUpdate()}
            >
              <DownloadIcon className="size-icon-md" />
              <span className="@max-[80rem]:hidden">New update available</span>
            </Button>
          )}
          {hasPages && (
            <span className="anim-fade flex items-center gap-1">
              <Named
                label="Find"
                name={name('@max-[72rem]:hidden')}
                icon={<SearchIcon className="size-icon-lg" />}
                tip="Find in this file"
                shortcut="find"
                pressed={finding && reading ? true : undefined}
                onClick={() => (finding && reading ? closeFind() : openFind())}
              />
              <Named label="Print" name={name('@max-[72rem]:hidden')} icon={<PrinterIcon className="size-icon-lg" />} tip="Print" shortcut="print" onClick={() => printActive()} />
            </span>
          )}
          <ToolsButton name={name('@max-[50rem]:hidden')} />
          {doc && <SaveButton doc={doc} />}
          {!tabsOnTop && panelButton}
        </div>
      </div>
    </header>
  );
}
