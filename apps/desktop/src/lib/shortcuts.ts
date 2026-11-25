import { create } from 'zustand';

/**
 * Keyboard shortcuts: every action with its default keys, the user's changes (saved in
 * localStorage) and the helpers the key handlers use. A combo is written as modifiers
 * (Ctrl, Alt, Shift, in that order) plus one key, e.g. "Ctrl+Shift+S", "R", "ArrowRight".
 * Keys come from the physical key (`KeyboardEvent.code`) for letters, digits and symbols,
 * so Shift+/ stays "Shift+/" instead of turning into "?".
 */

/** Where a shortcut works. `global` ones work everywhere, so they clash with any other. */
export type ShortcutScope = 'global' | 'pages' | 'reader';

export interface ShortcutDef {
  id: string;
  label: string;
  group: string;
  scope: ShortcutScope;
  defaults: string[];
}

export const SHORTCUTS = [
  { id: 'open', label: 'Open files', group: 'Files', scope: 'global', defaults: ['Ctrl+O'] },
  { id: 'save', label: 'Save', group: 'Files', scope: 'global', defaults: ['Ctrl+S'] },
  { id: 'saveCopy', label: 'Save a copy', group: 'Files', scope: 'global', defaults: ['Ctrl+Shift+S'] },
  { id: 'exportSelected', label: 'Export selected pages', group: 'Files', scope: 'global', defaults: ['Ctrl+E'] },
  { id: 'print', label: 'Print', group: 'Files', scope: 'global', defaults: ['Ctrl+P'] },
  { id: 'find', label: 'Find in the file', group: 'Files', scope: 'global', defaults: ['Ctrl+F'] },
  { id: 'findNext', label: 'Next match', group: 'Files', scope: 'global', defaults: ['F3', 'Ctrl+G'] },
  { id: 'findPrev', label: 'Previous match', group: 'Files', scope: 'global', defaults: ['Shift+F3', 'Ctrl+Shift+G'] },
  { id: 'undo', label: 'Undo', group: 'Files', scope: 'global', defaults: ['Ctrl+Z'] },
  { id: 'redo', label: 'Redo', group: 'Files', scope: 'global', defaults: ['Ctrl+Y', 'Ctrl+Shift+Z'] },
  { id: 'toggleView', label: 'Open in reader / back to pages', group: 'Files', scope: 'global', defaults: ['Space'] },
  { id: 'fullscreen', label: 'Full screen', group: 'Files', scope: 'global', defaults: ['F11'] },
  { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'Files', scope: 'global', defaults: ['Shift+/'] },

  { id: 'selectAll', label: 'Select all', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+A'] },
  { id: 'clearSelection', label: 'Clear selection', group: 'Pages view', scope: 'pages', defaults: ['Escape'] },
  { id: 'rotateRight', label: 'Rotate right', group: 'Pages view', scope: 'pages', defaults: ['R'] },
  { id: 'rotateLeft', label: 'Rotate left', group: 'Pages view', scope: 'pages', defaults: ['Shift+R'] },
  { id: 'duplicate', label: 'Duplicate', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+D'] },
  { id: 'delete', label: 'Delete', group: 'Pages view', scope: 'pages', defaults: ['Delete', 'Backspace'] },
  { id: 'thumbsBigger', label: 'Larger thumbnails', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+=', 'Ctrl+NumPlus'] },
  { id: 'thumbsSmaller', label: 'Smaller thumbnails', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+-', 'Ctrl+NumMinus'] },

  { id: 'nextPage', label: 'Next page', group: 'Reader', scope: 'reader', defaults: ['ArrowRight'] },
  { id: 'prevPage', label: 'Previous page', group: 'Reader', scope: 'reader', defaults: ['ArrowLeft'] },
  { id: 'scrollDown', label: 'Scroll down', group: 'Reader', scope: 'reader', defaults: ['ArrowDown'] },
  { id: 'scrollUp', label: 'Scroll up', group: 'Reader', scope: 'reader', defaults: ['ArrowUp'] },
  { id: 'screenDown', label: 'Screen down', group: 'Reader', scope: 'reader', defaults: ['PageDown'] },
  { id: 'screenUp', label: 'Screen up', group: 'Reader', scope: 'reader', defaults: ['PageUp'] },
  { id: 'firstPage', label: 'First page', group: 'Reader', scope: 'reader', defaults: ['Home'] },
  { id: 'lastPage', label: 'Last page', group: 'Reader', scope: 'reader', defaults: ['End'] },
  { id: 'zoomIn', label: 'Zoom in', group: 'Reader', scope: 'reader', defaults: ['Ctrl+=', 'Ctrl+NumPlus'] },
  { id: 'zoomOut', label: 'Zoom out', group: 'Reader', scope: 'reader', defaults: ['Ctrl+-', 'Ctrl+NumMinus'] },
  { id: 'fitPage', label: 'Fit page', group: 'Reader', scope: 'reader', defaults: ['Ctrl+0'] },
  { id: 'actualSize', label: 'Actual size', group: 'Reader', scope: 'reader', defaults: ['Ctrl+1'] },
  { id: 'fitWidth', label: 'Fit width', group: 'Reader', scope: 'reader', defaults: ['Ctrl+2'] },

  { id: 'toolHand', label: 'Hand', group: 'Reader tools', scope: 'reader', defaults: ['H'] },
  { id: 'toolPointer', label: 'Pointer', group: 'Reader tools', scope: 'reader', defaults: ['V'] },
  { id: 'toolPen', label: 'Pen', group: 'Reader tools', scope: 'reader', defaults: ['P'] },
  { id: 'toolHighlighter', label: 'Highlighter', group: 'Reader tools', scope: 'reader', defaults: ['M'] },
  { id: 'toolLine', label: 'Line', group: 'Reader tools', scope: 'reader', defaults: ['L'] },
  { id: 'toolEraser', label: 'Eraser', group: 'Reader tools', scope: 'reader', defaults: ['E'] },
  { id: 'toolText', label: 'Text box', group: 'Reader tools', scope: 'reader', defaults: ['T'] },
  { id: 'toolShape', label: 'Shapes', group: 'Reader tools', scope: 'reader', defaults: ['U'] },
  { id: 'highlightText', label: 'Highlight selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+H'] },
  { id: 'underlineText', label: 'Underline selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+U'] },
  { id: 'strikeText', label: 'Strike out selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+Shift+X'] },
  { id: 'toolBack', label: 'Back to pointer', group: 'Reader tools', scope: 'reader', defaults: ['Escape'] },
  { id: 'toggleRulers', label: 'Rulers and guides', group: 'Reader tools', scope: 'reader', defaults: ['Shift+R'] },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

const DEFS = new Map<string, ShortcutDef>(SHORTCUTS.map((d) => [d.id, d]));
const KEY = 'dreampdf.shortcuts';

function loadOverrides(): Record<string, string[]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).filter(([id, keys]) => DEFS.has(id) && Array.isArray(keys) && keys.every((k) => typeof k === 'string')),
      ) as Record<string, string[]>;
    }
  } catch {
    /* storage unavailable or unreadable */
  }
  return {};
}

/** Only the shortcuts the user changed (an empty list = no shortcut). */
export const useKeymap = create<{ overrides: Record<string, string[]> }>(() => ({ overrides: loadOverrides() }));

function save(overrides: Record<string, string[]>) {
  useKeymap.setState({ overrides });
  try {
    localStorage.setItem(KEY, JSON.stringify(overrides));
  } catch {
    /* storage unavailable */
  }
}

export const bindingsFor = (id: ShortcutId | string, overrides = useKeymap.getState().overrides): string[] =>
  overrides[id] ?? DEFS.get(id)?.defaults.slice() ?? [];

export const isCustomized = (id: string, overrides = useKeymap.getState().overrides) => id in overrides;

/** Set an action's keys. Keys equal to the defaults drop the override. */
export function setBindings(id: string, keys: string[]) {
  const next = { ...useKeymap.getState().overrides };
  const defaults = DEFS.get(id)?.defaults ?? [];
  if (keys.length === defaults.length && keys.every((k, i) => k === defaults[i])) delete next[id];
  else next[id] = keys;
  save(next);
}

export const resetBindings = (id: string) => {
  const next = { ...useKeymap.getState().overrides };
  delete next[id];
  save(next);
};

export const resetAllBindings = () => save({});

const clash = (a: ShortcutScope, b: ShortcutScope) => a === b || a === 'global' || b === 'global';

/** Other actions that already use `combo` where `id` would also react to it. */
export function conflictsFor(id: string, combo: string): ShortcutDef[] {
  const me = DEFS.get(id);
  if (!me) return [];
  return SHORTCUTS.filter((d) => d.id !== id && clash(me.scope, d.scope) && bindingsFor(d.id).includes(combo));
}

const CODE_KEYS: Record<string, string> = {
  Equal: '=',
  Minus: '-',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Backquote: '`',
  Space: 'Space',
  NumpadAdd: 'NumPlus',
  NumpadSubtract: 'NumMinus',
  NumpadMultiply: 'NumStar',
  NumpadDivide: 'NumSlash',
  NumpadDecimal: 'NumDot',
  NumpadEnter: 'Enter',
};
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS']);

/** The combo a key press stands for, or null for a lone modifier. */
/**
 * Space or Enter on a button the keyboard is on: they press it, whatever shortcut they also are.
 * (A button just clicked with the mouse keeps the focus too, but not visibly: shortcuts go on.)
 */
export const pressesControl = (e: KeyboardEvent): boolean =>
  (e.key === ' ' || e.key === 'Enter') &&
  e.target instanceof Element &&
  e.target.matches(':focus-visible') &&
  e.target.matches('button, a[href], summary, select, [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="menuitem"]');

export function comboOf(e: KeyboardEvent | React.KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) key = `Num${e.code.slice(6)}`;
  else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code]!;
  else if (e.key === ' ') key = 'Space';
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else key = e.key;
  const mods = [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : ''].filter(Boolean);
  return [...mods, key].join('+');
}

/** Does this key press trigger the action? */
export const matches = (combo: string | null, id: ShortcutId) => !!combo && bindingsFor(id).includes(combo);

const KEY_NAMES: Record<string, string> = {
  ArrowRight: '→',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Delete: 'Del',
  Escape: 'Esc',
  PageDown: 'PgDn',
  PageUp: 'PgUp',
  NumPlus: 'Num +',
  NumMinus: 'Num −',
  NumStar: 'Num *',
  NumSlash: 'Num /',
  NumDot: 'Num .',
  Insert: 'Ins',
};

/** The keys of a combo, for showing as key caps: "Ctrl+Shift+S" → ["Ctrl", "Shift", "S"]. */
export function comboKeys(combo: string): string[] {
  // The key itself may be "+"-free names only (see CODE_KEYS), so splitting is safe.
  return combo.split('+').map((k) => KEY_NAMES[k] ?? (/^Num\d$/.test(k) ? `Num ${k.slice(3)}` : k));
}

export const comboText = (combo: string) => comboKeys(combo).join('+');

/** The first shortcut of an action as text, for tooltips and menus ("Ctrl+S"), or "no shortcut". */
export function keyLabel(id: ShortcutId): string {
  const first = bindingsFor(id)[0];
  return first ? comboText(first) : 'no shortcut';
}

/** Like keyLabel, but undefined when there's no shortcut (for menu hints). */
export function keyHint(id: ShortcutId): string | undefined {
  const first = bindingsFor(id)[0];
  return first ? comboText(first) : undefined;
}
