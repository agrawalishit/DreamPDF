import { Fragment, useEffect } from 'react';
import { create } from 'zustand';
import { confirmAction } from '../../lib/confirm';
import { MOUSE } from '../../lib/settingsSearch';
import {
  FIXED_KEYS,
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
  type ShortcutDef,
} from '../../lib/shortcuts';
import { PlusIcon, XIcon } from '../icons';
import { tip } from '../parts/tip';
import { Button, IconButton, Kbd, cx } from '../ui';
import { Card, Hl, ResetButton } from './Rows';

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

interface Clash extends Capture {
  combo: string;
  others: ShortcutDef[];
}

/** Which shortcut is listening for keys, and a clash waiting for an answer. The window's Esc asks it first. */
export const useCapture = create<{
  capture: Capture | null;
  clash: Clash | null;
}>(() => ({ capture: null, clash: null }));

/** Stops listening for keys; true if it was. */
export function cancelCapture(): boolean {
  const { capture, clash } = useCapture.getState();
  useCapture.setState({ capture: null, clash: null });
  return !!(capture || clash);
}

function apply(id: string, combo: string, mode: Capture['mode']) {
  const cur = bindingsFor(id);
  setBindings(id, mode === 'add' ? (cur.includes(combo) ? cur : [...cur, combo]) : [combo]);
}

/** Records the next key press (before anything else in the app sees it). */
export function useKeyRecorder() {
  const capture = useCapture((s) => s.capture);
  useEffect(() => {
    if (!capture) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        useCapture.setState({ capture: null });
        return;
      }
      const combo = comboOf(e);
      if (!combo) return; // only a modifier so far: keep waiting
      const others = conflictsFor(capture.id, combo);
      useCapture.setState({
        capture: null,
        clash: others.length ? { ...capture, combo, others } : null,
      });
      if (!others.length) apply(capture.id, combo, capture.mode);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capture]);
}

const start = (id: string, mode: Capture['mode']) => useCapture.setState({ capture: { id, mode }, clash: null });

/** One action: its name, whether it's a standard key, the keys (click to change), add another, reset. */
export function ShortcutRow({ id, rowId }: { id: string; rowId: string }) {
  const d = SHORTCUTS.find((s) => s.id === id) as ShortcutDef;
  const overrides = useKeymap((s) => s.overrides);
  const capture = useCapture((s) => (s.capture?.id === id ? s.capture : null));
  const clash = useCapture((s) => (s.clash?.id === id ? s.clash : null));
  const keys = bindingsFor(id, overrides);
  const changed = isCustomized(id, overrides);
  const usual = usualKey(id, overrides);
  const defaults = d.defaults.length ? d.defaults.map(comboText).join(' or ') : 'none';

  const takeOver = (c: Clash) => {
    for (const o of c.others)
      setBindings(
        o.id,
        bindingsFor(o.id).filter((k) => k !== c.combo),
      );
    apply(c.id, c.combo, c.mode);
    useCapture.setState({ clash: null });
  };

  return (
    <div data-row={rowId} className="scroll-my-6 px-4 first:rounded-t-xl last:rounded-b-xl py-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-44">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-medium text-ink">
              <Hl text={d.label} />
            </span>
            {d.standard && (
              <span className="rounded-sm bg-tile px-1 text-xs text-ink-muted" {...tip('Most apps use these keys')}>
                Standard
              </span>
            )}
            {changed && <ResetButton to={defaults} onReset={() => resetBindings(id)} />}
          </div>
          {usual && <p className="text-xs text-ink-muted">Most apps use {usual} for this.</p>}
        </div>
        <div className="flex max-w-full min-w-0 items-center gap-1">
          {capture ? (
            <>
              <span
                className="rounded-md bg-accent-500/15 px-2 py-1 text-xs font-medium text-accent-700 ring-1 ring-accent-500 dark:text-accent-300"
                aria-live="polite"
              >
                {capture.mode === 'add' ? 'Press another shortcut…' : 'Press new keys…'}
              </span>
              <IconButton label="Cancel" shortcut="Esc" className="h-7 w-7 text-ink-muted" onClick={() => useCapture.setState({ capture: null })}>
                <XIcon className="size-icon-sm" />
              </IconButton>
            </>
          ) : (
            <>
              <button
                type="button"
                {...tip(`Change the keys for ${d.label}`)}
                onClick={() => start(id, 'replace')}
                className="flex min-h-7 min-w-0 flex-wrap items-center gap-1 rounded-md px-1.5 py-0.5 ring-1 ring-transparent transition-colors duration-fast hover:bg-hover hover:ring-line focus-visible:outline-2 focus-visible:outline-accent-500"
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
              <IconButton label={`Add another shortcut for ${d.label}`} className="h-7 w-7 text-ink-muted" onClick={() => start(id, 'add')}>
                <PlusIcon className="size-icon-sm" />
              </IconButton>
            </>
          )}
        </div>
      </div>
      {clash && (
        <div className="anim-fade mt-1 mb-1 rounded-md border border-status/50 bg-status/10 px-2.5 py-2 text-xs text-ink" role="alert">
          <span className="font-medium">{comboText(clash.combo)}</span> is already used for{' '}
          {clash.others.map((o, i) => (
            <Fragment key={o.id}>
              {i > 0 && ', '}
              <span className="font-medium">“{o.label}”</span>
            </Fragment>
          ))}
          . Use it here instead? {clash.others.length === 1 ? 'That action' : 'Those actions'} will lose it.
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <Button variant="primary" className="h-7 px-2 text-xs" onClick={() => takeOver(clash)}>
              Use for {d.label}
            </Button>
            <Button variant="outline" className="h-7 px-2 text-xs" onClick={() => useCapture.setState({ clash: null })}>
              Keep as it was
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

/** A key or gesture that can't be changed: listed so people know it. */
export function FixedRow({ rowId, label, keys, standard }: { rowId: string; label: string; keys: string[]; standard?: boolean }) {
  return (
    <div data-row={rowId} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 first:rounded-t-xl last:rounded-b-xl">
      <span className="flex items-center gap-1.5 text-[13px] text-ink">
        <Hl text={label} />
        {standard && <span className="rounded-sm bg-tile px-1 text-xs text-ink-muted">Standard</span>}
      </span>
      <Keys keys={keys} />
    </div>
  );
}

export const fixedRow = (i: number) => <FixedRow key={`fixed:${i}`} rowId={`fixed:${i}`} {...FIXED_KEYS[i]!} />;
export const mouseRow = (i: number) => <FixedRow key={`mouse:${i}`} rowId={`mouse:${i}`} {...MOUSE[i]!} />;

/** The whole Keyboard topic: every action by group, then the fixed keys and the mouse. */
export function KeyboardTopic() {
  const anyCustom = useKeymap((s) => Object.keys(s.overrides).length > 0);
  const groups = [...new Set(SHORTCUTS.map((d) => d.group))];
  const Heading = ({ children }: { children: string }) => <h3 className="mt-5 mb-1.5 px-1 text-xs font-semibold text-ink-muted first:mt-0">{children}</h3>;
  return (
    <div>
      {groups.map((group) => (
        <section key={group}>
          <Heading>{group}</Heading>
          <Card>
            {SHORTCUTS.filter((d) => d.group === group).map((d) => (
              <ShortcutRow key={d.id} id={d.id} rowId={`key:${d.id}`} />
            ))}
          </Card>
        </section>
      ))}
      <Heading>Fixed keys</Heading>
      <Card>{FIXED_KEYS.map((_, i) => fixedRow(i))}</Card>
      <Heading>Mouse</Heading>
      <Card>{MOUSE.map((_, i) => mouseRow(i))}</Card>
      <p className="mt-3 px-1 text-xs text-ink-muted">Drag pages to reorder them. Drop files onto a page to insert them next to it.</p>
      <TopicReset
        label="Reset all shortcuts"
        any={anyCustom}
        why="Every shortcut is already at its default"
        question="Put every keyboard shortcut back to its default?"
        onReset={resetAllBindings}
      />
    </div>
  );
}

/** "Reset all" at the end of a topic: asks first, greyed when there's nothing to reset. */
export function TopicReset({ label, any, why, question, onReset }: { label: string; any: boolean; why: string; question: string; onReset(): void }) {
  return (
    <div className="mt-4 flex justify-end">
      <Button
        variant="outline"
        disabled={!any}
        why={why}
        className={cx(!any && 'text-ink-faint')}
        onClick={async () => {
          if (await confirmAction(question, 'Reset all', { danger: true })) onReset();
        }}
      >
        {label}
      </Button>
    </div>
  );
}
