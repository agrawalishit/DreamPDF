import { describe, expect, it } from 'vitest';
import { markMatches, pcRows, searchRows, termsOf } from './settingsSearch';

const rows = pcRows({ installed: true });
const ids = (query: string) => searchRows(rows, query).flatMap((g) => g.rows.map((r) => r.id));

describe('settings search', () => {
  it('shows every row by topic when nothing is typed', () => {
    const groups = searchRows(rows, '   ');
    expect(groups.flatMap((g) => g.rows)).toHaveLength(rows.length);
    expect(groups.map((g) => g.topic)).toEqual([
      'General',
      'Appearance',
      'Reading',
      'Marking',
      'Saving and images',
      'Keyboard',
      'Privacy and updates',
      'About',
    ]);
  });

  it('leaves out settings that do nothing yet, and phone-only ones', () => {
    const all = rows.map((r) => r.id);
    expect(all).not.toContain('afterDrawing');
    expect(all).not.toContain('keepAwake');
    expect(all).not.toContain('haptics');
    expect(all).toContain('pageTone');
    expect(all).toContain('startWith');
    expect(all).toContain('selectionBar');
  });

  it('finds by name, help and hidden words, in any case', () => {
    expect(ids('THEME')).toContain('theme');
    expect(ids('dark')).toContain('theme');
    expect(ids('overwrite')).toEqual(['askReplace']);
    expect(ids('instantly')).toContain('keepRunning');
    expect(ids('github')).toEqual(['licence']);
  });

  it('needs every word typed', () => {
    expect(ids('image margin')).toEqual(['imageMargin']);
    expect(ids('image nonsense')).toEqual([]);
  });

  it('finds shortcuts by action and by keys, and follows changed keys', () => {
    expect(ids('save a copy')).toContain('key:saveCopy');
    expect(ids('ctrl+p')).toContain('key:print');
    const mine = pcRows({ installed: true, overrides: { print: ['Alt+P'] } });
    const found = searchRows(mine, 'alt+p').flatMap((g) => g.rows.map((r) => r.id));
    expect(found).toContain('key:print');
  });

  it('only lists the default app row in the installed app', () => {
    expect(pcRows({ installed: false }).map((r) => r.id)).not.toContain('defaultApp');
    expect(ids('double click')).toContain('defaultApp');
  });

  it('marks every place a word was found', () => {
    expect(markMatches('Image margin', termsOf('MAR im'))).toEqual([
      { text: 'Im', hit: true },
      { text: 'age ', hit: false },
      { text: 'mar', hit: true },
      { text: 'gin', hit: false },
    ]);
    expect(markMatches('Theme', [])).toEqual([{ text: 'Theme', hit: false }]);
  });
});
