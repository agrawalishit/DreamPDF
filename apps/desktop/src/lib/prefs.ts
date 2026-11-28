import { DEFAULT_IMAGE_MARGIN, type ImageFit } from '@dreampdf/engine';
import { create } from 'zustand';
import type { PageTone } from './reading';
import type { ThemeSetting } from './theme';

/**
 * Every setting in one place: its key in localStorage, its default and how it's written down.
 * Not here: things that belong to a tool (thickness, colours, rulers, zoom), panel sizes, and
 * keyboard shortcuts (lib/shortcuts.ts).
 *
 * A key is only written once the user chooses something, so a default can change later
 * without taking anyone's choice away.
 */

export interface Prefs {
  // General
  /** The view a file opens in (merged files and photos always open in Pages). */
  openIn: 'read' | 'pages';
  startWith: 'home' | 'last';
  fileTabs: 'top' | 'side';
  keepRunning: boolean;
  // Appearance
  theme: ThemeSetting;
  /** Names beside the icons in the bars: when there's room, always, or never. */
  toolNames: 'auto' | 'always' | 'never';
  // Reading
  startZoom: 'page' | 'width' | 'actual';
  resume: boolean;
  selectionBar: boolean;
  pageTone: PageTone;
  // Marking
  afterDrawing: 'keep' | 'select';
  // Saving and images
  askReplace: boolean;
  imageFit: ImageFit;
  imageMargin: number;
  // Privacy and updates
  autoUpdateCheck: boolean;
  // Phone
  trimMargins: boolean;
  keepAwake: boolean;
  haptics: boolean;
}

export type PrefId = keyof Prefs;

interface Def<T> {
  key: string;
  standard: T;
  /** The saved text as a value, or undefined if it makes no sense (then the default counts). */
  read(text: string): T | undefined;
  write(value: T): string;
}

const onOff = (key: string, standard: boolean): Def<boolean> => ({
  key,
  standard,
  read: (t) => (t === '1' ? true : t === '0' ? false : undefined),
  write: (v) => (v ? '1' : '0'),
});

const oneOf = <T extends string>(key: string, values: readonly T[], standard: T): Def<T> => ({
  key,
  standard,
  read: (t) => values.find((v) => v === t),
  write: (v) => v,
});

const number = (key: string, standard: number): Def<number> => ({
  key,
  standard,
  read: (t) => (t.trim() !== '' && Number.isFinite(Number(t)) ? Number(t) : undefined),
  write: String,
});

const THEME_SETTINGS: ThemeSetting[] = ['system', 'blue', 'light', 'dark', 'warm', 'mint', 'lavender', 'rose', 'midnight', 'forest', 'ember', 'ocean', 'plum', 'wine', 'slate', 'olive'];

/** Where settings are kept. Every call can fail (private windows, blocked storage). */
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
const quietly = <T>(fn: () => T, otherwise: T): T => {
  try {
    return fn();
  } catch {
    return otherwise;
  }
};

const INSTALL_KEY = 'dreampdf.newInstall';

/**
 * Whether DreamPDF was first started on this device with this version or a later one. Someone
 * who used it before has settings saved already. Decided once, before anything else is saved.
 */
export function isNewInstall(storage: Storage): boolean {
  return quietly(() => {
    const known = storage.getItem(INSTALL_KEY);
    if (known !== null) return known === '1';
    let used = false;
    for (let i = 0; i < storage.length; i++) used ||= !!storage.key(i)?.startsWith('dreampdf.');
    storage.setItem(INSTALL_KEY, used ? '0' : '1');
    return !used;
  }, false);
}

/** Built from what's known about this device, so tests can build their own. */
export function defsFor(newInstall: boolean): { [K in PrefId]: Def<Prefs[K]> } {
  return {
    openIn: oneOf('dreampdf.openIn', ['read', 'pages'], 'read'),
    startWith: oneOf('dreampdf.startWith', ['home', 'last'], 'home'),
    // People who already use side tabs keep them.
    fileTabs: oneOf('dreampdf.fileTabs', ['top', 'side'], newInstall ? 'top' : 'side'),
    keepRunning: onOff('dreampdf.keepRunning', true),

    theme: oneOf('dreampdf.theme', THEME_SETTINGS, 'system'),
    toolNames: oneOf('dreampdf.toolNames', ['auto', 'always', 'never'], 'auto'),

    startZoom: oneOf('dreampdf.startZoom', ['page', 'width', 'actual'], 'page'),
    resume: onOff('dreampdf.resume', true),
    selectionBar: onOff('dreampdf.selectionBar', true),
    pageTone: oneOf('dreampdf.pageTone', ['normal', 'sepia', 'dark'], 'normal'),

    afterDrawing: oneOf('dreampdf.afterDrawing', ['keep', 'select'], 'keep'),

    askReplace: onOff('dreampdf.askReplace', true),
    imageFit: oneOf<ImageFit>('dreampdf.imageFit', ['a4', 'original'], 'a4'),
    imageMargin: number('dreampdf.imageMargin', DEFAULT_IMAGE_MARGIN),

    autoUpdateCheck: onOff('dreampdf.autoUpdateCheck', true),

    trimMargins: onOff('dreampdf.trimMargins', true),
    keepAwake: onOff('dreampdf.keepAwake', true),
    haptics: onOff('dreampdf.haptics', true),
  };
}

export interface PrefStore {
  get<K extends PrefId>(id: K): Prefs[K];
  set<K extends PrefId>(id: K, value: Prefs[K]): void;
  standard<K extends PrefId>(id: K): Prefs[K];
  /** Differs from the default. */
  isChanged(id: PrefId): boolean;
  reset(id: PrefId): void;
  resetAll(): void;
  /** Called with the new value whenever it changes. Returns how to stop. */
  on<K extends PrefId>(id: K, fn: (value: Prefs[K]) => void): () => void;
  ids: PrefId[];
  values: () => Prefs;
  subscribe(fn: (values: Prefs) => void): () => void;
}

/** A settings store over some storage (the app's one is below; tests make their own). */
export function createPrefs(storage: Storage): PrefStore {
  const defs = defsFor(isNewInstall(storage));
  const ids = Object.keys(defs) as PrefId[];
  const load = <K extends PrefId>(id: K): Prefs[K] => {
    const def: Def<Prefs[K]> = defs[id];
    const text = quietly(() => storage.getItem(def.key), null);
    return (text === null ? undefined : def.read(text)) ?? def.standard;
  };
  let values = Object.fromEntries(ids.map((id) => [id, load(id)])) as unknown as Prefs;
  const listeners = new Set<(values: Prefs, prev: Prefs) => void>();
  const change = (next: Prefs) => {
    const prev = values;
    values = next;
    listeners.forEach((fn) => fn(next, prev));
  };
  const store: PrefStore = {
    ids,
    values: () => values,
    get: (id) => values[id],
    standard: (id) => defs[id].standard as never,
    isChanged: (id) => values[id] !== defs[id].standard,
    set(id, value) {
      const def = defs[id] as Def<typeof value>;
      quietly(() => storage.setItem(def.key, def.write(value)), undefined);
      if (values[id] !== value) change({ ...values, [id]: value });
    },
    reset(id) {
      quietly(() => storage.removeItem(defs[id].key), undefined);
      if (store.isChanged(id)) change({ ...values, [id]: defs[id].standard });
    },
    resetAll() {
      for (const id of ids) quietly(() => storage.removeItem(defs[id].key), undefined);
      change(Object.fromEntries(ids.map((id) => [id, defs[id].standard])) as unknown as Prefs);
    },
    on(id, fn) {
      const l = (next: Prefs, prev: Prefs) => {
        if (next[id] !== prev[id]) fn(next[id]);
      };
      listeners.add(l);
      return () => listeners.delete(l);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return store;
}

/** The app's settings. */
export const prefs: PrefStore = createPrefs(
  quietly(() => globalThis.localStorage, undefined as never) ?? { length: 0, key: () => null, getItem: () => null, setItem() {}, removeItem() {} },
);

const useValues = create<Prefs>()(() => prefs.values());
prefs.subscribe((v) => useValues.setState(v, true));

/** A setting, re-rendering when it changes: `const tabs = usePref('fileTabs')`. */
export const usePref = <K extends PrefId>(id: K): Prefs[K] => useValues((v) => v[id]);

// ---- what the settings window shows ----------------------------------------------

export const TOPICS = ['General', 'Appearance', 'Reading', 'Marking', 'Saving and images', 'Keyboard', 'Privacy and updates', 'About'] as const;
export type Topic = (typeof TOPICS)[number];

/** `switch` on/off, `picker` two or three choices side by side, `list` many, `themes` and `margin` have their own. */
export type Control = 'switch' | 'picker' | 'list' | 'themes' | 'margin';

export interface PrefInfo<K extends PrefId = PrefId> {
  id: K;
  topic: Topic;
  label: string;
  /** One plain sentence, only where the label isn't enough. */
  help?: string;
  control: Control;
  choices?: { value: Prefs[K]; label: string; help?: string }[];
  /** Where it applies: the PC, the phone or both. */
  on: 'pc' | 'phone' | 'both';
  /** Nothing follows this setting yet: don't show it until something does. */
  planned?: true;
  /** More words search should find it by. */
  words?: string;
}

type AnyInfo = { [K in PrefId]: PrefInfo<K> }[PrefId];

/** In the order they're shown. Rows that aren't settings (default app, clear recent files) go beside these. */
export const PREF_INFO: AnyInfo[] = [
  {
    id: 'openIn', topic: 'General', label: 'Open files in', help: 'Merged files and photos always open in Pages.', control: 'picker', on: 'pc',
    choices: [{ value: 'read', label: 'Read' }, { value: 'pages', label: 'Pages' }], words: 'view reader grid',
  },
  {
    id: 'startWith', topic: 'General', label: 'When DreamPDF starts', help: 'Last files opens the files you had open again, each where you left it. Opening DreamPDF with a file opens just that file.', control: 'picker', on: 'pc',
    choices: [{ value: 'home', label: 'Home' }, { value: 'last', label: 'Last files' }], words: 'reopen restore session',
  },
  {
    id: 'fileTabs', topic: 'General', label: 'File tabs', help: 'Also on the tabs’ right-click menu.', control: 'picker', on: 'pc',
    choices: [{ value: 'top', label: 'On top' }, { value: 'side', label: 'On the side' }], words: 'sidebar vertical horizontal tab bar',
  },
  {
    id: 'keepRunning', topic: 'General', label: 'Keep running when the window is closed', help: 'Files stay open and come back instantly.', control: 'switch', on: 'pc',
    words: 'tray quit exit background',
  },

  { id: 'theme', topic: 'Appearance', label: 'Theme', control: 'themes', on: 'both', words: 'dark light colour' },
  {
    id: 'toolNames', topic: 'Appearance', label: 'Names on tools', control: 'picker', on: 'pc', words: 'labels text icons',
    choices: [{ value: 'auto', label: 'When there is room' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }],
  },

  {
    id: 'startZoom', topic: 'Reading', label: 'Starting zoom', help: 'For files you open for the first time. Each file then keeps its own.', control: 'picker', on: 'pc',
    choices: [{ value: 'page', label: 'Whole page' }, { value: 'width', label: 'Page width' }, { value: 'actual', label: '100%' }], words: 'fit size',
  },
  { id: 'resume', topic: 'Reading', label: 'Continue where I stopped', help: 'A file opens at the page and zoom you left it on.', control: 'switch', on: 'pc', words: 'remember place last page' },
  {
    id: 'pageTone', topic: 'Reading', label: 'Page colour', help: 'Only how pages look here; the file stays as it is. Also in the reader’s Page view menu.', control: 'picker', on: 'both', words: 'night sepia dark cream invert',
    choices: [{ value: 'normal', label: 'White' }, { value: 'sepia', label: 'Sepia' }, { value: 'dark', label: 'Dark' }],
  },
  { id: 'trimMargins', topic: 'Reading', label: 'Trim white margins', help: 'Pages fill the screen with their text, so it reads bigger. Turn off to always see the whole page width.', control: 'switch', on: 'phone' },
  { id: 'keepAwake', topic: 'Reading', label: 'Keep the screen on', help: 'While a file is open for reading.', control: 'switch', on: 'phone' },
  { id: 'haptics', topic: 'General', label: 'Haptics', help: 'A light tap from the phone when you pick a tool, hold a page, copy text and more.', control: 'switch', on: 'phone' },

  {
    id: 'afterDrawing', topic: 'Marking', label: 'After drawing', control: 'picker', on: 'pc', planned: true,
    choices: [{ value: 'keep', label: 'Keep the tool' }, { value: 'select', label: 'Go back to Select' }], words: 'pen shape pointer',
  },
  {
    id: 'selectionBar', topic: 'Marking', label: 'Highlight bar', control: 'switch', on: 'pc', words: 'popup selection toolbar copy underline strike text',
    help: 'Shows colours, underline and strike out over text you select. Without it, use the highlighter or its keys.',
  },

  {
    id: 'askReplace', topic: 'Saving and images', label: 'Ask before replacing the original', help: 'Asked once for each file, the first time you save over it.', control: 'switch', on: 'both',
    words: 'overwrite confirm save',
  },
  {
    id: 'imageFit', topic: 'Saving and images', label: 'Image pages', help: 'Applies to every image page, including ones already open.', control: 'picker', on: 'both', words: 'photo a4 size',
    choices: [
      { value: 'a4', label: 'Fit to A4', help: 'Every image becomes a normal A4 sheet (210 × 297 mm, turned sideways for wide images), with a small white margin. Best for printing and sharing.' },
      { value: 'original', label: 'Original size', help: 'The page is as big as the image itself (1 pixel = 1 point), so a phone photo makes a page over 1 m wide. Looks the same on screen; matters when printing or opening the PDF elsewhere.' },
    ],
  },
  { id: 'imageMargin', topic: 'Saving and images', label: 'Image margin', control: 'margin', on: 'both', words: 'photo border white' },

  { id: 'autoUpdateCheck', topic: 'Privacy and updates', label: 'Check for new versions', help: 'Only the check goes online; your files never do.', control: 'switch', on: 'pc', words: 'update automatic' },
];
