import type { ReactNode } from 'react';
import * as Icons from './icons';

/**
 * Dev only (`?icons`): every icon with its name at the three sizes, in a light and a dark theme,
 * to check the set by eye. Pairs that could be mistaken for each other sit together at the end.
 */

type Icon = (p: { className?: string }) => ReactNode;
const ALL = Object.entries(Icons)
  .filter(([name]) => name.endsWith('Icon'))
  .sort(([a], [b]) => a.localeCompare(b)) as [string, Icon][];
const byName = Object.fromEntries(ALL) as Record<string, Icon>;

/** Icons that sit near each other in the app and must not be confused at a glance. */
const PAIRS: [string, string[]][] = [
  ['Marking tools', ['PointerIcon', 'HandIcon', 'HighlighterIcon', 'PenIcon', 'TextBoxIcon', 'ShapesIcon', 'LineIcon', 'EraserIcon']],
  ['Page menu', ['CopyIcon', 'DuplicateIcon', 'ScissorsIcon', 'ClipboardIcon', 'FilesIcon', 'FilePlusIcon']],
  ['New file', ['ExtractIcon', 'MergeIcon', 'CompressIcon', 'ImageIcon', 'ImageDownIcon', 'DownloadIcon']],
  ['Views', ['GridIcon', 'BookIcon', 'ToolsIcon', 'SearchIcon', 'ZoomIcon', 'MoreIcon']],
];

const SIZES = ['size-icon-sm', 'size-icon-md', 'size-icon-lg'];

function Panel({ theme, dark }: { theme: string; dark: boolean }) {
  return (
    <section data-theme={theme} className={(dark ? 'dark ' : '') + 'min-w-0 flex-1 bg-canvas p-4 text-ink'}>
      <h2 className="mb-3 text-sm font-semibold">
        {theme} theme <span className="font-normal text-ink-muted">· 14 / 16 / 20 px</span>
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-1.5">
        {ALL.map(([name, I]) => (
          <div key={name} className="flex items-center gap-2 rounded-md bg-panel px-2 py-1.5">
            {SIZES.map((s) => (
              <I key={s} className={s} />
            ))}
            <span className="min-w-0 truncate text-xs text-ink-muted">{name.replace(/Icon$/, '')}</span>
          </div>
        ))}
      </div>
      <h2 className="mt-5 mb-2 text-sm font-semibold">Side by side at 16 px</h2>
      <div className="grid gap-1.5">
        {PAIRS.map(([title, names]) => (
          <div key={title} className="flex flex-wrap items-center gap-3 rounded-md bg-panel px-3 py-2">
            <span className="w-24 text-xs text-ink-muted">{title}</span>
            {names.map((n) => {
              const I = byName[n];
              return I ? (
                <span key={n} className="grid justify-items-center gap-0.5 text-xs text-ink-faint">
                  <I className="size-icon-md text-ink" />
                  {n.replace(/Icon$/, '')}
                </span>
              ) : null;
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

export function IconSheet() {
  return (
    <div className="flex min-h-screen flex-wrap">
      <Panel theme="light" dark={false} />
      <Panel theme="blue" dark />
    </div>
  );
}
