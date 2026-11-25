import { describe, expect, it } from 'vitest';
import type { PageRef } from '@dreampdf/engine';
import { staysOpen, unsavedOf, unsavedQuestion } from './unsaved';

const page = { id: 'p' } as PageRef;
const file = (name: string, more = {}) => ({ name, path: `C:/${name}`, pages: [page], dirty: true, ...more });

describe('unsaved changes', () => {
  it('asks only about changed files', () => {
    const docs = [file('a.pdf'), file('b.pdf', { dirty: false }), file('c.pdf')];
    expect(unsavedOf(docs).map((d) => d.name)).toEqual(['a.pdf', 'c.pdf']);
    expect(unsavedQuestion(unsavedOf([docs[1]!]), 'close')).toBe(null);
  });

  it('names one file, and lists several in one question', () => {
    const one = unsavedQuestion([file('a.pdf')], 'close')!;
    expect(one.title).toContain('a.pdf');
    expect(one.choices.map((c) => c.label)).toEqual(['Save', "Don't save"]);
    expect(one.choices[1]!.danger).toBe(true);
    const two = unsavedQuestion([file('a.pdf'), file('b.pdf')], 'quit')!;
    expect(two.body).toMatch(/a\.pdf[^]*b\.pdf/);
    expect(two.choices[0]!.label).toBe('Save all');
  });

  it('keeps a long list short', () => {
    const many = unsavedQuestion(Array.from({ length: 9 }, (_, i) => file(`${i}.pdf`)), 'quit')!;
    expect(many.body).toContain('and 3 more');
    expect(many.body).not.toContain('7.pdf');
  });

  it('offers no Save for a file without pages', () => {
    const q = unsavedQuestion([file('a.pdf', { pages: [] })], 'close')!;
    expect(q.choices.map((c) => c.id)).toEqual(['discard']);
  });

  it('says why a file stayed open', () => {
    expect(staysOpen(file('a.pdf'), { error: 'disk full' })).toContain('disk full');
    expect(staysOpen(file('a.pdf'), 'cancelled')).toContain("wasn't saved");
    expect(staysOpen(file('a.pdf', { pages: [] }), 'cancelled')).toContain('no pages');
  });
});
