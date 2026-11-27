import { PREF_INFO, TOPICS, type Topic } from './prefs';
import { FIXED_KEYS, SHORTCUTS, bindingsFor, comboText } from './shortcuts';

/**
 * What the PC's Settings window lists, as plain rows, and how its search finds them.
 * Kept free of React so it can be tested: the window draws each row by its `kind`.
 */

export type RowKind = 'pref' | 'action' | 'shortcut' | 'fixed' | 'mouse' | 'about';

export interface SettingsRow {
  id: string;
  kind: RowKind;
  topic: Topic;
  label: string;
  help?: string;
  /** More words search finds it by (never shown). */
  words?: string;
  /** Shortcuts: the group heading it sits under. */
  group?: string;
}

/** Mouse gestures: shown for reference, not changeable. */
export const MOUSE: { label: string; keys: string[] }[] = [
  { label: 'Add or remove a page from the selection', keys: ['Ctrl', 'Click'] },
  { label: 'Select a range of pages', keys: ['Shift', 'Click'] },
  { label: 'Zoom (Read) or page size (Pages)', keys: ['Ctrl', 'Wheel'] },
  { label: 'Straight 45° line', keys: ['Shift', 'Drag'] },
  { label: 'Drag the page, whatever the tool', keys: ['Space', 'Drag'] },
];

interface Where {
  /** The installed app (not the browser build): default app, updates. */
  installed: boolean;
  overrides?: Record<string, string[]>;
}

/** Every row the PC shows, in order. Settings still to come (`planned`) and phone-only ones are left out. */
export function pcRows({ installed, overrides }: Where): SettingsRow[] {
  const rows: SettingsRow[] = [];
  for (const info of PREF_INFO) {
    if (info.planned || info.on === 'phone') continue;
    const choices = (info.choices ?? []).map((c) => c.label).join(' ');
    rows.push({
      id: info.id,
      kind: 'pref',
      topic: info.topic,
      label: info.label,
      help: info.help,
      words: [info.words, choices].filter(Boolean).join(' '),
    });
    // The one row that isn't a setting sits after the first General setting.
    if (info.id === 'openIn' && installed) {
      rows.push({
        id: 'defaultApp',
        kind: 'action',
        topic: 'General',
        label: 'Default PDF app',
        help: 'Open PDF files with DreamPDF when you double-click them.',
        words: 'windows open with double click associate',
      });
    }
  }
  for (const d of SHORTCUTS) {
    const keys = bindingsFor(d.id, overrides).map(comboText).join(' ');
    rows.push({
      id: `key:${d.id}`,
      kind: 'shortcut',
      topic: 'Keyboard',
      label: d.label,
      group: d.group,
      words: `${d.group} shortcut keys ${keys}`,
    });
  }
  FIXED_KEYS.forEach((f, i) =>
    rows.push({
      id: `fixed:${i}`,
      kind: 'fixed',
      topic: 'Keyboard',
      label: f.label,
      group: 'Fixed keys',
      words: `shortcut keys ${f.keys.join('+')}`,
    }),
  );
  MOUSE.forEach((m, i) =>
    rows.push({
      id: `mouse:${i}`,
      kind: 'mouse',
      topic: 'Keyboard',
      label: m.label,
      group: 'Mouse',
      words: `mouse ${m.keys.join('+')}`,
    }),
  );
  rows.push(
    {
      id: 'version',
      kind: 'about',
      topic: 'About',
      label: 'Version',
      words: 'about number release',
    },
    {
      id: 'updates',
      kind: 'about',
      topic: 'About',
      label: 'Check for updates',
      words: 'new version update download',
    },
    {
      id: 'licence',
      kind: 'about',
      topic: 'About',
      label: 'Licence and source code',
      help: 'Free and open source, under the MIT licence.',
      words: 'license mit github open source code',
    },
  );
  return rows;
}

/** The words typed, lower case. */
export const termsOf = (query: string): string[] => query.toLowerCase().trim().split(/\s+/).filter(Boolean);

/** Every word typed is somewhere in the row (its name, help, topic or hidden words). */
export function rowMatches(row: SettingsRow, terms: string[]): boolean {
  const text = [row.label, row.help, row.words, row.topic, row.group].filter(Boolean).join(' ').toLowerCase();
  return terms.every((t) => text.includes(t));
}

/** The rows the search keeps, by topic in the window's order (topics with none are left out). */
export function searchRows(rows: SettingsRow[], query: string): { topic: Topic; rows: SettingsRow[] }[] {
  const terms = termsOf(query);
  const kept = terms.length ? rows.filter((r) => rowMatches(r, terms)) : rows;
  return TOPICS.map((topic) => ({
    topic,
    rows: kept.filter((r) => r.topic === topic),
  })).filter((g) => g.rows.length);
}

/** `text` cut into pieces, the ones matching a word typed marked, for highlighting. */
export function markMatches(text: string, terms: string[]): { text: string; hit: boolean }[] {
  const lower = text.toLowerCase();
  const hit = new Array<boolean>(text.length).fill(false);
  for (const t of terms) {
    for (let at = lower.indexOf(t); t && at >= 0; at = lower.indexOf(t, at + 1)) hit.fill(true, at, at + t.length);
  }
  const pieces: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = pieces[pieces.length - 1];
    if (last && last.hit === hit[i]) last.text += text[i];
    else pieces.push({ text: text[i]!, hit: hit[i]! });
  }
  return pieces;
}
