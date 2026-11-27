import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useContents } from '../lib/outline';
import { currentItem, flatten, parentsOf, visibleItems, type ContentsItem } from '../lib/outlineMap';
import type { Doc } from '../store';
import { BookIcon, ChevronRightIcon } from './icons';
import { tip } from './parts/tip';
import { readerFor } from './ReadView';
import { Button, cx } from './ui';

/** Folded and unfolded headings, per file, for as long as the app runs. */
const opened = new Map<string, Set<string>>();
/** Every heading each file has shown, so only new ones are unfolded by themselves. */
const seen = new Map<string, Set<string>>();

/** At first, short lists show their second level; long ones only the top. */
function firstOpen(items: ContentsItem[]): Set<string> {
  return new Set(flatten(items).length <= 40 ? items.filter((i) => i.children.length).map((i) => i.key) : []);
}

/**
 * The file's contents list (its outline) beside the reader: click a heading to go there, the
 * section being read is marked and kept in view. Keys: arrows move, Right / Left unfold and fold,
 * Enter goes there.
 */
export function ContentsPanel({ doc, onShowPages }: { doc: Doc; onShowPages: () => void }) {
  const items = useContents(doc);
  const [open, setOpenState] = useState<Set<string>>(() => opened.get(doc.id) ?? new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const moveFocus = useRef(false);

  // Headings seen for the first time (the file's, or a file merged in) unfold if the list is short.
  useEffect(() => {
    if (!items) return;
    const known = seen.get(doc.id) ?? new Set<string>();
    const fresh = [...firstOpen(items)].filter((k) => !known.has(k));
    for (const i of flatten(items)) known.add(i.key);
    seen.set(doc.id, known);
    if (!fresh.length) return;
    const next = new Set([...(opened.get(doc.id) ?? []), ...fresh]);
    opened.set(doc.id, next);
    setOpenState(next);
  }, [items, doc.id]);
  const setOpen = (next: Set<string>) => {
    opened.set(doc.id, next);
    setOpenState(next);
  };

  const shown = useMemo(() => (items ? visibleItems(items, open) : []), [items, open]);
  // The section being read; if it's folded away, the heading it's under.
  const current = useMemo(() => {
    if (!items) return null;
    const c = currentItem(items, doc.readIndex);
    if (!c) return null;
    if (shown.some((i) => i.key === c.key)) return c.key;
    return parentsOf(items, c.key).find((k) => !open.has(k)) ?? null;
  }, [items, doc.readIndex, shown, open]);

  // Keep the section being read in view.
  useEffect(() => {
    if (!current) return;
    listRef.current?.querySelector(`[data-key="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  // Arrow keys move the focus once the row is there.
  useEffect(() => {
    if (!moveFocus.current || !focusKey) return;
    moveFocus.current = false;
    listRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }, [focusKey, shown]);

  if (!items) {
    return <p className="px-3.5 py-3 text-xs text-ink-faint">Reading the contents…</p>;
  }
  if (!items.length) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
        <BookIcon width={20} height={20} className="text-ink-faint" />
        <p className="text-sm font-medium text-ink">This file has no contents list</p>
        <p className="text-xs leading-snug text-ink-muted">Some PDFs list their chapters here. This one doesn't, so use the pages to find your way.</p>
        <Button className="mt-1" onClick={onShowPages}>
          Show pages
        </Button>
      </div>
    );
  }

  const go = (item: ContentsItem) => {
    setFocusKey(item.key);
    readerFor(doc.id)?.jumpTo?.(item.index, item.top === null ? undefined : { top: item.top, left: null });
  };
  const toggle = (item: ContentsItem) => {
    const next = new Set(open);
    if (next.has(item.key)) next.delete(item.key);
    else next.add(item.key);
    setOpen(next);
  };
  const focusRow = (key: string) => {
    moveFocus.current = true;
    setFocusKey(key);
  };
  const tabStop = focusKey && shown.some((i) => i.key === focusKey) ? focusKey : (current ?? shown[0]?.key);

  const onKeyDown = (e: KeyboardEvent, item: ContentsItem) => {
    const at = shown.findIndex((i) => i.key === item.key);
    const isOpen = open.has(item.key);
    const handled = () => {
      e.preventDefault();
      e.stopPropagation(); // not the reader's own arrow keys
    };
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'ArrowDown' && shown[at + 1]) (handled(), focusRow(shown[at + 1]!.key));
    else if (e.key === 'ArrowUp' && at > 0) (handled(), focusRow(shown[at - 1]!.key));
    else if (e.key === 'Home') (handled(), focusRow(shown[0]!.key));
    else if (e.key === 'End') (handled(), focusRow(shown.at(-1)!.key));
    else if (e.key === 'ArrowRight') {
      handled();
      if (item.children.length && !isOpen) toggle(item);
      else if (item.children.length) focusRow(item.children[0]!.key);
    } else if (e.key === 'ArrowLeft') {
      handled();
      if (isOpen) toggle(item);
      else {
        const parent = parentsOf(items, item.key).at(-1);
        if (parent) focusRow(parent);
      }
    } else if (e.key === 'Enter' || e.key === ' ') (handled(), go(item));
  };

  return (
    <ul ref={listRef} role="tree" aria-label="Contents" className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
      {shown.map((item) => {
        const isOpen = open.has(item.key);
        const isCurrent = item.key === current;
        return (
          <li
            key={item.key}
            data-key={item.key}
            role="treeitem"
            aria-level={item.depth + 1}
            aria-expanded={item.children.length ? isOpen : undefined}
            aria-current={isCurrent ? 'location' : undefined}
            aria-selected={isCurrent}
            tabIndex={item.key === tabStop ? 0 : -1}
            onKeyDown={(e) => onKeyDown(e, item)}
            onFocus={() => setFocusKey(item.key)}
            onClick={() => go(item)}
            {...tip(item.title.length > 40 ? item.title : undefined, { side: 'left' })}
            className={cx(
              'flex min-h-8 cursor-pointer items-start gap-1 rounded-md py-1.5 pr-2 text-xs leading-snug outline-none transition-colors duration-fast focus-visible:ring-2 focus-visible:ring-accent-500',
              isCurrent ? 'bg-accent-500/15 font-medium text-accent-700 dark:text-accent-300' : 'text-ink hover:bg-hover',
            )}
            style={{ paddingLeft: 4 + item.depth * 12 }}
          >
            {item.children.length ? (
              <span
                aria-hidden
                className="-my-0.5 grid h-5 w-5 shrink-0 place-items-center rounded text-ink-muted hover:bg-hover hover:text-ink"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(item);
                }}
              >
                <ChevronRightIcon width={14} height={14} className={cx('transition-transform duration-fast', isOpen && 'rotate-90')} />
              </span>
            ) : (
              <span className="w-5 shrink-0" />
            )}
            <span className={cx('line-clamp-2 min-w-0 flex-1 break-words', item.depth === 0 && !isCurrent && 'font-medium')}>{item.title}</span>
            <span className={cx('shrink-0 tabular-nums', isCurrent ? '' : 'text-ink-faint')}>{item.index + 1}</span>
          </li>
        );
      })}
    </ul>
  );
}
