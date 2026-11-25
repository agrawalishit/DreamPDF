import { IS_PHONE } from '../lib/phone';
import { useMemo, useState } from 'react';
import { parsePageSelection, splitByRanges, splitEvery, type PageRef } from '@dreampdf/engine';
import { exportGroups, exportPages } from '../actions';
import { stripExtension } from '../lib/sources';
import { useActiveDoc, useStore } from '../store';
import { PencilIcon } from './icons';
import { DialogButtons } from './parts/DialogButtons';
import { Dialog, IconButton, Segmented, cx, inputClass, labelClass } from './ui';

type Mode = 'ranges' | 'every';

/** "1-3" / "5" label for a group, using document page numbers. */
function groupLabel(pages: PageRef[], group: PageRef[]): string {
  const pos = group.map((p) => pages.indexOf(p) + 1);
  const first = pos[0]!;
  const last = pos.at(-1)!;
  return pos.length === 1 ? `${first}` : `${first}-${last}`;
}

/** 0-based indices -> "1-3, 5, 8-9" */
function toRanges(idx: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] === idx[j]! + 1) j++;
    parts.push(i === j ? `${idx[i]! + 1}` : `${idx[i]! + 1}-${idx[j]! + 1}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/** Split the active document into several PDFs, or (extract) save some of its pages as one PDF. */
export function SplitDialog({ extract = false }: { extract?: boolean }) {
  const doc = useActiveDoc();
  const pages = useMemo(() => doc?.pages ?? [], [doc]);
  const selected = useStore((s) => s.selected);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);

  const [mode, setMode] = useState<Mode>('ranges');
  const [ranges, setRanges] = useState(() =>
    extract ? toRanges(pages.flatMap((p, i) => (selected.has(p.id) ? [i] : []))) : '',
  );
  const [every, setEvery] = useState(1);
  const selectionRanges = toRanges(pages.flatMap((p, i) => (selected.has(p.id) ? [i] : [])));
  const docBase = doc ? (doc.kind === 'file' ? stripExtension(doc.name) : doc.name) : 'document';
  // Split: prefix for every part. Extract: the one output file's name.
  const [baseName, setBaseName] = useState(extract ? `${docBase} (extract)` : docBase);

  const result = useMemo((): { groups: PageRef[][]; error: string | null } => {
    try {
      if (extract || mode === 'ranges') {
        if (!ranges.trim()) return { groups: [], error: null };
        if (extract) {
          const picked = parsePageSelection(ranges, pages.length).map((i) => pages[i]!);
          return { groups: [picked], error: null };
        }
        return { groups: splitByRanges(pages, ranges), error: null };
      }
      return { groups: splitEvery(pages, every), error: null };
    } catch (e) {
      return { groups: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [extract, mode, ranges, every, pages]);

  const defaults = extract
    ? [`${baseName.trim().replace(/[\\/:*?"<>|]/g, '').replace(/\.pdf$/i, '') || 'document'}.pdf`]
    : result.groups.map((g) => `${baseName || 'document'}_p${groupLabel(pages, g)}.pdf`);
  // Per-file renames, keyed by the generated name so they survive small range edits.
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const names = defaults.map((d) => renamed[d] ?? d);
  const commitRename = (i: number, value: string) => {
    const v = value.trim().replace(/[\\/:*?"<>|]/g, '');
    setEditing(null);
    if (!v) return;
    setRenamed((cur) => ({ ...cur, [defaults[i]!]: /\.pdf$/i.test(v) ? v : `${v}.pdf` }));
  };

  const save = async () => {
    const ok = extract ? await exportPages(result.groups[0] ?? [], names[0]!) : await exportGroups(result.groups, names);
    if (ok) close();
  };

  const n = result.groups.length;
  const extractCount = result.groups[0]?.length ?? 0;

  return (
    <Dialog
      title={extract ? 'Extract pages' : 'Split into files'}
      onClose={close}
      footer={
        <DialogButtons
          onCancel={close}
          main={{
            label: extract
              ? `Save ${extractCount || ''} page${extractCount === 1 ? '' : 's'} as PDF`
              : `Save ${n || ''} file${n === 1 ? '' : 's'}`,
            disabled: extract ? extractCount === 0 : n === 0,
            onClick: save,
          }}
        />
      }
    >
      {!extract && (
        <Segmented<Mode>
          className="mb-4"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'ranges', label: 'By page ranges' },
            { value: 'every', label: 'Every N pages' },
          ]}
        />
      )}

      {(extract || mode === 'ranges') && (
        <div className="mb-4">
          <div className="flex items-end justify-between gap-2">
            <label className={labelClass} htmlFor="ranges">
              {extract ? 'Pages to extract' : 'Page ranges (each comma-separated part becomes one file)'}
            </label>
            {selectionRanges && selectionRanges !== ranges && (
              <button
                type="button"
                onClick={() => setRanges(selectionRanges)}
                className="mb-1.5 shrink-0 text-xs font-medium text-accent-600 hover:underline dark:text-accent-300"
              >
                Use selection ({selected.size})
              </button>
            )}
          </div>
          <input
            id="ranges"
            autoFocus={!IS_PHONE}
            className={inputClass}
            placeholder={extract ? 'e.g. 2, 5-7' : 'e.g. 1-3, 5, 8-'}
            value={ranges}
            onChange={(e) => setRanges(e.target.value)}
          />
          <p className="mt-1.5 text-xs text-ink-faint">
            {doc?.name} has {pages.length} pages. "8-" means 8 to the end.
            {extract && ' Selected pages are filled in for you.'}
          </p>
        </div>
      )}

      {!extract && mode === 'every' && (
        <div className="mb-4">
          <label className={labelClass} htmlFor="every">
            Pages per file
          </label>
          <input
            id="every"
            type="number"
            min={1}
            max={Math.max(1, pages.length)}
            className={cx(inputClass, 'w-32')}
            value={every}
            onChange={(e) => setEvery(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
          />
        </div>
      )}

      <div className="mb-4">
        <label className={labelClass} htmlFor="base">
          {extract ? 'Save as' : 'Name prefix'}
        </label>
        <div className="relative">
          <input
            id="base"
            className={cx(inputClass, extract && 'pr-12')}
            value={baseName}
            onChange={(e) => setBaseName(e.target.value)}
          />
          {extract && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-ink-faint">.pdf</span>}
        </div>
        {extract ? (
          <p className="mt-1.5 text-xs text-ink-faint">
            {extractCount ? `${extractCount} page${extractCount === 1 ? '' : 's'} → one new PDF, opened as a new tab after saving.` : result.error ?? ''}
          </p>
        ) : (
          <p className="mt-1.5 text-xs text-ink-faint">
            Each file is named prefix_p&lt;pages&gt;.pdf. Click the pencil to give one file its own name.
          </p>
        )}
      </div>

      {!extract && <div className="overflow-hidden rounded-lg border border-line">
        <div className="border-b border-line bg-canvas px-3 py-2 text-xs font-medium text-ink-muted">
          {extract
            ? extractCount
              ? `1 file with ${extractCount} page${extractCount === 1 ? '' : 's'}`
              : 'Result'
            : n
              ? `${n} file${n === 1 ? '' : 's'} will be created`
              : 'Result'}
        </div>
        {result.error ? (
          <p className="px-3 py-3 text-[13px] text-red-600 dark:text-red-400">{result.error}</p>
        ) : n === 0 || (extract && extractCount === 0) ? (
          <p className="px-3 py-3 text-[13px] text-ink-faint">Enter pages to see what will be created.</p>
        ) : (
          <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto">
            {result.groups.map((g, i) => (
              <li key={i} className="group flex h-9 items-center gap-2 px-3 text-[13px]">
                {editing === i ? (
                  <input
                    autoFocus
                    defaultValue={names[i]!.replace(/\.pdf$/i, '')}
                    aria-label="File name"
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => commitRename(i, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault(); // this name, not the whole dialog
                        commitRename(i, (e.target as HTMLInputElement).value);
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditing(null);
                      }
                    }}
                    className={cx(inputClass, 'h-7 flex-1')}
                  />
                ) : (
                  <>
                    <span className="min-w-0 truncate text-ink" onDoubleClick={() => setEditing(i)}>
                      {names[i]}
                    </span>
                    <IconButton
                      label="Rename"
                      className="h-6 w-6 shrink-0 text-ink-faint opacity-60 group-hover:opacity-100"
                      onClick={() => setEditing(i)}
                    >
                      <PencilIcon width={13} height={13} />
                    </IconButton>
                    <span className="flex-1" />
                  </>
                )}
                <span className="ml-1 shrink-0 text-xs text-ink-faint tabular-nums">
                  {g.length} page{g.length === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>}
    </Dialog>
  );
}
