import { Fragment, useEffect, useState } from 'react';
import { confirmAction } from '../lib/confirm';
import {
  SHORTCUTS,
  bindingsFor,
  comboKeys,
  comboOf,
  comboText,
  conflictsFor,
  isCustomized,
  resetAllBindings,
  resetBindings,
  setBindings,
  useKeymap,
  usualKey,
  FIXED_KEYS,
  type ShortcutDef,
} from '../lib/shortcuts';
import { useStore } from '../store';
import { PlusIcon, RotateLeftIcon, XIcon } from './icons';
import { DialogButtons } from './parts/DialogButtons';
import { Button, Dialog, IconButton, Kbd, cx } from './ui';
import { tip } from './parts/tip';

/** Mouse gestures: shown for reference, not changeable. */
const MOUSE: [string, string[]][] = [
  ['Add / remove a page from the selection', ['Ctrl', 'Click']],
  ['Select a range of pages', ['Shift', 'Click']],
  ['Zoom (reader) / thumbnail size (pages)', ['Ctrl', 'Wheel']],
  ['Straight 45° line', ['Shift', 'Drag']],
  ['Drag the page, whatever the tool', ['Space', 'Drag']],
];

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-ink-faint">+</span>}
          <Kbd>{k}</Kbd>
        </Fragment>
      ))}
    </span>
  );
}

interface Capture {
  id: string;
  /** Replace all of this action's keys, or add another one. */
  mode: 'replace' | 'add';
}

interface Clash {
  id: string;
  mode: Capture['mode'];
  combo: string;
  others: ShortcutDef[];
}

function apply(id: string, combo: string, mode: Capture['mode']) {
  const cur = bindingsFor(id);
  setBindings(id, mode === 'add' ? (cur.includes(combo) ? cur : [...cur, combo]) : [combo]);
}

/**
 * Every keyboard shortcut, grouped. Click one to record new keys; a clash with another action
 * that works in the same place is shown first, and can be moved over (the other action loses it).
 */
export function ShortcutsDialog() {
  const setDialog = useStore((s) => s.setDialog);
  const overrides = useKeymap((s) => s.overrides);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [clash, setClash] = useState<Clash | null>(null);
  const anyCustom = Object.keys(overrides).length > 0;

  // Record the next key press (before anything else in the app sees it).
  useEffect(() => {
    if (!capture) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setCapture(null);
        return;
      }
      const combo = comboOf(e);
      if (!combo) return; // only a modifier so far: keep waiting
      setCapture(null);
      const others = conflictsFor(capture.id, combo);
      if (others.length) setClash({ id: capture.id, mode: capture.mode, combo, others });
      else apply(capture.id, combo, capture.mode);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capture]);

  const start = (id: string, mode: Capture['mode']) => {
    setClash(null);
    setCapture({ id, mode });
  };

  const takeOver = (c: Clash) => {
    for (const o of c.others) setBindings(o.id, bindingsFor(o.id).filter((k) => k !== c.combo));
    apply(c.id, c.combo, c.mode);
    setClash(null);
  };

  const groups = [...new Set(SHORTCUTS.map((d) => d.group))];

  return (
    <Dialog
      title="Keyboard shortcuts"
      width="max-w-6xl"
      onClose={() => (capture ? setCapture(null) : setDialog(null))}
      footer={
        <DialogButtons
          start={{
            label: 'Reset all to defaults',
            icon: <RotateLeftIcon className="size-icon-md" />,
            disabled: !anyCustom,
            why: 'Every shortcut is already at its default',
            onClick: async () => {
              if (await confirmAction('Put every keyboard shortcut back to its default?', 'Reset all', { danger: true })) resetAllBindings();
            },
          }}
          main={{ label: 'Done', onClick: () => setDialog(null) }}
        />
      }
    >
      <p className="mb-4 text-[13px] text-ink-muted">
        Click a shortcut and press the new keys (Esc cancels). <span className="text-ink-faint">+</span> adds a second shortcut for the
        same action; changed ones can be reset with ↺.
      </p>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {groups.map((group) => (
          <section key={group}>
            <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">{group}</h3>
            <ul>
              {SHORTCUTS.filter((d) => d.group === group).map((d) => {
                const keys = bindingsFor(d.id, overrides);
                const recording = capture?.id === d.id;
                const changed = isCustomized(d.id, overrides);
                const myClash = clash?.id === d.id ? clash : null;
                return (
                  <li key={d.id} className="border-b border-line py-1 last:border-0">
                    <div className="group flex min-h-8 items-center justify-between gap-2 text-[13px] text-ink">
                      <span className={cx('min-w-0', changed && 'font-medium')}>
                        {d.label}
                        {(d.standard || changed) && (
                          <span className="block text-xs font-normal">
                            {d.standard && (
                              <span className="text-ink-faint" {...tip('Most apps use these keys')}>
                                Standard
                              </span>
                            )}
                            {d.standard && changed && <span className="text-ink-faint"> · </span>}
                            {changed && <span className="text-accent-600 dark:text-accent-300">changed</span>}
                          </span>
                        )}
                        {usualKey(d.id, overrides) && (
                          <span className="block text-xs font-normal text-ink-faint">Most apps use {usualKey(d.id, overrides)} for this.</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {recording ? (
                          <span className="animate-pulse rounded-md bg-accent-500/15 px-2 py-1 text-xs font-medium text-accent-700 ring-1 ring-accent-500 dark:text-accent-300">
                            {capture.mode === 'add' ? 'Press another shortcut…' : 'Press new keys…'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            {...tip('Click to change')}
                            onClick={() => start(d.id, 'replace')}
                            className="flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-hover"
                          >
                            {keys.length === 0 ? (
                              <span className="px-1 text-xs text-ink-faint italic">none</span>
                            ) : (
                              keys.map((k, a) => (
                                <span key={k} className="flex items-center gap-1">
                                  {a > 0 && <span className="px-0.5 text-xs text-ink-faint">or</span>}
                                  <Keys keys={comboKeys(k)} />
                                </span>
                              ))
                            )}
                          </button>
                        )}
                        <span className="flex w-[52px] justify-end opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          {!recording && (
                            <IconButton label="Add another shortcut" className="h-6 w-6 text-ink-muted" onClick={() => start(d.id, 'add')}>
                              <PlusIcon width={14} height={14} />
                            </IconButton>
                          )}
                          {changed && !recording && (
                            <IconButton label="Reset to default" className="h-6 w-6 text-ink-muted" onClick={() => resetBindings(d.id)}>
                              <RotateLeftIcon width={14} height={14} />
                            </IconButton>
                          )}
                          {recording && (
                            <IconButton label="Cancel" className="h-6 w-6 text-ink-muted" onClick={() => setCapture(null)}>
                              <XIcon width={14} height={14} />
                            </IconButton>
                          )}
                        </span>
                      </span>
                    </div>
                    {myClash && (
                      <div className="anim-fade mt-1 mb-1 rounded-md border border-status/50 bg-status/10 px-2.5 py-2 text-xs text-ink">
                        <span className="font-medium">{comboText(myClash.combo)}</span> is already used for{' '}
                        {myClash.others.map((o, i) => (
                          <Fragment key={o.id}>
                            {i > 0 && ', '}
                            <span className="font-medium">“{o.label}”</span>
                          </Fragment>
                        ))}
                        . Use it here instead? {myClash.others.length === 1 ? 'That action' : 'Those actions'} will lose it.
                        <span className="mt-1.5 flex gap-1.5">
                          <Button variant="primary" className="h-7 px-2 text-xs" onClick={() => takeOver(myClash)}>
                            Use for {d.label}
                          </Button>
                          <Button variant="outline" className="h-7 px-2 text-xs" onClick={() => setClash(null)}>
                            Keep as it was
                          </Button>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <section>
          <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Fixed keys</h3>
          <ul>
            {FIXED_KEYS.map(({ label, keys, standard }) => (
              <li key={label} className="flex min-h-8 items-center justify-between gap-3 border-b border-line py-1 text-[13px] text-ink last:border-0">
                <span>
                  {label}
                  {standard && <span className="block text-xs text-ink-faint">Standard</span>}
                </span>
                <Keys keys={keys} />
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Mouse</h3>
          <ul>
            {MOUSE.map(([label, keys]) => (
              <li key={label} className="flex min-h-8 items-center justify-between gap-3 border-b border-line py-1 text-[13px] text-ink last:border-0">
                {label}
                <Keys keys={keys} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="mt-4 text-xs text-ink-faint">Drag pages to reorder. Drop files onto a page to insert them next to it.</p>
    </Dialog>
  );
}
