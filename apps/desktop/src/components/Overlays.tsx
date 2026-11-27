import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IS_PHONE } from '../lib/phone';
import { DEFAULT_APP_STEPS, neverPrompt, openDefaultAppsSettings, snoozePrompt, useDefaultAppPrompt } from '../lib/defaultApp';
import { pickAndOpen } from '../actions';
import { useOcrPending } from '../lib/ocr';
import { keyLabel } from '../lib/shortcuts';
import { TONE, TOOLS, useToolContext, type Tool } from '../lib/tools';
import { useActiveDoc, useStore, type Toast } from '../store';
import { describePageSize, formatBytes } from '../lib/format';
import { totalRotation, viewport } from '../lib/geometry';
import { usePageInfo } from './Annotations';
import {
  FolderIcon,
  ImageIcon,
  MergeIcon,
  KeyboardIcon,
  UnlockIcon,
  UploadIcon,
  XIcon,
} from './icons';
import { EASE_OUT, SPEED, reducedMotion } from './parts/motion';
import { useLayer } from './parts/layers';
import { useLeave } from './parts/useLeave';
import { Button, IconButton, cx } from './ui';
import { tip } from './parts/tip';

/** Floating bar shown while pages are selected: the tools most used on them, and Delete on its own at the end. */
export function SelectionBar() {
  const n = useStore((s) => s.selected.size);
  const ctx = useToolContext();
  if (n === 0) return null;
  const tool = (t: Tool, name: string) => (
    <Button variant={t.group === 'delete' ? 'danger' : 'ghost'} aria-label={t.shortName} tip={t.hint(ctx)} shortcut={t.shortcut} onClick={() => t.run()}>
      <t.icon className={cx('size-icon-md', t.group !== 'delete' && TONE[t.group])} />
      <span className="max-sm:hidden">{name}</span>
    </Button>
  );
  return <SelectionTools n={n} tool={tool} />;
}

function SelectionTools({ n, tool }: { n: number; tool: (t: Tool, name: string) => ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useLeave(bar, 'rise', { key: 'selection' });
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
      <div
        ref={bar}
        role="toolbar"
        aria-label="Selected pages"
        className="anim-rise pointer-events-auto flex items-center gap-0.5 rounded-xl border border-line bg-elevated p-1 shadow-xl shadow-black/20"
      >
        <IconButton label="Clear selection" shortcut="clearSelection" onClick={() => useStore.getState().clearSelection()}>
          <XIcon className="size-icon-md" />
        </IconButton>
        <span className="mr-2 text-[13px] font-semibold whitespace-nowrap text-ink tabular-nums">{n} selected</span>
        {tool(TOOLS.rotateLeft, 'Left')}
        {tool(TOOLS.rotateRight, 'Right')}
        {tool(TOOLS.duplicate, 'Duplicate')}
        {tool(TOOLS.extractSelected, 'Extract')}
        <div className="mx-2 h-5 w-px bg-line-strong" />
        {tool(TOOLS.deletePages, 'Delete')}
      </div>
    </div>
  );
}

/** A fact that opens the tool behind it. */
function FactButton({ t, children }: { t: Tool; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => t.run()}
      {...tip(t.name.replace('…', ''), { more: 'Click to change or remove it' })}
      className="-mx-1.5 flex h-6 items-center gap-1 rounded-md px-1.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent-500"
    >
      <t.icon className="size-icon-sm" />
      {children}
    </button>
  );
}

function Fact({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cx('flex shrink-0 items-center gap-3 whitespace-nowrap', className)}>
      <span aria-hidden className="h-3 w-px bg-line-strong" />
      {children}
    </span>
  );
}

/** Facts about the file, left to right in the order they matter; the last ones go first in a narrow window. */
export function StatusBar() {
  const ocrPending = useOcrPending();
  const doc = useActiveDoc();
  const selected = useStore((s) => s.selected);
  const sources = useStore((s) => s.sources);
  const n = doc?.pages.length ?? 0;
  const reading = doc?.view === 'read';
  // The page the size is about: the reader's page, else the first selected, else page 1.
  const focusIdx = !doc ? 0 : reading ? doc.readIndex : Math.max(0, doc.pages.findIndex((p) => selected.has(p.id)));
  const focus = doc?.pages[Math.min(focusIdx, n - 1)];
  const info = usePageInfo(focus ? sources.get(focus.sourceId) : undefined, focus?.pageIndex ?? 0);
  if (!doc) return null;
  const fileSize = doc.sourceId ? sources.get(doc.sourceId)?.bytes.length : undefined;
  const vis = info && focus ? viewport(info, totalRotation(info, focus.rotation)) : null;
  const paper = vis ? describePageSize(vis.width, vis.height) : null;
  const saved = doc.dirty ? (doc.path ? 'Unsaved changes' : 'Not saved yet') : doc.path ? 'Saved' : '';

  return (
    <footer className="flex h-8 shrink-0 items-center gap-3 overflow-hidden border-t border-line bg-panel px-4 text-xs text-ink-muted tabular-nums">
      <span className="shrink-0 whitespace-nowrap text-ink">
        {!reading && selected.size > 0 ? `${selected.size} of ${n} pages selected` : `${n} page${n === 1 ? '' : 's'}`}
      </span>
      {saved && <Fact className={doc.dirty ? 'text-status' : undefined}>{saved}</Fact>}
      {paper && (
        <Fact className="max-sm:hidden">
          <span {...tip(`Size of ${reading ? 'this' : selected.size ? 'the selected' : 'the first'} page`)}>
            {paper.name ? `${paper.name} ${paper.orientation.toLowerCase()}` : paper.orientation} · {paper.mm}
          </span>
        </Fact>
      )}
      {fileSize !== undefined && <Fact className="max-md:hidden">{formatBytes(fileSize)}</Fact>}
      {ocrPending > 0 && (
        <Fact className="max-md:hidden">
          <span className="flex items-center gap-1.5" {...tip('Reading text on scanned pages, so it can be selected and copied')}>
            <span aria-hidden className="h-3 w-3 shrink-0 rounded-full border-2 border-accent-500 border-t-transparent motion-safe:animate-spin" />
            Reading text · {ocrPending} left
          </span>
        </Fact>
      )}
      {doc.numbers && (
        <Fact className="text-tool-stamp">
          <FactButton t={TOOLS.pageNumbers}>Page numbers</FactButton>
        </Fact>
      )}
      {doc.watermark && (
        <Fact className="text-tool-stamp">
          <FactButton t={TOOLS.watermark}>Watermark</FactButton>
        </Fact>
      )}
      {doc.protection && (
        <Fact className="text-tool-secure">
          <FactButton t={TOOLS.lock}>Password</FactButton>
        </Fact>
      )}
      {doc.kind === 'merge' && !reading && <Fact className="max-lg:hidden">Each colour is a source file</Fact>}
    </footer>
  );
}

export function EmptyState({ dragging }: { dragging: boolean }) {
  const setDialog = useStore((s) => s.setDialog);
  const quick = [
    { label: 'Merge PDFs', icon: <MergeIcon width={16} height={16} />, run: () => setDialog('merge') },
    { label: 'Images to PDF', icon: <ImageIcon width={16} height={16} />, run: () => setDialog('imagesToPdf') },
    { label: 'Unlock a PDF', icon: <UnlockIcon width={16} height={16} />, run: () => setDialog('unlock') },
  ];
  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto p-6">
      <div
        className={cx(
          'anim-pop flex w-full max-w-lg flex-col items-center rounded-2xl border-2 border-dashed px-8 py-12 text-center transition-colors duration-slow',
          dragging ? 'border-accent-500 bg-accent-500/8' : 'border-line-strong',
        )}
      >
        <span className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-accent-500/12 text-accent-600 dark:bg-accent-400/15 dark:text-accent-300">
          <UploadIcon width={26} height={26} />
        </span>
        <h1 className="text-lg font-semibold text-ink">{dragging ? 'Drop to open' : 'Open PDFs or images'}</h1>
        <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-ink-muted">
          Each file opens in its own tab. Read, mark up, reorder, split and merge. Your files never leave this computer.
        </p>
        <Button variant="primary" className="mt-6 h-9 px-4" onClick={() => pickAndOpen()}>
          <FolderIcon width={16} height={16} /> Choose files
        </Button>
        <p className="mt-3 text-xs text-ink-faint">PDF, PNG, JPG, WebP, GIF, BMP · drop them here or press {keyLabel('open')}</p>
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {quick.map((q) => (
          <Button key={q.label} variant="outline" onClick={q.run}>
            {q.icon} {q.label}
          </Button>
        ))}
        <Button onClick={() => setDialog('shortcuts')}>
          <KeyboardIcon width={16} height={16} /> Shortcuts <span className="text-ink-faint">{keyLabel('shortcuts')}</span>
        </Button>
      </div>
    </div>
  );
}

export function DropOverlay() {
  return (
    <div className="anim-fade pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-accent-500 bg-accent-500/8">
      <span className="rounded-lg bg-accent-600 px-4 py-2 text-[13px] font-medium text-white shadow-lg">
        Drop to open as new tabs · or drop on a page to insert it there
      </span>
    </div>
  );
}

/** Asks once in a while to become the default PDF app, with the way to do it. */
export function DefaultAppPrompt() {
  const [show, hide] = useDefaultAppPrompt();
  const toast = useStore((s) => s.toast);
  const [opened, setOpened] = useState(false);
  if (!show) return null;
  const dismiss = (remember: () => void) => {
    remember();
    hide();
  };
  return (
    <div role="status" className="anim-rise fixed bottom-4 left-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-elevated p-4 shadow-2xl shadow-black/30">
      <p className="text-[13px] font-semibold text-ink">Open your PDFs with DreamPDF?</p>
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">{opened ? DEFAULT_APP_STEPS : 'Windows asks you to choose this in its Settings. It only changes PDF files.'}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            // Stays up with the steps; it goes by itself once DreamPDF is the default.
            setOpened(true);
            snoozePrompt();
            openDefaultAppsSettings().catch((e) => toast('error', String(e)));
          }}
        >
          {opened ? 'Open Settings again' : 'Make default'}
        </Button>
        <Button variant="outline" onClick={() => dismiss(snoozePrompt)}>
          {opened ? 'Close' : 'Not now'}
        </Button>
        <button type="button" className="text-xs text-ink-muted hover:underline" onClick={() => dismiss(neverPrompt)}>
          Don't ask again
        </button>
      </div>
    </div>
  );
}

/** A message may come with a button ("Undo"). */
type Message = Toast & { action?: { label: string; run(): void } };

const MAX_MESSAGES = 3;

/** One message in the corner. Errors stay until they are closed. */
function MessageCard({ t }: { t: Message }) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useStore((s) => s.dismissToast);
  useLeave(ref, 'rise');
  return (
    <div
      ref={ref}
      data-message={t.id}
      role={t.kind === 'error' ? 'alert' : 'status'}
      className="anim-rise pointer-events-auto flex items-start gap-2.5 rounded-lg border border-line bg-elevated py-1.5 pr-1.5 pl-3 text-[13px] text-ink shadow-xl shadow-black/15"
    >
      <span className={cx('mt-2.5 size-2 shrink-0 rounded-full', t.kind === 'error' ? 'bg-bad' : t.kind === 'success' ? 'bg-good' : 'bg-accent-500')} />
      <span className="min-w-0 flex-1 py-1 leading-5 wrap-anywhere">
        {t.kind === 'error' && <span className="sr-only">Error: </span>}
        {t.text}
      </span>
      {t.action && (
        <Button
          className="h-7 px-2 text-accent-700 dark:text-accent-300"
          onClick={() => {
            dismiss(t.id);
            t.action!.run();
          }}
        >
          {t.action.label}
        </Button>
      )}
      <IconButton label="Close" className="h-7 w-7 text-ink-muted" onClick={() => dismiss(t.id)}>
        <XIcon className="size-icon-sm" />
      </IconButton>
    </div>
  );
}

/** Messages that stay slide to their new place when another one comes or goes. */
function useSettle(ids: string) {
  const list = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    for (const el of list.current?.querySelectorAll<HTMLElement>('[data-message]') ?? []) {
      const id = el.dataset.message!;
      now.set(id, el.offsetTop + (list.current!.offsetTop ?? 0));
      const was = tops.current.get(id);
      const by = was === undefined ? 0 : was - now.get(id)!;
      if (by && !reducedMotion()) el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: SPEED.mid, easing: EASE_OUT });
    }
    tops.current = now;
  }, [ids]);
  return list;
}

function Messages() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const shown = toasts.slice(-MAX_MESSAGES);
  const more = toasts.length - shown.length;
  const list = useSettle(shown.map((t) => t.id).join());
  return (
    <div ref={list} className="pointer-events-none fixed right-4 bottom-12 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {more > 0 && (
        <div className="anim-fade pointer-events-auto flex items-center gap-1 self-end rounded-lg border border-line bg-elevated py-0.5 pr-0.5 pl-3 text-xs text-ink-muted shadow-xl shadow-black/15">
          {more} more
          <Button className="h-7 px-2 text-xs" onClick={() => toasts.forEach((t) => dismiss(t.id))}>
            Close all
          </Button>
        </div>
      )}
      {shown.map((t) => (
        <MessageCard key={t.id} t={t} />
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  if (!IS_PHONE) return <Messages />;
  // A small pill above the bottom bar; a tap dismisses it.
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-6">
      {toasts.map((t) => (
        <button
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          onClick={() => dismiss(t.id)}
          className={cx(
            'anim-rise pointer-events-auto max-w-full rounded-full px-4 py-2.5 text-center text-sm font-medium shadow-xl shadow-black/30',
            t.kind === 'error' ? 'bg-red-600 text-white' : 'bg-ink text-canvas',
          )}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}

export function BusyOverlay() {
  const busy = useStore((s) => s.busy);
  return busy ? <Busy text={busy} /> : null;
}

function Busy({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref, 'fade', { key: 'busy' });
  // Esc and Enter don't reach what is behind it.
  useLayer(true, () => {}, ref);
  return (
    <div ref={ref} role="status" tabIndex={-1} className="anim-fade fixed inset-0 z-50 grid place-items-center bg-black/25 outline-none">
      <div data-leave="pop" className="anim-pop flex items-center gap-3 rounded-xl border border-line bg-elevated px-5 py-3.5 shadow-2xl">
        <span aria-hidden className="spinner size-5" />
        <span className="text-[13px] font-medium text-ink">{text}</span>
      </div>
    </div>
  );
}
