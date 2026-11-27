import { describe, expect, it } from 'vitest';
import { nextInGrid } from './gridNav';
import { pasteIndex, whatToPaste } from './pageClipboard';
import { SHORTCUTS, resolveBindings } from './shortcuts';

describe('shortcuts after an update', () => {
  const keysOf = (overrides: Record<string, string[]>) => resolveBindings(overrides);

  it('gives the new defaults to people who changed nothing', () => {
    const k = keysOf({});
    expect(k.get('toggleRulers')).toEqual(['Ctrl+R']);
    expect(k.get('rotateLeft')?.[0]).toBe('Shift+R');
    expect(k.get('delete')).toEqual(['Delete']);
    expect(k.get('screenDown')).toContain('Space');
  });

  it("keeps people's own keys, and a default gives way to them", () => {
    const k = keysOf({ toggleView: ['Space'], delete: ['Delete', 'Backspace'] });
    expect(k.get('toggleView')).toEqual(['Space']);
    expect(k.get('delete')).toEqual(['Delete', 'Backspace']);
    // Space would now mean two things in the reader: the default steps aside.
    expect(k.get('screenDown')).toEqual(['PageDown']);
  });

  it('never leaves two actions on one key where both work', () => {
    const k = keysOf({ toolPen: ['R'], rotateRight: ['R'] });
    const clash = (a: string, b: string) => a === b || a === 'global' || b === 'global';
    for (const a of SHORTCUTS)
      for (const b of SHORTCUTS)
        if (a.id < b.id && clash(a.scope, b.scope)) expect(k.get(a.id)!.filter((c) => k.get(b.id)!.includes(c))).toEqual([]);
  });
});

describe('moving in the page grid', () => {
  const shape = { count: 10, columns: 4, rows: 2 };
  it('follows the rows as they are laid out', () => {
    expect(nextInGrid(1, 'ArrowRight', shape)).toBe(2);
    expect(nextInGrid(1, 'ArrowDown', shape)).toBe(5);
    expect(nextInGrid(5, 'ArrowUp', shape)).toBe(1);
    expect(nextInGrid(9, 'ArrowRight', shape)).toBe(9);
    expect(nextInGrid(0, 'ArrowLeft', shape)).toBe(0);
  });
  it('goes to the last page when the row below stops short', () => {
    expect(nextInGrid(7, 'ArrowDown', shape)).toBe(9);
    expect(nextInGrid(9, 'ArrowDown', shape)).toBe(9);
  });
  it('pages a screen at a time and jumps to the ends', () => {
    expect(nextInGrid(1, 'PageDown', shape)).toBe(9);
    expect(nextInGrid(9, 'PageUp', shape)).toBe(1);
    expect(nextInGrid(5, 'Home', shape)).toBe(0);
    expect(nextInGrid(5, 'End', shape)).toBe(9);
  });
  it('starts on a page when the keyboard was nowhere', () => {
    expect(nextInGrid(-1, 'ArrowDown', shape)).toBe(0);
    expect(nextInGrid(-1, 'ArrowUp', shape)).toBe(9);
    expect(nextInGrid(3, 'KeyA', shape)).toBe(null);
  });
});

describe('pasting', () => {
  const base = { marker: '', held: 'clip-1', text: false, image: false, reading: false };
  it('pastes pages only when they were copied last', () => {
    expect(whatToPaste({ ...base, marker: 'clip-1' })).toBe('pages');
    expect(whatToPaste({ ...base, marker: 'clip-0' })).toBe('gone');
    // Something copied in another app afterwards replaced the marker.
    expect(whatToPaste({ ...base, text: true, image: true })).toBe('image');
  });
  it('keeps text first in the reader, and ignores text in Pages', () => {
    expect(whatToPaste({ ...base, text: true, image: true, reading: true })).toBe('text');
    expect(whatToPaste({ ...base, text: true })).toBe(null);
  });
  it('puts pages after the last chosen one, else at the end', () => {
    const pages = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(pasteIndex(pages, new Set(['a', 'b']))).toBe(2);
    expect(pasteIndex(pages, new Set())).toBe(3);
  });
});
