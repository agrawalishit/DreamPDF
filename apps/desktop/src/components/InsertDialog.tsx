import { IS_PHONE } from '../lib/phone';
import { useMemo, useState } from 'react';
import { clonePages } from '@dreampdf/engine';
import { pickAndInsert } from '../actions';
import { useActiveDoc, useStore } from '../store';
import { CheckIcon, FileIcon, FolderIcon, MergeIcon } from './icons';
import { Thumb } from './PageCard';
import { Button, Dialog, Segmented, cx } from './ui';

type Where = 'start' | 'after' | 'end';

/** Insert pages from any open document (or from disk) into the active one. */
export function InsertDialog() {
  const target = useActiveDoc();
  const docs = useStore((s) => s.docs);
  const sources = useStore((s) => s.sources);
  const selected = useStore((s) => s.selected);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);

  const others = docs.filter((d) => d.id !== target?.id);
  const [fromId, setFromId] = useState(others[0]?.id ?? target?.id ?? '');
  const from = docs.find((d) => d.id === fromId);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // Default position: after the selection if there is one, else at the end.
  const afterIndex = useMemo(() => {
    const idxs = target?.pages.flatMap((p, i) => (selected.has(p.id) ? [i] : [])) ?? [];
    return idxs.length ? Math.max(...idxs) + 1 : null;
  }, [target, selected]);
  const [where, setWhere] = useState<Where>(afterIndex !== null ? 'after' : 'end');

  if (!target) return null;
  const at = where === 'start' ? 0 : where === 'after' && afterIndex !== null ? afterIndex : target.pages.length;

  const chooseDoc = (id: string) => {
    setFromId(id);
    setPicked(new Set());
  };
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const insert = () => {
    if (!from) return;
    const pages = from.pages.filter((p) => picked.has(p.id));
    useStore.getState().insert(clonePages(pages), at);
    close();
  };

  const allPicked = !!from && from.pages.length > 0 && from.pages.every((p) => picked.has(p.id));

  return (
    <Dialog
      title={`Insert pages into "${target.name}"`}
      width="max-w-6xl"
      onClose={close}
      footer={
        <>
          <Button
            variant="outline"
            className="mr-auto"
            onClick={async () => {
              close();
              await pickAndInsert(at);
            }}
          >
            <FolderIcon width={16} height={16} /> {IS_PHONE ? 'From phone…' : 'From computer…'}
          </Button>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={picked.size === 0} onClick={insert}>
            Insert {picked.size || ''} page{picked.size === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-xs font-medium text-ink-muted">Insert</span>
        <Segmented<Where>
          value={where}
          onChange={setWhere}
          options={[
            { value: 'start', label: 'At the start' },
            ...(afterIndex !== null ? [{ value: 'after' as const, label: `After page ${afterIndex}` }] : []),
            { value: 'end', label: 'At the end' },
          ]}
        />
      </div>

      <div className="flex h-[64vh] overflow-hidden rounded-lg border border-line">
        <ul className="w-48 shrink-0 overflow-y-auto border-r border-line bg-canvas p-1.5" aria-label="Documents">
          {docs.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => chooseDoc(d.id)}
                className={cx(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left',
                  d.id === fromId ? 'bg-press' : 'hover:bg-hover',
                )}
              >
                <span className="text-ink-muted">
                  {d.kind === 'merge' ? <MergeIcon width={14} height={14} /> : <FileIcon width={14} height={14} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{d.name}</span>
                  <span className="block text-xs text-ink-faint">
                    {d.id === target.id ? 'this document · ' : ''}
                    {d.pages.length} pages
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-xs text-ink-muted">
            <span>{picked.size ? `${picked.size} selected` : 'Click pages to choose them'}</span>
            {from && from.pages.length > 0 && (
              <button
                type="button"
                className="rounded px-1.5 py-0.5 font-medium text-accent-600 hover:bg-hover dark:text-accent-300"
                onClick={() => setPicked(allPicked ? new Set() : new Set(from.pages.map((p) => p.id)))}
              >
                {allPicked ? 'Select none' : 'Select all'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap content-start gap-2 overflow-y-auto p-3">
            {from?.pages.map((p, i) => {
              const on = picked.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggle(p.id)}
                  aria-pressed={on}
                  className="flex flex-col items-center rounded-lg p-1 outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                >
                  <span
                    className={cx(
                      'relative rounded-md transition-colors',
                      on ? 'bg-accent-500/15 ring-2 ring-accent-500' : 'bg-tile hover:bg-tile-hover',
                    )}
                  >
                    <Thumb source={sources.get(p.sourceId)} page={p} size={104} />
                    {on && (
                      <span className="absolute top-1 left-1 grid h-5 w-5 place-items-center rounded-full bg-accent-600 text-white shadow">
                        <CheckIcon width={12} height={12} strokeWidth={3} />
                      </span>
                    )}
                  </span>
                  <span className={cx('mt-1 text-xs tabular-nums', on ? 'font-semibold text-accent-600 dark:text-accent-300' : 'text-ink-muted')}>
                    {i + 1}
                  </span>
                </button>
              );
            })}
            {!from && <p className="p-4 text-[13px] text-ink-faint">Open another file to insert pages from it.</p>}
          </div>
        </div>
      </div>
      <p className="mt-2 text-xs text-ink-faint">
        Pages are copied with their rotation and marks. The other document isn't changed.
      </p>
    </Dialog>
  );
}

