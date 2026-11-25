import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { openFiles, pickAndOpen, saveCopy, shareDoc } from '../../actions';
import { fileAccess, isTauri, type OpenedFile } from '../../lib/fileAccess';
import { confirmAction } from '../../lib/confirm';
import { formatBytes } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { usePhone, useBackLayer } from '../../lib/phone';
import { isKept, rememberNow, trackRecentFiles, useRecent, type RecentFile } from '../../lib/recent';
import { THUMB_MIN, useActiveDoc, useStore, type Doc } from '../../store';
import { Thumb } from '../PageCard';
import { FileIcon, FolderIcon, HomeIcon, MoreIcon, PlusIcon, SaveIcon, SettingsIcon, ShareIcon, ToolsIcon, XIcon } from '../icons';
import { cx } from '../ui';
import { FileScreen } from './FileScreen';
import { IconTap, Sheet, SheetItem, ToolTile } from './parts';
import { FAVOURITES, GROUPS, PHONE_TOOLS, toolById, type PhoneTool } from './tools';

/** The whole app on a phone: home (files and tools), or one file full screen. */
export function PhoneApp() {
  const home = usePhone((s) => s.home);
  const doc = useActiveDoc();
  const activeId = useStore((s) => s.activeId);

  // Recent files, and each file's page and zoom (set as it opens; see lib/recent.ts).
  useEffect(() => trackRecentFiles(), []);

  // A newly opened file opens straight away; closing the last one goes home. Closing a file
  // from home makes another one active, but shouldn't open it: only new files leave home.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (activeId && !seen.current.has(activeId)) {
      seen.current.add(activeId);
      usePhone.getState().setHome(false);
    }
    if (!activeId) usePhone.getState().setHome(true);
  }, [activeId]);

  // Going home: note where the file was left (the list shows it straight away).
  useEffect(() => {
    if (home) rememberNow();
  }, [home]);

  useBackLayer(!home && !!doc, () => usePhone.getState().setHome(true));
  useFilesFromOtherApps();

  // Pages view: two pages to a row.
  useEffect(() => {
    const fit = () => useStore.setState({ thumbSize: Math.max(THUMB_MIN, Math.floor((window.innerWidth - 60) / 2) - 12) });
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  return <div className="flex h-full flex-col bg-canvas text-ink">{home || !doc ? <Home /> : <FileScreen doc={doc} />}</div>;
}

/**
 * Files from other apps: tapping a PDF in WhatsApp, Gmail or Files and choosing DreamPDF
 * ("Open with"), or sharing it to DreamPDF. Asked once at start (DreamPDF was launched for
 * the file) and again whenever Android says another one arrived.
 */
function useFilesFromOtherApps() {
  useEffect(() => {
    const bridge = window.DreamPdfAndroid;
    if (!bridge || !isTauri()) return;
    let busy = false;
    const take = async () => {
      if (busy) return;
      busy = true;
      try {
        const links: string[] = JSON.parse(bridge.takeLinks() || '[]');
        if (!links.length) return;
        const s = useStore.getState();
        // A file that's already open is simply shown again, not opened twice.
        const fresh: string[] = [];
        for (const link of links) {
          const open = s.docs.find((d) => d.path === link);
          if (open) {
            s.activate(open.id);
            usePhone.getState().setHome(false);
          } else fresh.push(link);
        }
        if (!fresh.length) return;
        const opened = await invoke<OpenedFile[]>('allow_links', { links: fresh });
        await openFiles(await fileAccess.readOpened(opened));
      } catch (e) {
        useStore.getState().toast('error', `Couldn't open that file: ${String(e)}`);
      } finally {
        busy = false;
      }
    };
    window.__dreampdfIntent = take;
    take();
    return () => {
      delete window.__dreampdfIntent;
    };
  }, []);
}

// ---- home -------------------------------------------------------------------

function Home() {
  const [tab, setTab] = useState<'home' | 'tools'>('home');
  const [fileFor, setFileFor] = useState<PhoneTool | null>(null);
  useBackLayer(tab === 'tools', () => setTab('home'));

  /** Start a tool; one that works on a file asks which file first. */
  const start = (t: PhoneTool) => {
    if (!t.needsFile) return t.run();
    setFileFor(t);
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === 'home' ? <HomeTab onTool={start} /> : <ToolsTab onTool={start} />}</div>
      <nav className="flex h-16 shrink-0 items-stretch border-t border-line bg-panel">
        <TabButton label="Home" on={tab === 'home'} onClick={() => setTab('home')}>
          <HomeIcon width={22} height={22} />
        </TabButton>
        <TabButton label="Tools" on={tab === 'tools'} onClick={() => setTab('tools')}>
          <ToolsIcon width={22} height={22} />
        </TabButton>
      </nav>
      {fileFor && <ChooseFile tool={fileFor} onClose={() => setFileFor(null)} />}
    </>
  );
}

function TabButton({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={cx('flex flex-1 flex-col items-center justify-center gap-1 text-xs font-medium', on ? 'text-accent-600 dark:text-accent-300' : 'text-ink-muted')}
      onClick={() => {
        if (!on) haptic.select();
        onClick();
      }}
    >
      <span className={cx('grid h-8 w-16 place-items-center rounded-full transition-colors', on && 'bg-accent-500/15')}>{children}</span>
      {label}
    </button>
  );
}

function Header({ title }: { title: string }) {
  return (
    <header className="flex h-16 items-center gap-2 pr-2 pl-5">
      <h1 className="flex-1 text-[22px] font-bold tracking-tight text-ink">{title}</h1>
      <IconTap label="Settings" tone="text-ink-muted" onClick={() => useStore.getState().setDialog('settings')}>
        <SettingsIcon width={22} height={22} />
      </IconTap>
    </header>
  );
}

/** A little warmth on the home screen. */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function SectionTitle({ title, count }: { title: string; count?: number }) {
  return (
    <div className="mt-4 flex items-baseline justify-between px-5 pb-2">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {count !== undefined && <span className="text-sm text-ink-muted">{count}</span>}
    </div>
  );
}

function HomeTab({ onTool }: { onTool: (t: PhoneTool) => void }) {
  const docs = useStore((s) => s.docs);
  const files = useRecent((s) => s.files);
  // Open files are listed above; Recent holds the rest.
  const recent = files.filter((f) => !docs.some((d) => d.path === f.link || d.path === f.kept));
  return (
    <>
      <Header title="DreamPDF" />
      <p className="px-5 pb-3 text-[15px] text-ink-muted">
        <span className="text-ink">{greeting()}.</span> What would you like to do?
      </p>
      {/* The favourite tools, in a row that scrolls sideways. */}
      <div className="flex gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {FAVOURITES.map((id) => {
          const t = toolById(id);
          return (
            <div key={id} className="w-[78px] shrink-0">
              <ToolTile icon={t.icon} label={t.label} tone={t.tone} onClick={() => onTool(t)} />
            </div>
          );
        })}
      </div>

      {docs.length > 0 && (
        <>
          <SectionTitle title="Open files" count={docs.length} />
          <ul className="px-2">
            {docs.map((d) => (
              <DocRow key={d.id} doc={d} />
            ))}
          </ul>
        </>
      )}

      {recent.length > 0 && (
        <>
          <SectionTitle title="Recent" />
          <ul className="px-2">
            {recent.map((r) => (
              <RecentRow key={r.link} file={r} />
            ))}
          </ul>
        </>
      )}

      {docs.length === 0 && recent.length === 0 && (
        <div className="mx-4 flex flex-col items-center rounded-3xl border border-dashed border-line-strong px-6 py-10 text-center">
          <span className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-accent-500/12 text-accent-500">
            <FileIcon width={30} height={30} />
          </span>
          <p className="text-[15px] font-medium text-ink">No files open yet</p>
          <p className="mt-1 text-sm text-ink-muted">Open a PDF or a photo. It stays on this phone.</p>
          <button
            className="mt-5 flex h-12 items-center gap-2 rounded-full bg-accent-600 px-6 text-[15px] font-semibold text-white active:bg-accent-700"
            onClick={() => (haptic.light(), pickAndOpen())}
          >
            <FolderIcon width={20} height={20} /> Open a PDF
          </button>
        </div>
      )}
      <div className="h-24" />

      {(docs.length > 0 || recent.length > 0) && (
        <button
          aria-label="Open a file"
          className="fixed right-5 bottom-[5.5rem] z-20 grid h-14 w-14 place-items-center rounded-2xl bg-accent-600 text-white shadow-xl shadow-black/30 active:scale-95 active:bg-accent-700"
          onClick={() => (haptic.light(), pickAndOpen())}
        >
          <PlusIcon width={26} height={26} />
        </button>
      )}
    </>
  );
}

function ToolsTab({ onTool }: { onTool: (t: PhoneTool) => void }) {
  return (
    <>
      <Header title="Tools" />
      {GROUPS.map((g) => (
        <section key={g} className="px-3 pb-5">
          <h3 className="mb-2 px-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">{g}</h3>
          <div className="grid grid-cols-4 gap-y-3">
            {PHONE_TOOLS.filter((t) => t.group === g).map((t) => (
              <ToolTile key={t.id} icon={t.icon} label={t.label} tone={t.tone} onClick={() => onTool(t)} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

async function closeDoc(doc: Doc) {
  if (doc.dirty && !(await confirmAction(`"${doc.name}" has changes that haven't been saved. Close it anyway?`, 'Close'))) return;
  useStore.getState().closeDoc(doc.id);
}

const openDoc = (doc: Doc) => {
  useStore.getState().activate(doc.id);
  usePhone.getState().setHome(false);
};

/** An open file in the list: first page, name, pages and size. */
function DocRow({ doc }: { doc: Doc }) {
  const first = doc.pages[0];
  const source = useStore((s) => (first ? s.sources.get(first.sourceId) : undefined));
  const size = useStore((s) => (doc.sourceId ? s.sources.get(doc.sourceId)?.bytes.length : undefined));
  const [menu, setMenu] = useState(false);
  const n = doc.pages.length;
  return (
    <li>
      <div
        role="button"
        className="flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-transform duration-150 select-none active:scale-[0.98] active:bg-hover [-webkit-touch-callout:none]"
        onClick={() => (haptic.light(), openDoc(doc))}
        onContextMenu={(e) => {
          e.preventDefault();
          haptic.medium();
          setMenu(true);
        }}
      >
        <div className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-black/10">
          {first && <Thumb source={source} page={first} size={44} height={56} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-medium text-ink">{doc.name}</div>
          <div className="mt-0.5 truncate text-[13px] text-ink-muted">
            {n > 1 ? `Page ${Math.min(doc.readIndex, n - 1) + 1} of ${n}` : '1 page'}
            {size !== undefined && ` · ${formatBytes(size)}`}
            {doc.dirty && <span className="text-amber-500"> · Not saved</span>}
          </div>
          <Progress page={doc.readIndex} pages={n} />
        </div>
        <IconTap
          label="More"
          tone="text-ink-muted"
          onClick={() => {
            haptic.light();
            setMenu(true);
          }}
        >
          <MoreIcon width={22} height={22} />
        </IconTap>
      </div>
      {menu && (
        <Sheet title={doc.name} onClose={() => setMenu(false)}>
          <SheetItem icon={<FileIcon width={22} height={22} />} label="Open" onClick={() => (setMenu(false), openDoc(doc))} />
          {fileAccess.share && (
            <SheetItem
              icon={<ShareIcon width={22} height={22} />}
              label="Share"
              hint={doc.dirty ? 'As it looks now, changes included' : undefined}
              onClick={() => {
                setMenu(false);
                shareDoc(doc);
              }}
            />
          )}
          <SheetItem
            icon={<SaveIcon width={22} height={22} />}
            label="Save a copy"
            onClick={() => {
              setMenu(false);
              useStore.getState().activate(doc.id);
              saveCopy();
            }}
          />
          <SheetItem icon={<XIcon width={22} height={22} />} label="Close" hint={doc.dirty ? 'It has changes that are not saved' : undefined} onClick={() => (setMenu(false), closeDoc(doc))} />
        </Sheet>
      )}
    </li>
  );
}

/** How far into a file the reader got, as a thin bar. */
function Progress({ page, pages }: { page: number; pages: number }) {
  if (pages < 2) return null;
  const share = (Math.min(page, pages - 1) + 1) / pages;
  return (
    <div className="mt-1.5 h-[3px] w-full max-w-40 overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full bg-accent-500 transition-[width] duration-300" style={{ width: `${share * 100}%` }} />
    </div>
  );
}

/** "Today", "Yesterday", "3 days ago", "12 Oct". */
function when(at: number) {
  const day = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
  const days = day(Date.now()) - day(at);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Open a file from Recent; if Android no longer lets DreamPDF read it, say why. */
async function reopen(file: RecentFile, onLost: (why: 'gone' | 'expired') => void) {
  const s = useStore.getState();
  const open = s.docs.find((d) => d.path === file.link);
  if (open) return openDoc(open);
  // Read it first: a link that no longer opens shouldn't get as far as a half-open file.
  // The lasting link first; the last one used may still work if DreamPDF hasn't closed since.
  let picked;
  for (const link of new Set([file.kept, file.link].filter((l): l is string => !!l))) {
    try {
      const opened = await invoke<OpenedFile[]>('allow_links', { links: [link] });
      picked = await fileAccess.readOpened(opened);
      break;
    } catch {
      // try the next
    }
  }
  if (!picked) {
    haptic.warning();
    return onLost(file.kept && isKept(file.kept) ? 'gone' : 'expired');
  }
  // Keep the name the list knows (the link may not say it any more).
  await openFiles(picked.map((p) => ({ ...p, name: p.name || file.name })));
}

/** A file from an earlier visit: first page, name, how far it was read, when. */
function RecentRow({ file }: { file: RecentFile }) {
  const [menu, setMenu] = useState(false);
  const [lost, setLost] = useState<'gone' | 'expired' | null>(null);
  const [opening, setOpening] = useState(false);
  const remove = () => {
    haptic.light();
    useRecent.getState().remove(file.link);
  };
  const open = async () => {
    if (opening) return;
    haptic.light();
    setOpening(true);
    try {
      await reopen(file, setLost);
    } finally {
      setOpening(false);
    }
  };
  return (
    <li>
      <div
        role="button"
        className={cx(
          'flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-[transform,opacity] duration-150 select-none active:scale-[0.98] active:bg-hover [-webkit-touch-callout:none]',
          opening && 'opacity-60',
        )}
        onClick={open}
        onContextMenu={(e) => {
          e.preventDefault();
          haptic.medium();
          setMenu(true);
        }}
      >
        <div className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-black/10">
          {file.thumb ? <img src={file.thumb} alt="" className="h-full w-full object-cover object-top" /> : <FileIcon width={20} height={20} className="text-zinc-400" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-medium text-ink">{file.name}</div>
          <div className="mt-0.5 truncate text-[13px] text-ink-muted">
            {file.pages > 1 ? `Page ${Math.min(file.page, file.pages - 1) + 1} of ${file.pages}` : '1 page'} · {when(file.at)}
          </div>
          <Progress page={file.page} pages={file.pages} />
        </div>
        <IconTap
          label="More"
          tone="text-ink-muted"
          onClick={() => {
            haptic.light();
            setMenu(true);
          }}
        >
          <MoreIcon width={22} height={22} />
        </IconTap>
      </div>
      {menu && (
        <Sheet title={file.name} onClose={() => setMenu(false)}>
          <SheetItem icon={<FileIcon width={22} height={22} />} label="Open" onClick={() => (setMenu(false), open())} />
          <SheetItem icon={<XIcon width={22} height={22} />} label="Remove from Recent" hint="The file itself stays on your phone" onClick={() => (setMenu(false), remove())} />
        </Sheet>
      )}
      {lost && (
        <Sheet title="Can't open this file now" onClose={() => setLost(null)}>
          <p className="px-1 pb-3 text-[15px] leading-relaxed text-ink-muted">
            {lost === 'gone' ? (
              <>
                <span className="text-ink">{file.name}</span> may have been moved, renamed or deleted.
              </>
            ) : (
              <>
                Android lets DreamPDF read a file from another app (like WhatsApp) only until DreamPDF closes. Open{' '}
                <span className="text-ink">{file.name}</span> again from that app
                {file.page > 0 ? ` and it will come back to page ${Math.min(file.page, file.pages - 1) + 1}` : ''}.
              </>
            )}
          </p>
          <SheetItem icon={<XIcon width={22} height={22} />} label="Remove from Recent" onClick={() => (setLost(null), remove())} />
          <SheetItem icon={<FolderIcon width={22} height={22} />} label="Find it on this phone" hint="Choose the file again" onClick={() => (setLost(null), pickAndOpen())} />
        </Sheet>
      )}
    </li>
  );
}

/** Which file a tool should work on: one that's open, or one from the phone. */
function ChooseFile({ tool, onClose }: { tool: PhoneTool; onClose: () => void }) {
  const docs = useStore((s) => s.docs);
  const run = (doc: Doc) => {
    onClose();
    openDoc(doc);
    // Let the file screen come up first, then the tool over it.
    requestAnimationFrame(() => tool.run());
  };
  return (
    <Sheet title={`${tool.label}: which file?`} onClose={onClose}>
      {docs.map((d) => (
        <SheetItem key={d.id} icon={<FileIcon width={22} height={22} />} label={d.name} hint={`${d.pages.length} pages`} onClick={() => run(d)} />
      ))}
      <SheetItem
        icon={<FolderIcon width={22} height={22} />}
        label="Choose from phone"
        onClick={async () => {
          onClose();
          const before = useStore.getState().activeId;
          await pickAndOpen();
          const now = useStore.getState().activeId;
          if (now && now !== before) requestAnimationFrame(() => tool.run());
        }}
      />
    </Sheet>
  );
}
