import { IS_PHONE } from '../../lib/phone';
import { SHORTCUTS, keyHint, type ShortcutId } from '../../lib/shortcuts';
import type { Side } from './place';

/** A shortcut's name in lib/shortcuts (its current keys are shown), or keys that can't be changed ("Esc"). */
export type TipKey = ShortcutId | (string & {});

export interface TipOptions {
  shortcut?: TipKey;
  /** A second line, only when it truly helps. */
  more?: string;
  /** Why it can't be used now; shown while it's disabled. */
  why?: string;
  side?: Side;
}

const KEY =
  /^(?:(?:Ctrl|Alt|Shift|Win)\+)*(?:Num )?(?:[^\s(),]|F\d{1,2}|Esc|Enter|Space|Tab|Del|Delete|Backspace|Ins|Home|End|PgUp|PgDn)$/;

/** "Undo (Ctrl+Z)" as its name and its keys. Other brackets stay part of the name. */
export function splitKeys(label: string): { name: string; keys?: string } {
  const m = /^(.*\S)\s*\(([^()]*)\)$/.exec(label);
  if (!m) return { name: label };
  const all = m[2]!.split(', ');
  const keys = all.filter((k) => k !== 'no shortcut');
  if (!keys.every((k) => KEY.test(k))) return { name: label };
  return keys.length ? { name: m[1]!, keys: keys.join(', ') } : { name: m[1]! };
}

/** The keys to show for a `shortcut` option. */
export const keysOf = (shortcut: string): string | undefined =>
  SHORTCUTS.some((d) => d.id === shortcut) ? keyHint(shortcut as ShortcutId) : shortcut;

/**
 * Hover text for anything: `<button {...tip('Undo', { shortcut: 'undo' })}>`. Only attributes: the
 * one TooltipLayer does the work, so a button costs nothing. A phone gets none.
 */
export function tip(label: string | undefined, { shortcut, more, why, side }: TipOptions = {}): Record<`data-tip${string}`, string | undefined> {
  if (IS_PHONE || !label) return {};
  return { 'data-tip': label, 'data-tip-keys': shortcut, 'data-tip-more': more, 'data-tip-why': why, 'data-tip-side': side };
}
