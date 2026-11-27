import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useOcrPending } from '../lib/ocr';
import { clearSearch, refreshSearch, search, useSearch } from '../lib/search';
import { keyLabel } from '../lib/shortcuts';
import { getActiveDoc, useStore, type Doc } from '../store';
import { ArrowDownIcon, ArrowUpIcon, SearchIcon, XIcon } from './icons';
import { showHit, stepHit } from './searchNav';
import { IconButton, cx } from './ui';

interface FindState {
  open: boolean;
  /** What's typed; kept when the bar closes, so opening it again offers it. */
  value: string;
  /** Counts every time it's asked for, to focus the field again when it's already open. */
  asked: number;
}

export const useFind = create<FindState>()(() => ({ open: false, value: '', asked: 0 }));

/** Open the find bar (Ctrl+F): in the reader, starting from any text selected on the page. */
export function openFind() {
  const doc = getActiveDoc();
  if (!doc || doc.pages.length === 0) return;
  const picked = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '';
  if (doc.view !== 'read') useStore.getState().setView('read');
  const s = useFind.getState();
  useFind.setState({ open: true, asked: s.asked + 1, value: picked && picked.length <= 60 ? picked : s.value });
}

export function closeFind() {
  useFind.setState({ open: false });
  clearSearch();
}

/** The next or previous match; with the bar closed, opens it. */
export function findStep(by: 1 | -1) {
  if (!useFind.getState().open) openFind();
  else stepHit(by);
}

/** Find in the active document: a small bar in the corner of the reader, as in a browser. */
export function FindBar({ doc }: { doc: Doc }) {
  const { open, value, asked } = useFind();
  if (!open || doc.view !== 'read' || !doc.pages.length) return null;
  return <Bar key={doc.id} doc={doc} value={value} asked={asked} />;
}

function Bar({ doc, value, asked }: { doc: Doc; value: string; asked: number }) {
  const { query, hits, current, done, total } = useSearch();
  const reading = useOcrPending();
  const split = useStore((s) => !!s.split);
  const input = useRef<HTMLInputElement>(null);
  // Typing on searches from the page it was opened on, not from the match it just showed.
  const from = useRef(doc.readIndex);
  const [settled, setSettled] = useState('');

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [asked]);

  useEffect(() => {
    const q = value.trim();
    if (!q) {
      clearSearch();
      setSettled('');
      return;
    }
    const t = window.setTimeout(() => {
      setSettled(q);
      void search(doc, q, from.current, showHit);
    }, 150);
    return () => window.clearTimeout(t);
    // Only what's typed starts a new search; changes to the file refresh it (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Scans are read, and pages change, while the bar is open: look again, staying on the match.
  useEffect(() => {
    if (!useSearch.getState().query) return;
    const t = window.setTimeout(() => void refreshSearch(doc, showHit), 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.pages, reading]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (e.key !== 'Escape' || s.dialog || s.busy || s.drag || s.markSel) return;
      // One level at a time: selected text and a drawing tool go back first, unless the keyboard is in the bar.
      const inBar = e.target instanceof Element && !!e.target.closest('[role="search"]');
      if (!inBar && (document.getSelection()?.isCollapsed === false || s.tool !== 'pointer')) return;
      e.preventDefault();
      e.stopPropagation();
      closeFind();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => clearSearch, []);

  const step = (by: 1 | -1) => {
    if (stepHit(by)) from.current = useSearch.getState().hits[useSearch.getState().current]?.page ?? from.current;
  };
  const busy = !!settled && done < total;
  const none = !!settled && query === settled && !busy && hits.length === 0;
  let label = '';
  if (hits.length) label = `${current + 1} of ${hits.length}${busy ? '+' : ''}`;
  else if (busy) label = `Page ${done} of ${total}`;
  else if (none) label = 'No matches';

  return (
    <div
      role="search"
      aria-label="Find in this file"
      className={cx('anim-menu absolute right-5 z-40 w-[21rem] max-w-[calc(100%-2rem)] rounded-xl border border-line bg-elevated p-1.5 shadow-xl shadow-black/25', split ? 'top-12' : 'top-3')}
      // Presses here mustn't pan or draw on the page, nor close a mark being edited.
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-0.5">
        <label
          className={cx(
            'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-sunken pr-2 pl-2.5 ring-1 transition-shadow focus-within:ring-2',
            none ? 'ring-bad/70 focus-within:ring-bad/70' : 'ring-line focus-within:ring-accent-500',
          )}
        >
          <SearchIcon width={16} height={16} className="shrink-0 text-ink-faint" />
          <input
            ref={input}
            aria-label="Find in this file"
            placeholder="Find in this file"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-faint"
            value={value}
            onChange={(e) => useFind.setState({ value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }}
          />
          <span className={cx('shrink-0 text-xs tabular-nums', none ? 'text-bad' : 'text-ink-muted')} aria-live="polite">
            {label}
          </span>
        </label>
        <IconButton label={`Previous match (Shift+Enter, ${keyLabel('findPrev')})`} disabled={!hits.length} onClick={() => step(-1)}>
          <ArrowUpIcon width={16} height={16} />
        </IconButton>
        <IconButton label={`Next match (Enter, ${keyLabel('findNext')})`} disabled={!hits.length} onClick={() => step(1)}>
          <ArrowDownIcon width={16} height={16} />
        </IconButton>
        <IconButton label="Close (Esc)" onClick={closeFind}>
          <XIcon width={16} height={16} />
        </IconButton>
      </div>
      {reading > 0 && !!settled && (
        <p className="px-2.5 pt-1.5 pb-0.5 text-xs text-ink-muted">
          Still reading {reading} scanned page{reading === 1 ? '' : 's'}; matches will appear as they're read.
        </p>
      )}
    </div>
  );
}
