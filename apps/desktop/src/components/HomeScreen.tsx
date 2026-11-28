import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { clearRecent, findRecent, openDocFor, openRecent, openRecentBeside, pickAndOpen, pickThen, removeRecent, togglePin } from '../actions';
import { confirmAction, useQuestions } from '../lib/confirm';
import { fileAccess } from '../lib/fileAccess';
import { formatBytes } from '../lib/format';
import { DAY_TITLES, folderOf, homeLists, matches, progressOf, progressText, whenOpened } from '../lib/homeList';
import { checkMissing, linkOf, loadPictures, useRecent, type RecentFile } from '../lib/recent';
import { startRecovery, useRecovery } from '../lib/recovery';
import { whenKept, type RecoveryCopy } from '../lib/recoveryList';
import { comboOf, keyLabel, matches as isShortcut } from '../lib/shortcuts';
import { TOOLS, type Tool, type ToolGroup, type ToolId } from '../lib/tools';
import { dropOpening, noteOpening } from '../lib/viewTransition';
import { useStore, type Doc } from '../store';
import { ColumnsIcon, FileIcon, FolderIcon, LockIcon, MoreIcon, PinIcon, SearchIcon, ToolsIcon, UploadIcon, XIcon } from './icons';
import { Menu, MenuButton } from './parts/Menu';
import { tip } from './parts/tip';
import { Thumb } from './PageCard';
import { Button, IconButton, MiddleTruncate, cx, type MenuItem } from './ui';

/**
 * Home (PC): where DreamPDF starts when no file was asked for, and where it comes back to when the
 * last file closes. Open, the files open now, the ones to continue, pins, recent files and the
 * tools that start without a file. The phone has its own (components/phone/PhoneApp.tsx).
 */

/** Tools that start from Home. Lock and unlock are one: which one depends on the file. */
const HOME_TOOLS: (ToolId | 'lockUnlock')[] = ['compress', 'merge', 'imagesToPdf', 'split', 'pdfToImages', 'lockUnlock'];
const TONE: Record<ToolGroup, string> = {
  arrange: 'text-tool-arrange',
  delete: 'text-tool-delete',
  look: 'text-tool-look',
  newFile: 'text-tool-new-file',
  stamp: 'text-tool-stamp',
  secure: 'text-tool-secure',
  view: 'text-ink-muted',
};
/** Everything in "All tools", by what it does. */
const ALL: ToolId[][] = [
  ['merge', 'split', 'extract', 'compress', 'imagesToPdf', 'pdfToImages'],
  ['crop', 'enhance'],
  ['pageNumbers', 'watermark'],
  ['lock', 'unlock'],
];
/** More files than this, and Home offers to filter them. */
const FILTER_FROM = 6;
const OPEN_NOW_MAX = 8;

/** Drawn without an entrance only the very first time (DreamPDF starting). */
let shownBefore = false;

export function HomeScreen({ dragging }: { dragging: boolean }) {
  const files = useRecent((s) => s.files);
  const ready = useRecent((s) => s.ready);
  const missing = useRecent((s) => s.missing);
  const copyOnly = useRecent((s) => s.copyOnly);
  const docs = useStore((s) => s.docs);
  const copies = useRecovery((s) => s.copies);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ file: RecentFile; at: { x: number; y: number }; keyboard: boolean } | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [enter] = useState(() => shownBefore);
  shownBefore = true;

  useEffect(() => {
    void loadPictures();
    void checkMissing();
  }, []);

  const openLinks = useMemo(() => new Set(docs.map((d) => linkOf(d)).filter(Boolean)), [docs]);
  const lists = useMemo(() => homeLists(files, (f) => openLinks.has(f.link), (f) => missing.has(f.link)), [files, openLinks, missing]);
  const found = query.trim() ? files.filter((f) => matches(f, query)) : null;
  const canFilter = files.length >= FILTER_FROM;

  useHomeKeys(filterRef, canFilter, query, setQuery);
  useRovingFocus(listRef, [files, query]);

  if (!ready) return <div className="h-full" />;
  const firstRun = files.length === 0 && docs.length === 0 && copies.length === 0;

  const openMenu = (file: RecentFile, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // The menu key, Shift+F10, or Enter on ⋯: no pointer, so it starts on its first item.
    const keyboard = e.type === 'contextmenu' ? e.button !== 2 : e.detail === 0;
    const from = e.type === 'contextmenu' ? (e.currentTarget as HTMLElement) : (e.currentTarget as HTMLElement);
    const r = from.getBoundingClientRect();
    const under = keyboard || e.type === 'click';
    setMenu({ file, at: under ? { x: Math.max(r.left, r.right - 240), y: r.bottom + 2 } : { x: e.clientX, y: e.clientY }, keyboard });
  };
  const rowProps = { missing, copyOnly, openMenu };

  return (
    <div className="relative h-full">
      <div ref={listRef} className={cx('h-full overflow-y-auto', enter && 'anim-fade')} onKeyDown={onListKey}>
        {firstRun ? (
          <FirstRun />
        ) : (
          <div className="@container mx-auto w-full max-w-[56rem] px-6 pt-5 pb-10 max-sm:px-4">
            <header className="flex flex-wrap items-center gap-2">
              <h1 className="mr-auto text-lg font-semibold text-ink">Home</h1>
              {canFilter && <Filter inputRef={filterRef} value={query} onChange={setQuery} />}
              <OpenButton />
              <HomeMenu />
            </header>

            {found ? (
              <Found files={found} query={query} clear={() => setQuery('')} {...rowProps} />
            ) : (
              <>
                {copies.length > 0 && <Recovered copies={copies} />}
                {docs.length > 0 && <OpenNow docs={docs} />}
                {lists.continueReading.length > 0 && (
                  <Section title="Continue reading">
                    <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
                      {lists.continueReading.map((f) => (
                        <ContinueCard key={f.link} file={f} openMenu={openMenu} />
                      ))}
                    </div>
                  </Section>
                )}
                <Section title="Tools">
                  <ToolRow />
                </Section>
                {lists.pinned.length > 0 && (
                  <Section title="Pinned" count={lists.pinned.length}>
                    <Rows files={lists.pinned} {...rowProps} />
                  </Section>
                )}
                {lists.recent.length > 0 && (
                  <Section title="Recent">
                    {lists.recent.map((g) => (
                      <div key={g.day} className="mt-1 first:mt-0">
                        <h3 className="px-2 pt-2 pb-1 text-xs font-medium text-ink-faint">{DAY_TITLES[g.day]}</h3>
                        <Rows files={g.files} {...rowProps} />
                      </div>
                    ))}
                  </Section>
                )}
                {files.length === 0 && (
                  <p className="mt-8 text-center text-[13px] text-ink-muted">Files you open are listed here, so you can pick up where you stopped.</p>
                )}
                <Privacy className="mt-10" />
              </>
            )}
          </div>
        )}
      </div>
      {dragging && <HomeDrop />}
      {menu && <Menu at={menu.at} items={fileMenu(menu.file, missing.has(menu.file.link), docs)} onClose={() => setMenu(null)} focusFirst={menu.keyboard} label={menu.file.name} />}
    </div>
  );

  function onListKey(e: KeyboardEvent) {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-home-item]');
    if (!item || e.ctrlKey || e.altKey || e.metaKey || (e.shiftKey && e.key !== 'F10')) return;
    const link = item.dataset.homeItem!;
    const file = files.find((f) => f.link === link);
    if (file && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      // The browser's own menu event doesn't always come for these keys.
      e.preventDefault();
      const r = item.getBoundingClientRect();
      setMenu({ file, at: { x: Math.max(r.left, r.right - 240), y: r.bottom + 2 }, keyboard: true });
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      // The next one takes the focus, so Del can be pressed again.
      const all = items(listRef.current);
      const next = all[all.indexOf(item) + 1] ?? all[all.indexOf(item) - 1];
      void removeRecent(link).then(() => next?.isConnected && next.focus());
      return;
    }
    const to = step(item, e.key, items(listRef.current));
    if (to === undefined) return;
    e.preventDefault();
    to?.focus();
    to?.scrollIntoView({ block: 'nearest' });
  }
}

// ---- keys ------------------------------------------------------------------------

const items = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>('[data-home-item]') ?? [])];

/** Where an arrow key goes from `from`: by what's on screen, so cards and rows both work. Undefined: not an arrow. */
function step(from: HTMLElement, key: string, all: HTMLElement[]): HTMLElement | null | undefined {
  if (key === 'Home') return all[0] ?? null;
  if (key === 'End') return all.at(-1) ?? null;
  if (!/^Arrow(Up|Down|Left|Right)$/.test(key)) return undefined;
  const r = from.getBoundingClientRect();
  const mid = (b: DOMRect) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
  const c = mid(r);
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const el of all) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const m = mid(b);
    const sameRow = Math.abs(m.y - c.y) < r.height / 2;
    let s = Infinity;
    if (key === 'ArrowDown' && b.top >= r.bottom - 2) s = (b.top - r.bottom) * 1000 + Math.abs(m.x - c.x);
    if (key === 'ArrowUp' && b.bottom <= r.top + 2) s = (r.top - b.bottom) * 1000 + Math.abs(m.x - c.x);
    if (key === 'ArrowRight' && sameRow && b.left >= r.right - 2) s = b.left - r.right;
    if (key === 'ArrowLeft' && sameRow && b.right <= r.left + 2) s = r.left - b.right;
    if (s < score) [best, score] = [el, s];
  }
  // Left and right in a list go up and down.
  if (!best && (key === 'ArrowRight' || key === 'ArrowLeft')) return step(from, key === 'ArrowRight' ? 'ArrowDown' : 'ArrowUp', all);
  return best;
}

/** One stop for Tab in the lists; the arrow keys move inside. */
function useRovingFocus(root: React.RefObject<HTMLDivElement | null>, deps: unknown[]) {
  const current = useRef<string | null>(null);
  useLayoutEffect(() => {
    const all = items(root.current);
    const on = all.find((el) => el.dataset.homeItem === current.current) ?? all[0];
    for (const el of all) {
      el.tabIndex = el === on ? 0 : -1;
      el.closest('[data-home-row]')?.querySelectorAll<HTMLElement>('[data-row-button]').forEach((b) => (b.tabIndex = el === on ? 0 : -1));
    }
  });
  useEffect(() => {
    const el = root.current;
    const onFocus = (e: FocusEvent) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-home-row]')?.querySelector<HTMLElement>('[data-home-item]');
      if (!item || item.dataset.homeItem === current.current) return;
      current.current = item.dataset.homeItem!;
      for (const other of items(el)) {
        const on = other === item;
        other.tabIndex = on ? 0 : -1;
        other.closest('[data-home-row]')?.querySelectorAll<HTMLElement>('[data-row-button]').forEach((b) => (b.tabIndex = on ? 0 : -1));
      }
    };
    el?.addEventListener('focusin', onFocus);
    return () => el?.removeEventListener('focusin', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Typing filters, Ctrl+F goes to the filter, the arrows start in the list, Esc steps back. */
function useHomeKeys(filter: React.RefObject<HTMLInputElement | null>, canFilter: boolean, query: string, setQuery: (q: string) => void) {
  const live = useRef({ canFilter, query });
  live.current = { canFilter, query };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const s = useStore.getState();
      if (e.defaultPrevented || s.dialog || s.busy || useQuestions.getState().queue.length) return;
      if (document.querySelector('[role="menu"]')) return;
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
      const combo = comboOf(e);
      if (combo && isShortcut(combo, 'find') && live.current.canFilter) {
        e.preventDefault();
        e.stopImmediatePropagation();
        filter.current?.focus();
        filter.current?.select();
        return;
      }
      if (e.key === 'Escape' && !typing && !live.current.query && s.docs.some((d) => d.id === s.activeId)) {
        e.preventDefault();
        s.backToFile();
        return;
      }
      if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
      if (live.current.canFilter && /^[\p{L}\p{N}]$/u.test(e.key)) {
        // Focused now, the key's letter lands in the filter.
        filter.current?.focus();
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (t === document.body || !t.closest('[data-home-item], [role="toolbar"]'))) {
        if (t.closest('button, [role="radio"]') && t !== document.body) return;
        const first = document.querySelector<HTMLElement>('[data-home-item][tabindex="0"]') ?? document.querySelector<HTMLElement>('[data-home-item]');
        if (first) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [filter, setQuery]);
}

// ---- parts -----------------------------------------------------------------------

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-2 flex items-center gap-1.5 px-0.5 text-[13px] font-semibold text-ink">
        {title}
        {count !== undefined && <span className="font-medium text-ink-faint tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function OpenButton({ big }: { big?: boolean }) {
  return (
    <Button variant="primary" className={big ? 'h-10 px-5 text-sm' : 'h-9 px-4'} onClick={() => pickAndOpen()} tip="Open PDFs or pictures" shortcut="open">
      <FolderIcon className="size-icon-md" /> Open a file
    </Button>
  );
}

function Filter({ inputRef, value, onChange }: { inputRef: React.RefObject<HTMLInputElement | null>; value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative flex h-9 w-64 items-center @max-xl:order-last @max-xl:w-full">
      <SearchIcon className="pointer-events-none absolute left-2.5 size-icon-md text-ink-faint" />
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
            const first = document.querySelector<HTMLElement>('[data-home-item]');
            if (!first) return;
            e.preventDefault();
            if (e.key === 'Enter' && value) first.click();
            else first.focus();
          }
        }}
        aria-label="Find a recent file"
        placeholder="Find a recent file"
        spellCheck={false}
        className="h-full w-full rounded-lg border border-line-strong bg-panel pr-8 pl-8 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-accent-500 focus:ring-2 focus:ring-accent-500/25"
      />
      {value && (
        <IconButton label="Clear" shortcut="Esc" className="absolute right-1 h-7 w-7" onClick={() => onChange('')}>
          <XIcon className="size-icon-sm" />
        </IconButton>
      )}
    </label>
  );
}

function HomeMenu() {
  const files = useRecent((s) => s.files);
  const unpinned = files.filter((f) => !f.pinned).length;
  const copies = files.some((f) => f.stored) && !!fileAccess.recents?.showCopies;
  const toast = useStore((s) => s.toast);
  if (!files.length) return null;
  const items: (MenuItem | 'sep')[] = [
    {
      label: 'Clear recent files',
      icon: <XIcon className="size-icon-md" />,
      disabled: !unpinned,
      why: 'Only pinned files are listed',
      onSelect: clearRecent,
    },
    ...(copies
      ? [
          {
            label: 'Show copies of pinned files',
            icon: <FolderIcon className="size-icon-md" />,
            onSelect: () => void fileAccess.recents!.showCopies!().catch((e) => toast('error', String(e))),
          },
        ]
      : []),
  ];
  return (
    <MenuButton items={items} align="end" aria-label="More" tip="More" menuLabel="Home" className="w-9 px-0">
      <MoreIcon className="size-icon-md" />
    </MenuButton>
  );
}

/** The file's first page; a lock for a file with a password (no picture is kept of it). */
function Picture({ file, gone, className }: { file: RecentFile; gone?: boolean; className?: string }) {
  return (
    <span data-picture className={cx('relative grid place-items-center overflow-hidden bg-tile', gone && 'opacity-50 grayscale', className)}>
      {file.thumb ? (
        <img src={file.thumb} alt="" draggable={false} className="anim-fade size-full object-cover object-top" />
      ) : file.locked ? (
        <LockIcon className="size-icon-lg text-tool-secure" aria-label="Password-protected" />
      ) : (
        <FileIcon className="size-icon-lg text-ink-faint" />
      )}
    </span>
  );
}

/** Opens a file from the list; the reader grows out of its picture (not when opened by keyboard). */
function open(file: RecentFile, e: MouseEvent) {
  const picture = (e.currentTarget as HTMLElement).querySelector('[data-picture]');
  if (picture && e.detail !== 0) noteOpening(picture.getBoundingClientRect());
  void openRecent(file.link).then((ok) => !ok && dropOpening());
}

function ContinueCard({ file, openMenu }: { file: RecentFile; openMenu: (f: RecentFile, e: MouseEvent) => void }) {
  const progress = progressOf(file);
  return (
    <div data-home-row className="group relative" onContextMenu={(e) => openMenu(file, e)}>
      <button
        type="button"
        data-home-item={file.link}
        onClick={(e) => open(file, e)}
        {...tip(file.link.startsWith('browser:') ? file.name : file.link)}
        className="flex w-full flex-col overflow-hidden rounded-xl bg-panel text-left shadow-card ring-1 ring-line transition-[box-shadow,transform] duration-fast ease-out hover:ring-line-strong active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
      >
        <Picture file={file} className="aspect-[4/3] w-full border-b border-line @max-2xl:aspect-[2/1]" />
        <span className="flex flex-col gap-1 px-3 pt-2.5 pb-3">
          <MiddleTruncate text={file.name} tail={12} title="" className="text-[13px] font-medium text-ink" />
          <span className="text-xs text-ink-muted tabular-nums">{progressText(file)}</span>
          <span aria-hidden className={cx('mt-0.5 h-1 overflow-hidden rounded-full bg-tile', !progress && 'invisible')}>
            <span className="block h-full rounded-full bg-accent-500" style={{ width: `${progress * 100}%` }} />
          </span>
        </span>
      </button>
      {file.pinned && (
        <PinIcon fill="currentColor" className="pointer-events-none absolute top-2 left-2 size-icon-sm text-status drop-shadow" aria-label="Pinned" />
      )}
      <IconButton
        label="More"
        data-row-button
        tabIndex={-1}
        className="absolute top-1.5 right-1.5 h-7 w-7 bg-elevated/90 opacity-0 shadow-sm group-focus-within:opacity-100 group-hover:opacity-100"
        onClick={(e) => openMenu(file, e)}
      >
        <MoreIcon className="size-icon-sm" />
      </IconButton>
    </div>
  );
}

interface RowProps {
  missing: Set<string>;
  copyOnly: Set<string>;
  openMenu: (f: RecentFile, e: MouseEvent) => void;
}

function Rows({ files, ...props }: RowProps & { files: RecentFile[] }) {
  return (
    <ul className="flex flex-col">
      {files.map((f) => (
        <Row key={f.link} file={f} {...props} />
      ))}
    </ul>
  );
}

function Row({ file, missing, copyOnly, openMenu }: RowProps & { file: RecentFile }) {
  const gone = missing.has(file.link);
  const folder = folderOf(file.link);
  useStore((s) => s.docs);
  const open_ = !!openDocFor(file.link);
  const where = gone
    ? `Not found${folder ? ` · was in ${folder}` : ''}`
    : copyOnly.has(file.link)
      ? "Original moved or deleted · DreamPDF's copy opens"
      : folder;
  const facts = [progressText(file), file.size ? formatBytes(file.size) : ''].filter(Boolean).join(' · ');
  return (
    <li data-home-row className="group relative flex items-center rounded-lg transition-colors duration-fast hover:bg-hover" onContextMenu={(e) => openMenu(file, e)}>
      <button
        type="button"
        data-home-item={file.link}
        onClick={(e) => (gone ? void openRecent(file.link) : open(file, e))}
        {...tip(file.link.startsWith('browser:') ? file.name : file.link)}
        className="flex h-[52px] min-w-0 flex-1 items-center gap-3 rounded-lg pr-2 pl-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-accent-500"
      >
        <Picture file={file} gone={gone} className="h-10 w-8 shrink-0 rounded-[5px] ring-1 ring-line" />
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-1.5">
            <MiddleTruncate text={file.name} title="" className={cx('text-[13px]', gone ? 'text-ink-muted' : 'text-ink')} />
            {open_ && <span className="shrink-0 rounded bg-accent-500/14 px-1 text-xs font-medium text-accent-700 dark:text-accent-300">Open</span>}
          </span>
          <span className="mt-0.5 truncate text-xs text-ink-faint">
            {where}
            {where && <span className="@xl:hidden">{file.at ? ` · ${whenOpened(file.at)}` : ''}</span>}
            {!where && <span className="@xl:hidden">{whenOpened(file.at)}</span>}
          </span>
        </span>
        <span className="w-36 shrink-0 text-xs text-ink-muted tabular-nums @max-xl:hidden">{whenOpened(file.at)}</span>
        <span className="w-32 shrink-0 text-right text-xs text-ink-faint tabular-nums @max-2xl:hidden">{facts}</span>
      </button>
      {gone && (
        <Button data-row-button tabIndex={-1} variant="outline" className="mr-1 h-7 px-2 text-xs" onClick={() => void findRecent(file.link)}>
          Find it…
        </Button>
      )}
      <IconButton
        label={file.pinned ? 'Unpin' : 'Pin to Home'}
        data-row-button
        tabIndex={-1}
        pressed={file.pinned}
        className={cx('h-8 w-8', file.pinned ? 'text-status' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}
        onClick={() => void togglePin(file.link)}
      >
        <PinIcon className="size-icon-md" fill={file.pinned ? 'currentColor' : 'none'} />
      </IconButton>
      <IconButton label="More" data-row-button tabIndex={-1} className="mr-1 h-8 w-8 text-ink-muted" onClick={(e) => openMenu(file, e)}>
        <MoreIcon className="size-icon-md" />
      </IconButton>
    </li>
  );
}

function Found({ files, query, clear, ...props }: RowProps & { files: RecentFile[]; query: string; clear: () => void }) {
  if (!files.length) {
    return (
      <div className="mt-12 text-center">
        <p className="text-[13px] font-medium text-ink">No recent file matches "{query.trim()}"</p>
        <p className="mt-1 text-xs text-ink-muted">Only files opened in DreamPDF are listed. The file may still be on this computer.</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" onClick={clear}>
            Clear
          </Button>
          <Button variant="outline" onClick={() => pickAndOpen()}>
            <FolderIcon className="size-icon-md" /> Find it on this computer
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Section title={files.length === 1 ? '1 file' : `${files.length} files`}>
      <Rows files={files} {...props} />
    </Section>
  );
}

/** Changes DreamPDF kept a copy of, from a run that ended before they were saved (lib/recovery.ts). */
function Recovered({ copies }: { copies: RecoveryCopy[] }) {
  const now = Date.now();
  return (
    <section className="mt-6 rounded-xl bg-panel p-3 shadow-card ring-1 ring-line" aria-labelledby="recovered-title">
      <h2 id="recovered-title" className="flex items-center gap-2 px-1 text-[13px] font-semibold text-ink">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-status" />
        DreamPDF closed before {copies.length === 1 ? 'this was' : 'these were'} saved
      </h2>
      <p className="mt-0.5 px-1 pl-5 text-xs text-ink-muted">Restore opens the changes again, to save or let go. The original file hasn’t been changed.</p>
      <ul className="mt-2">
        {copies.map((c) => (
          <li key={c.id} data-home-row className="flex items-center gap-3 rounded-lg py-1.5 pr-1 pl-2 transition-colors duration-fast hover:bg-hover">
            <FileIcon className="size-icon-lg shrink-0 text-ink-faint" />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <MiddleTruncate text={c.name} title="" className="text-[13px] text-ink" />
              <span className="mt-0.5 truncate text-xs text-ink-faint">
                Changes from {whenKept(c.at, now)}
                {c.path ? ` · ${folderOf(c.path)}` : ''}
              </span>
            </span>
            <Button data-home-item={`recovery:${c.id}`} variant="outline" className="h-8 px-3" tip={`Open "${c.name}" with its unsaved changes`} onClick={() => void useRecovery.getState().restore(c.id)}>
              Restore
            </Button>
            <Button
              data-row-button
              tabIndex={-1}
              variant="ghost"
              className="h-8 px-3 text-ink-muted"
              tip="Let these changes go"
              onClick={async () => {
                const ok = await confirmAction(`Discard the unsaved changes to "${c.name}"?\n\nThey can't be brought back. The original file stays as it is.`, 'Discard', { danger: true });
                if (ok) {
                  void useRecovery.getState().discard(c.id);
                }
              }}
            >
              Discard
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenNow({ docs }: { docs: Doc[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? docs : docs.slice(0, OPEN_NOW_MAX);
  return (
    <Section title="Open now" count={docs.length}>
      <div className="flex flex-wrap gap-2">
        {shown.map((d) => (
          <OpenChip key={d.id} doc={d} />
        ))}
        {docs.length > shown.length && (
          <Button variant="ghost" className="h-10 text-ink-muted" onClick={() => setAll(true)}>
            Show all {docs.length}
          </Button>
        )}
      </div>
    </Section>
  );
}

function OpenChip({ doc }: { doc: Doc }) {
  const first = doc.pages[0];
  const source = useStore((s) => (first ? s.sources.get(first.sourceId) : undefined));
  return (
    <button
      type="button"
      onClick={() => useStore.getState().activate(doc.id)}
      {...tip(doc.path ?? doc.name, { more: doc.dirty ? 'Unsaved changes' : undefined })}
      className="flex h-10 max-w-64 items-center gap-2.5 rounded-lg bg-panel pr-3 pl-1.5 text-left shadow-card ring-1 ring-line transition-[box-shadow,transform] duration-fast hover:ring-line-strong active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-accent-500"
    >
      <span className="grid h-7 w-6 shrink-0 place-items-center overflow-hidden rounded-[4px] bg-tile">
        {first ? <Thumb source={source} page={first} size={28} /> : <FileIcon className="size-icon-sm text-ink-faint" />}
      </span>
      <MiddleTruncate text={doc.name} title="" className="min-w-0 text-[13px] text-ink" />
      {doc.dirty && <span aria-label="Unsaved changes" className="size-2 shrink-0 rounded-full bg-status" />}
    </button>
  );
}

/** A tool that needs a file asks which: one of the open ones, or one from the computer. */
function useFileFirst() {
  const [ask, setAsk] = useState<{ at: React.RefObject<HTMLElement | null>; go: (doc: Doc) => void } | null>(null);
  const docs = useStore((s) => s.docs);
  const start = (t: Tool | 'lockUnlock', at: React.RefObject<HTMLElement | null>) => {
    if (t !== 'lockUnlock' && t.needs === 'nothing') return t.run();
    const go = (doc: Doc) => {
      if (t !== 'lockUnlock') return t.run();
      useStore.getState().setDialog(doc.protection ? 'unlock' : 'lock');
    };
    const files = docs.filter((d) => d.kind === 'file' && d.pages.length);
    if (!files.length) return void pickThen(go);
    setAsk({ at, go });
  };
  const menu = ask && (
    <Menu
      at={ask.at}
      label="Which file?"
      onClose={() => setAsk(null)}
      items={[
        ...docs
          .filter((d) => d.kind === 'file' && d.pages.length)
          .slice(0, 10)
          .map((d) => ({
            label: d.name,
            icon: <FileIcon className="size-icon-md" />,
            onSelect: () => {
              useStore.getState().activate(d.id);
              ask.go(d);
            },
          })),
        'sep' as const,
        { label: 'A file from this computer…', icon: <FolderIcon className="size-icon-md" />, onSelect: () => void pickThen(ask.go) },
      ]}
    />
  );
  return { start, menu };
}

function ToolRow() {
  const { start, menu } = useFileFirst();
  const allRef = useRef<HTMLDivElement>(null);
  const all: (MenuItem | 'sep')[] = ALL.flatMap((ids, i) => [
    ...(i ? ['sep' as const] : []),
    ...ids.map((id) => {
      const t = TOOLS[id];
      return { label: t.name, icon: <t.icon className={cx('size-icon-md', TONE[t.group])} />, onSelect: () => start(t, allRef) };
    }),
  ]);
  return (
    <div ref={allRef} role="toolbar" aria-label="Tools" className="flex flex-wrap gap-2">
      {HOME_TOOLS.map((id) => (
        <ToolButton key={id} id={id} start={start} />
      ))}
      <MenuButton items={all} variant="outline" className="h-10 px-3" menuLabel="All tools">
        <ToolsIcon className="size-icon-md text-ink-muted" /> All tools
      </MenuButton>
      {menu}
    </div>
  );
}

function ToolButton({ id, start }: { id: ToolId | 'lockUnlock'; start: (t: Tool | 'lockUnlock', at: React.RefObject<HTMLElement | null>) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const t = id === 'lockUnlock' ? null : TOOLS[id];
  const Icon = t?.icon ?? LockIcon;
  const name = t?.shortName ?? 'Lock or unlock';
  const hint = t ? t.hint({ targets: new Set(), what: '' }) : 'Add or remove a password';
  return (
    <Button
      ref={ref}
      variant="outline"
      className="h-10 px-3"
      tip={hint}
      more={t?.needs === 'nothing' ? undefined : 'Asks for the file first'}
      onClick={() => start(t ?? 'lockUnlock', ref)}
    >
      <Icon className={cx('size-icon-md', TONE[t?.group ?? 'secure'])} /> {name}
    </Button>
  );
}

function fileMenu(file: RecentFile, gone: boolean, docs: Doc[]): (MenuItem | 'sep')[] {
  const isOpen = !!openDocFor(file.link);
  const toast = useStore.getState().toast;
  return [
    { label: gone ? 'Open…' : 'Open', icon: <FolderIcon className="size-icon-md" />, shortcut: 'Enter', onSelect: () => void openRecent(file.link) },
    ...(docs.length && !gone
      ? [{ label: 'Open in split screen', icon: <ColumnsIcon className="size-icon-md" />, disabled: isOpen, why: "It's open already", onSelect: () => void openRecentBeside(file.link) }]
      : []),
    'sep',
    { label: file.pinned ? 'Unpin' : 'Pin to Home', icon: <PinIcon className="size-icon-md text-status" />, onSelect: () => void togglePin(file.link) },
    ...(gone
      ? [{ label: 'Find it…', icon: <SearchIcon className="size-icon-md" />, onSelect: () => void findRecent(file.link) }]
      : fileAccess.recents?.reveal
        ? [{ label: 'Show in Explorer', icon: <FolderIcon className="size-icon-md" />, onSelect: () => void fileAccess.recents!.reveal!(file.link).catch((e) => toast('error', String(e))) }]
        : []),
    'sep',
    { label: 'Remove from list', icon: <XIcon className="size-icon-md" />, shortcut: 'Del', onSelect: () => void removeRecent(file.link) },
  ];
}

function Privacy({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-center justify-center gap-1.5 text-xs text-ink-faint', className)}>
      <LockIcon className="size-icon-sm" /> Your files never leave this computer.
    </p>
  );
}

function FirstRun() {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-6 py-10 text-center">
      <span className="mb-5 grid size-14 place-items-center rounded-2xl bg-accent-500/12 text-accent-600 dark:bg-accent-400/15 dark:text-accent-300">
        <UploadIcon className="size-icon-lg" />
      </span>
      <h1 className="text-xl font-semibold text-ink">Read, mark up and organise your PDFs</h1>
      <p className="mt-2 max-w-md text-[13px] leading-relaxed text-ink-muted">
        Open a PDF or a picture to start. DreamPDF remembers where you stopped, so next time your files are here.
      </p>
      <div className="mt-6 flex flex-col items-center gap-2">
        <OpenButton big />
        <span className="text-xs text-ink-faint">or drop files anywhere · {keyLabel('open')}</span>
      </div>
      <div className="mt-10 w-full max-w-2xl">
        <h2 className="mb-3 text-[13px] font-semibold text-ink">Or start with a tool</h2>
        <div className="flex justify-center">
          <ToolRow />
        </div>
      </div>
      <Privacy className="mt-10" />
    </div>
  );
}

function HomeDrop() {
  return (
    <div className="anim-fade pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-accent-500 bg-accent-500/8">
      <span className="flex items-center gap-2 rounded-lg bg-accent-600 px-4 py-2 text-[13px] font-medium text-white shadow-lg">
        <UploadIcon className="size-icon-md" /> Drop to open
      </span>
    </div>
  );
}

// Recovery copies are kept from the start (PC; HomeScreen is only drawn there).
startRecovery();
