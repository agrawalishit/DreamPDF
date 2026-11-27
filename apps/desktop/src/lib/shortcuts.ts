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
  /** People know these keys from other apps: changing them is worth a second thought. */
  standard: boolean;
}

export const SHORTCUTS = [
  { id: 'open', label: 'Open files', group: 'Files', scope: 'global', defaults: ['Ctrl+O'], standard: true },
  { id: 'save', label: 'Save', group: 'Files', scope: 'global', defaults: ['Ctrl+S'], standard: true },
  { id: 'saveCopy', label: 'Save a copy', group: 'Files', scope: 'global', defaults: ['Ctrl+Shift+S'], standard: true },
  { id: 'print', label: 'Print', group: 'Files', scope: 'global', defaults: ['Ctrl+P'], standard: true },
  { id: 'closeFile', label: 'Close the file', group: 'Files', scope: 'global', defaults: ['Ctrl+W', 'Ctrl+F4'], standard: true },
  { id: 'reopenFile', label: 'Open the file closed last again', group: 'Files', scope: 'global', defaults: ['Ctrl+Shift+T'], standard: true },
  { id: 'nextFile', label: 'Next file', group: 'Files', scope: 'global', defaults: ['Ctrl+Tab'], standard: true },
  { id: 'prevFile', label: 'Previous file', group: 'Files', scope: 'global', defaults: ['Ctrl+Shift+Tab'], standard: true },
  { id: 'home', label: 'Home', group: 'Files', scope: 'global', defaults: ['Alt+Home'], standard: false },

  { id: 'undo', label: 'Undo', group: 'Everywhere', scope: 'global', defaults: ['Ctrl+Z'], standard: true },
  { id: 'redo', label: 'Redo', group: 'Everywhere', scope: 'global', defaults: ['Ctrl+Y', 'Ctrl+Shift+Z'], standard: true },
  { id: 'find', label: 'Find in the file', group: 'Everywhere', scope: 'global', defaults: ['Ctrl+F'], standard: true },
  { id: 'findNext', label: 'Next match', group: 'Everywhere', scope: 'global', defaults: ['F3', 'Ctrl+G'], standard: true },
  { id: 'findPrev', label: 'Previous match', group: 'Everywhere', scope: 'global', defaults: ['Shift+F3', 'Ctrl+Shift+G'], standard: true },
  { id: 'goToPage', label: 'Go to a page', group: 'Everywhere', scope: 'global', defaults: ['Ctrl+Shift+N'], standard: true },
  { id: 'toggleView', label: 'Swap Read and Pages', group: 'Everywhere', scope: 'global', defaults: ['F6'], standard: false },
  { id: 'filesPanel', label: 'Show or hide the files panel', group: 'Everywhere', scope: 'global', defaults: ['F4'], standard: false },
  { id: 'fullscreen', label: 'Full screen', group: 'Everywhere', scope: 'global', defaults: ['F11'], standard: true },
  { id: 'settings', label: 'Settings', group: 'Everywhere', scope: 'global', defaults: ['Ctrl+,'], standard: false },
  { id: 'shortcuts', label: 'Help: keyboard shortcuts', group: 'Everywhere', scope: 'global', defaults: ['F1', 'Shift+/'], standard: true },

  { id: 'rotateRight', label: 'Rotate right', group: 'Page actions', scope: 'global', defaults: ['R', 'Ctrl+Shift+=', 'Ctrl+Shift+NumPlus'], standard: false },
  { id: 'rotateLeft', label: 'Rotate left', group: 'Page actions', scope: 'global', defaults: ['Shift+R', 'Ctrl+Shift+-', 'Ctrl+Shift+NumMinus'], standard: false },
  { id: 'insertPages', label: 'Insert pages', group: 'Page actions', scope: 'global', defaults: ['Ctrl+Shift+I'], standard: true },
  { id: 'deletePages', label: 'Delete pages', group: 'Page actions', scope: 'global', defaults: ['Ctrl+Shift+D'], standard: true },
  { id: 'exportSelected', label: 'Extract pages', group: 'Page actions', scope: 'global', defaults: ['Ctrl+Shift+E', 'Ctrl+E'], standard: true },

  { id: 'selectAll', label: 'Select all', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+A'], standard: true },
  { id: 'clearSelection', label: 'Clear selection', group: 'Pages view', scope: 'pages', defaults: ['Escape'], standard: true },
  { id: 'duplicate', label: 'Duplicate', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+D'], standard: false },
  { id: 'delete', label: 'Delete', group: 'Pages view', scope: 'pages', defaults: ['Delete'], standard: true },
  { id: 'thumbsBigger', label: 'Larger thumbnails', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+=', 'Ctrl+NumPlus'], standard: true },
  { id: 'thumbsSmaller', label: 'Smaller thumbnails', group: 'Pages view', scope: 'pages', defaults: ['Ctrl+-', 'Ctrl+NumMinus'], standard: true },

  { id: 'nextPage', label: 'Next page', group: 'Reader', scope: 'reader', defaults: ['ArrowRight'], standard: true },
  { id: 'prevPage', label: 'Previous page', group: 'Reader', scope: 'reader', defaults: ['ArrowLeft'], standard: true },
  { id: 'scrollDown', label: 'Scroll down', group: 'Reader', scope: 'reader', defaults: ['ArrowDown'], standard: false },
  { id: 'scrollUp', label: 'Scroll up', group: 'Reader', scope: 'reader', defaults: ['ArrowUp'], standard: false },
  { id: 'screenDown', label: 'Screen down', group: 'Reader', scope: 'reader', defaults: ['PageDown', 'Space'], standard: false },
  { id: 'screenUp', label: 'Screen up', group: 'Reader', scope: 'reader', defaults: ['PageUp', 'Shift+Space'], standard: false },
  { id: 'firstPage', label: 'First page', group: 'Reader', scope: 'reader', defaults: ['Home'], standard: true },
  { id: 'lastPage', label: 'Last page', group: 'Reader', scope: 'reader', defaults: ['End'], standard: true },
  { id: 'back', label: 'Back to where you were', group: 'Reader', scope: 'reader', defaults: ['Alt+ArrowLeft'], standard: true },
  { id: 'forward', label: 'Forward again', group: 'Reader', scope: 'reader', defaults: ['Alt+ArrowRight'], standard: true },
  { id: 'zoomIn', label: 'Zoom in', group: 'Reader', scope: 'reader', defaults: ['Ctrl+=', 'Ctrl+NumPlus'], standard: true },
  { id: 'zoomOut', label: 'Zoom out', group: 'Reader', scope: 'reader', defaults: ['Ctrl+-', 'Ctrl+NumMinus'], standard: true },
  { id: 'fitPage', label: 'Fit page', group: 'Reader', scope: 'reader', defaults: ['Ctrl+0'], standard: true },
  { id: 'actualSize', label: 'Actual size', group: 'Reader', scope: 'reader', defaults: ['Ctrl+1'], standard: true },
  { id: 'fitWidth', label: 'Fit width', group: 'Reader', scope: 'reader', defaults: ['Ctrl+2'], standard: true },
  { id: 'toggleRulers', label: 'Rulers and guides', group: 'Reader', scope: 'reader', defaults: ['Ctrl+R'], standard: false },

  { id: 'toolHand', label: 'Hand', group: 'Reader tools', scope: 'reader', defaults: ['H'], standard: true },
  { id: 'toolPointer', label: 'Pointer', group: 'Reader tools', scope: 'reader', defaults: ['V'], standard: true },
  { id: 'toolPen', label: 'Pen', group: 'Reader tools', scope: 'reader', defaults: ['P'], standard: false },
  { id: 'toolHighlighter', label: 'Highlighter', group: 'Reader tools', scope: 'reader', defaults: ['M'], standard: false },
  { id: 'toolLine', label: 'Line', group: 'Reader tools', scope: 'reader', defaults: ['L'], standard: false },
  { id: 'toolEraser', label: 'Eraser', group: 'Reader tools', scope: 'reader', defaults: ['E'], standard: false },
  { id: 'toolText', label: 'Text box', group: 'Reader tools', scope: 'reader', defaults: ['T'], standard: false },
  { id: 'toolShape', label: 'Shapes', group: 'Reader tools', scope: 'reader', defaults: ['U'], standard: false },
  { id: 'highlightText', label: 'Highlight selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+H', 'A'], standard: false },
  { id: 'underlineText', label: 'Underline selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+U'], standard: false },
  { id: 'strikeText', label: 'Strike out selected text', group: 'Reader tools', scope: 'reader', defaults: ['Ctrl+Shift+X'], standard: false },
  { id: 'toolBack', label: 'Back to pointer', group: 'Reader tools', scope: 'reader', defaults: ['Escape'], standard: true },
] as const satisfies readonly ShortcutDef[];

/** Keys that can't be changed, for the list. A key someone gave to an action wins over these. */
export const FIXED_KEYS: { label: string; keys: string[]; standard?: boolean }[] = [
  { label: 'Go to file 1 to 8', keys: ['Alt', '1 … 8'] },
  { label: 'Go to the last file', keys: ['Alt', '9'] },
  { label: 'Copy text or pages', keys: ['Ctrl', 'C'], standard: true },
  { label: 'Cut pages', keys: ['Ctrl', 'X'], standard: true },
  { label: 'Paste pages, text or a picture', keys: ['Ctrl', 'V'], standard: true },
  { label: 'Move between pages (Pages)', keys: ['Arrow keys'] },
  { label: '… and select them', keys: ['Shift', 'Arrow keys'] },
  { label: '… without selecting', keys: ['Ctrl', 'Arrow keys'] },
  { label: 'Add or remove the page (Pages)', keys: ['Space'] },
  { label: 'Read from the page (Pages)', keys: ['Enter'] },
];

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

const clash = (a: ShortcutScope, b: ShortcutScope) => a === b || a === 'global' || b === 'global';

/**
 * Every action's keys. The user's own come first; a default only counts while nobody has given
 * its key to something else. So defaults can change in an update without touching anyone's own
 * keys, and two actions never answer to one key.
 */
export function resolveBindings(overrides: Record<string, string[]>): Map<string, string[]> {
  const taken: { combo: string; scope: ShortcutScope }[] = [];
  const out = new Map<string, string[]>();
  const give = (d: ShortcutDef, keys: string[]) => {
    const free = keys.filter((combo) => !taken.some((t) => t.combo === combo && clash(t.scope, d.scope)));
    free.forEach((combo) => taken.push({ combo, scope: d.scope }));
    out.set(d.id, free);
  };
  for (const d of SHORTCUTS) if (overrides[d.id]) give(d, overrides[d.id]!);
  for (const d of SHORTCUTS) if (!overrides[d.id]) give(d, d.defaults.slice());
  return out;
}

let resolved: { from: Record<string, string[]>; map: Map<string, string[]> } | null = null;
const bindings = (overrides: Record<string, string[]>) => {
  if (resolved?.from !== overrides) resolved = { from: overrides, map: resolveBindings(overrides) };
  return resolved.map;
};

export const bindingsFor = (id: ShortcutId | string, overrides = useKeymap.getState().overrides): string[] => bindings(overrides).get(id) ?? [];

/** A standard shortcut that no longer answers to any of its usual keys: the key most apps use. */
export function usualKey(id: string, overrides = useKeymap.getState().overrides): string | null {
  const d = DEFS.get(id);
  if (!d?.standard || !overrides[id]) return null;
  const now = bindingsFor(id, overrides);
  return d.defaults.some((k) => now.includes(k)) ? null : comboText(d.defaults[0]!);
}

/** Is a fixed key free here, or did someone give it to an action? */
export const isFree = (combo: string, scope: ShortcutScope, overrides = useKeymap.getState().overrides) =>
  !SHORTCUTS.some((d) => clash(d.scope, scope) && bindingsFor(d.id, overrides).includes(combo));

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

/** Is this a field text is typed into? (A slider or a tick box isn't.) */
export const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.isContentEditable || t.tagName === 'TEXTAREA' || (t instanceof HTMLInputElement && !/^(checkbox|radio|range|button|color|file)$/.test(t.type)));

/**
 * Space or Enter on a button the keyboard is on: they press it, whatever shortcut they also are.
 * (A button just clicked with the mouse keeps the focus too, but not visibly: shortcuts go on.)
 */
export const pressesControl = (e: KeyboardEvent): boolean =>
  (e.key === ' ' || e.key === 'Enter') &&
  e.target instanceof Element &&
  e.target.matches(':focus-visible') &&
  e.target.matches('button, a[href], summary, select, [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="menuitem"]');

/** The combo a key press stands for, or null for a lone modifier. */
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
