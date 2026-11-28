import { describe, expect, it } from 'vitest';
import { copyId, fromEarlier, needCopy, noLongerNeeded, stampOf, whenKept, type Kept } from './recoveryList';
import { lastFilesOf, readLastFiles, reopenOrder } from './sessionList';

const doc = (id: string, dirty: boolean, pages: unknown = [id]) => ({ id, dirty, pages });

describe('recovery copies', () => {
  it('copies changed files only, and only after a new change', () => {
    const a = doc('a', true);
    const b = doc('b', false);
    const kept = new Map<string, Kept>();
    expect(needCopy([a, b], kept)).toEqual([a]);
    kept.set('a', { id: 'x-a', stamp: stampOf(a) });
    expect(needCopy([a, b], kept)).toEqual([]);
    const a2 = { ...a, pages: ['a', 'more'] };
    expect(needCopy([a2, b], kept)).toEqual([a2]);
    // A page number or watermark change counts too.
    expect(needCopy([{ ...a, numbers: {} }], kept)).toHaveLength(1);
  });

  it('lets a copy go once its file is saved or closed', () => {
    const kept = new Map<string, Kept>([
      ['saved', { id: '1', stamp: [] }],
      ['closed', { id: '2', stamp: [] }],
      ['changed', { id: '3', stamp: [] }],
    ]);
    expect(noLongerNeeded([doc('saved', false), doc('changed', true)], kept)).toEqual(['saved', 'closed']);
  });

  it('offers back only copies from an earlier run, newest first', () => {
    const c = (id: string, at: number) => ({ id, path: null, name: 'a.pdf', at });
    expect(fromEarlier([c('old-1', 1), c('now-2', 5), c('old-3', 3)], 'now').map((x) => x.id)).toEqual(['old-3', 'old-1']);
  });

  it('makes ids that are safe as file names', () => {
    expect(copyId('s1', 'doc_5_ab')).toBe('s1-doc_5_ab');
    expect(copyId('s1', '../x y')).toBe('s1-___x_y');
  });

  it('says when, in words', () => {
    const now = new Date(2026, 10, 28, 15, 0).getTime();
    expect(whenKept(now - 20_000, now)).toBe('just now');
    expect(whenKept(now - 60_000, now)).toBe('1 minute ago');
    expect(whenKept(now - 5 * 60_000, now)).toBe('5 minutes ago');
    expect(whenKept(now - 3 * 3600_000, now, 'en-GB')).toBe('today at 12:00');
    expect(whenKept(now - 24 * 3600_000, now, 'en-GB')).toBe('yesterday at 15:00');
  });
});

describe('reopening the last files', () => {
  const link = (d: { id: string; path?: string }) => d.path;

  it('notes files with a path, in tab order, and which one was in front', () => {
    const docs = [{ id: '1', path: 'C:\\a.pdf' }, { id: '2' }, { id: '3', path: 'C:\\b.pdf' }, { id: '4', path: 'C:\\a.pdf' }];
    expect(lastFilesOf(docs, '3', link)).toEqual({ files: ['C:\\a.pdf', 'C:\\b.pdf'], active: 'C:\\b.pdf' });
    // A merged file in front: no file is noted as active.
    expect(lastFilesOf(docs, '2', link).active).toBeNull();
  });

  it('opens the one that was in front last', () => {
    expect(reopenOrder({ files: ['a', 'b', 'c'], active: 'a' })).toEqual(['b', 'c', 'a']);
    expect(reopenOrder({ files: ['a', 'b'], active: null })).toEqual(['a', 'b']);
  });

  it('reads only what makes sense', () => {
    expect(readLastFiles(null)).toEqual({ files: [], active: null });
    expect(readLastFiles('nonsense')).toEqual({ files: [], active: null });
    expect(readLastFiles('{"files":["a",3,""],"active":"z"}')).toEqual({ files: ['a'], active: null });
    expect(readLastFiles('{"files":["a","b"],"active":"b"}')).toEqual({ files: ['a', 'b'], active: 'b' });
  });
});
