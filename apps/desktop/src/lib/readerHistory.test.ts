import { describe, expect, it } from 'vitest';
import { EMPTY_TRAIL, noteJump, step, type Spot } from './readerHistory';

const spot = (pageId: string, fy = 0): Spot => ({ pageId, fy, fx: 0, zoom: 1, fit: null, readId: pageId });
const all = () => true;

describe('back and forward', () => {
  it('goes back to where a jump started, and forward again', () => {
    let t = noteJump(EMPTY_TRAIL, spot('p1', 0.3));
    t = noteJump(t, spot('p9'));
    const back = step(t, spot('p20'), 'back', all)!;
    expect(back.to.pageId).toBe('p9');
    const back2 = step(back.trail, back.to, 'back', all)!;
    expect(back2.to).toMatchObject({ pageId: 'p1', fy: 0.3 });
    expect(step(back2.trail, back2.to, 'back', all)).toBeNull();
    const fwd = step(back2.trail, back2.to, 'forward', all)!;
    expect(fwd.to.pageId).toBe('p9');
    expect(step(fwd.trail, fwd.to, 'forward', all)!.to.pageId).toBe('p20');
  });

  it('forgets the way forward after a new jump', () => {
    const t = noteJump(EMPTY_TRAIL, spot('p1'));
    const back = step(t, spot('p5'), 'back', all)!;
    expect(noteJump(back.trail, spot('p1')).forward).toEqual([]);
  });

  it('notes the same spot only once', () => {
    const t = noteJump(noteJump(EMPTY_TRAIL, spot('p1')), spot('p1'));
    expect(t.back.length).toBe(1);
  });

  it('skips spots on deleted pages', () => {
    const t = noteJump(noteJump(EMPTY_TRAIL, spot('p1')), spot('gone'));
    expect(step(t, spot('p5'), 'back', (id) => id !== 'gone')!.to.pageId).toBe('p1');
  });
});
