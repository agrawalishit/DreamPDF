import { useEffect, useRef, useState } from 'react';
import { haptic } from '../../lib/haptics';
import { useOcrPending } from '../../lib/ocr';
import { clearSearch, search, useSearch } from '../../lib/search';
import type { Doc } from '../../store';
import { ArrowDownIcon, ArrowUpIcon, ChevronLeftIcon, XIcon } from '../icons';
import { showHit, stepHit } from '../searchNav';
import { IconTap } from './parts';

const step = (by: 1 | -1) => {
  if (stepHit(by)) haptic.select();
};

/** The top bar while searching: a field to type in. */
export function SearchTop({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const ocrPending = useOcrPending();
  // Scanned pages read while the search had found nothing: look again.
  useEffect(() => {
    const st = useSearch.getState();
    if (value.trim().length >= 2 && !st.hits.length && st.done >= st.total) search(doc, value.trim(), doc.readIndex, showHit);
    // Only when the number of pages still being read changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocrPending]);
  // Searching is typing: the keyboard comes straight up.
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const q = value.trim();
    if (q.length < 2) {
      if (useSearch.getState().query) clearSearch();
      return;
    }
    const t = window.setTimeout(() => search(doc, q, doc.readIndex, showHit), 250);
    return () => window.clearTimeout(t);
    // A new search starts from the page being read when typing stops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, doc.id]);
  return (
    <header className="anim-fade absolute inset-x-0 top-0 z-20 flex h-14 shrink-0 items-center gap-1 border-b border-line bg-panel pr-2">
      <IconTap label="Close search" onClick={onClose}>
        <ChevronLeftIcon width={24} height={24} />
      </IconTap>
      <form
        className="flex h-11 min-w-0 flex-1 items-center rounded-full bg-sunken pr-1 pl-4 ring-1 ring-line focus-within:ring-2 focus-within:ring-accent-500"
        onSubmit={(e) => {
          e.preventDefault();
          // Done typing: hide the keyboard so the page shows.
          input.current?.blur();
        }}
      >
        <input
          ref={input}
          type="search"
          enterKeyHint="search"
          aria-label="Search in this file"
          placeholder="Search in this file"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-faint [&::-webkit-search-cancel-button]:hidden"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {value && (
          <button
            type="button"
            aria-label="Clear"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-muted active:bg-hover"
            onClick={() => {
              setValue('');
              input.current?.focus();
            }}
          >
            <XIcon width={18} height={18} />
          </button>
        )}
      </form>
    </header>
  );
}

/** The bottom bar while searching: how many matches, and previous / next. */
export function SearchBar() {
  const { query, hits, current, done, total } = useSearch();
  const reading = useOcrPending();
  const busy = done < total;
  let label: string;
  if (!query) label = 'Type at least 2 letters';
  else if (hits.length) label = `${current + 1} of ${hits.length}${busy ? '+' : ''}`;
  else if (busy) label = `Searching… page ${done} of ${total}`;
  else label = reading ? 'No matches yet, still reading scans' : 'No matches';
  return (
    <nav className="absolute inset-x-0 bottom-0 z-30 flex h-16 items-center gap-1 border-t border-line bg-panel pr-2 pl-5">
      <div className="min-w-0 flex-1 truncate text-[15px] text-ink-muted tabular-nums" aria-live="polite">
        {hits.length > 0 ? <span className="font-semibold text-ink">{label}</span> : label}
      </div>
      <IconTap label="Previous match" disabled={!hits.length} onClick={() => step(-1)}>
        <ArrowUpIcon width={22} height={22} />
      </IconTap>
      <IconTap label="Next match" disabled={!hits.length} onClick={() => step(1)}>
        <ArrowDownIcon width={22} height={22} />
      </IconTap>
    </nav>
  );
}

export { clearSearch };
