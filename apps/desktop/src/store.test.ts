import type { Source } from '@dreampdf/engine';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prefs } from './lib/prefs';
import { gridPlaces, readerPlaces } from './lib/viewTransition';
import { actionTargets, describeTargets, getActiveDoc, opening, useStore, zoomOf, type Spot } from './store';

const s = () => useStore.getState();
const source = (name: string, pageCount = 5): Source => ({ id: `src-${name}-${Math.random()}`, kind: 'pdf', name: `${name}.pdf`, bytes: new Uint8Array(4), pageCount });
/** Open a file, and return its document's id. */
function open(name: string, more: { path?: string; spot?: Spot } = {}) {
  s().openSources([{ source: source(name), path: `C:\\${name}.pdf`, ...more }]);
  return s().activeId!;
}
/** Every state the screens could draw has the active file's own zoom. */
const watch = () => {
  const wrong: string[] = [];
  const stop = useStore.subscribe((n) => {
    const own = n.activeId ? n.zooms[n.activeId] : undefined;
    if (n.activeId && (!own || own.zoom !== n.zoom || own.fit !== n.fit)) wrong.push(`${n.activeId}: ${n.zoom}/${n.fit} but its own is ${own?.zoom}/${own?.fit}`);
  });
  return () => (stop(), wrong);
};

const first = useStore.getState();
beforeEach(() => {
  useStore.setState({ ...first, docs: [], activeId: null, zooms: {}, closed: [], split: null, place: 'file', toasts: [], markSel: null });
  readerPlaces.clear();
  gridPlaces.clear();
  opening.spotFor = undefined;
  prefs.resetAll();
});

describe('a zoom for each file', () => {
  it('starts every file at the default, whatever the others are at', () => {
    open('a');
    s().setZoom(3);
    open('b');
    expect([s().zoom, s().fit]).toEqual([1, 'page']);
  });

  it('puts each one back in the same update as the switch', () => {
    const done = watch();
    const a = open('a');
    s().setZoom(2.5);
    const b = open('b');
    s().setZoom(0.5);
    s().activate(a);
    expect([s().zoom, s().fit]).toEqual([2.5, null]);
    s().setFit('width');
    s().activate(b);
    expect([s().zoom, s().fit]).toEqual([0.5, null]);
    s().activate(a);
    expect(s().fit).toBe('width');
    s().closeDoc(a);
    expect(s().zoom).toBe(0.5);
    expect(done()).toEqual([]);
  });

  it('follows a file in and out of split screen', () => {
    const done = watch();
    const a = open('a');
    s().setZoom(2);
    const b = open('b');
    s().openSplit(a, 'right');
    expect([s().activeId, s().zoom]).toEqual([a, 2]);
    s().setZoom(3);
    s().setFileZoom(b, { zoom: 0.7 }); // the other side fits its narrower space
    expect([s().zoom, zoomOf(s(), b).zoom, zoomOf(s(), b).fit]).toEqual([3, 0.7, 'page']);
    s().activate(b);
    expect(s().zoom).toBe(0.7);
    const c = open('c'); // takes b's side
    expect([s().split!.left, s().zoom, s().fit]).toEqual([c, 1, 'page']);
    s().setView('pages');
    expect(s().split).toBe(null);
    s().activate(a);
    expect([s().zoom, s().fit]).toEqual([3, null]);
    expect(done()).toEqual([]);
  });

  it('holds across undo, views, saving a copy and changes written straight to the store', () => {
    const a = open('a');
    s().setZoom(1.5);
    s().rotate(new Set([getActiveDoc()!.pages[0]!.id]), 90);
    s().undo();
    s().setView('read');
    s().setView('pages');
    s().setDocFile(a, 'C:\\copy.pdf', 'copy.pdf');
    expect(zoomOf(s(), a)).toEqual({ zoom: 1.5, fit: null });
    useStore.setState({ fit: 'width' }); // as the phone's double tap does
    expect(zoomOf(s(), a).fit).toBe('width');
  });

  it('never goes past the limits, and ignores files that are closed', () => {
    const a = open('a');
    s().setFileZoom(a, { zoom: 99 });
    expect(s().zoom).toBe(6);
    s().closeDoc(a);
    s().setFileZoom(a, { zoom: 2 });
    expect(s().zooms).toEqual({});
  });

  it('starts where the settings say', () => {
    prefs.set('startZoom', 'width');
    open('a');
    expect(s().fit).toBe('width');
    prefs.set('startZoom', 'actual');
    open('b');
    expect([s().zoom, s().fit]).toEqual([1, null]);
  });

  it('opens a file where it was left', () => {
    opening.spotFor = (d) => (d.name === 'a.pdf' ? { page: 3, place: { top: 2, fy: 0.4, fx: 0 }, zoom: 2, fit: null } : undefined);
    const done = watch();
    const a = open('a');
    expect([getActiveDoc()!.readIndex, s().zoom, s().fit]).toEqual([3, 2, null]);
    expect(readerPlaces.get(a)).toMatchObject({ top: 2, fy: 0.4, readIndex: 3 });
    open('b');
    expect([getActiveDoc()!.readIndex, s().fit]).toEqual([0, 'page']);
    expect(done()).toEqual([]);
  });
});

describe('Home', () => {
  it('hides the file from everything that acts on it', () => {
    open('a');
    const page = getActiveDoc()!.pages[0]!;
    s().select(page.id, 'single');
    const before = s().docs;
    s().goHome();
    expect(getActiveDoc()).toBe(undefined);
    expect([...actionTargets()]).toEqual([]);
    expect(describeTargets(s())).toBe('');
    const all = new Set([page.id]);
    s().rotate(all, 90);
    s().remove(all);
    s().duplicate(all);
    s().move(all, null);
    s().insert([{ ...page, id: 'x' }], 0);
    s().setAnnotations(page.id, () => []);
    s().replacePages(new Map([[page.id, { ...page, rotation: 90 }]]), []);
    s().undo();
    s().setView('read');
    s().setGuides(page.id, () => ({ x: [1], y: [] }));
    expect(s().docs).toBe(before);
    s().backToFile();
    expect(getActiveDoc()!.pages).toHaveLength(5);
    expect([...actionTargets()]).toEqual([page.id]);
  });

  it('is left by opening, activating or splitting', () => {
    const a = open('a');
    s().goHome();
    s().activate(a);
    expect(s().place).toBe('file');
    s().goHome();
    const b = open('b');
    expect([s().place, s().activeId]).toEqual(['file', b]);
    s().goHome();
    s().openSplit(a, 'left');
    expect(s().place).toBe('file');
    s().goHome();
    s().newDoc('merge', 'Merged 1', []);
    expect(s().place).toBe('file');
  });

  it('has nothing to go back to once every file is closed', () => {
    const a = open('a');
    s().goHome();
    s().closeDoc(a);
    s().backToFile();
    expect(s().place).toBe('home');
  });
});

describe('closed files', () => {
  it('come back as they were, where their tab was', () => {
    const a = open('a');
    open('b');
    s().activate(a);
    s().setView('read', 3);
    s().setZoom(2);
    readerPlaces.set(a, { top: 3, fy: 0.1, fx: 0, readIndex: 3 });
    s().closeDoc(a);
    s().restoreClosed(s().closed.at(-1)!);
    expect(s().docs.map((d) => d.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(getActiveDoc()).toMatchObject({ name: 'a.pdf', view: 'read', readIndex: 3 });
    expect([s().zoom, readerPlaces.get(a)?.fy, s().closed.length]).toEqual([2, 0.1, 0]);
  });

  it('are at most ten', () => {
    for (let i = 0; i < 14; i++) {
      const id = open(`f${i}`);
      gridPlaces.set(id, i);
      s().closeDoc(id);
    }
    expect(s().closed.map((c) => c.doc.name)).toEqual(Array.from({ length: 10 }, (_, i) => `f${i + 4}.pdf`));
    expect(gridPlaces.size).toBe(10);
  });

  it("never include one whose changes were dropped without saying so", () => {
    const a = open('a');
    s().duplicate(new Set([getActiveDoc()!.pages[0]!.id]));
    s().closeDoc(a);
    expect(s().closed).toEqual([]);
    const b = open('b');
    s().duplicate(new Set([getActiveDoc()!.pages[0]!.id]));
    s().closeDoc(b, { discarded: true });
    expect(s().closed).toMatchObject([{ discarded: true }]);
    // Never saved anywhere: nothing to come back to.
    s().newDoc('merge', 'Merged 1', s().docs[0]?.pages ?? [{ id: 'p', sourceId: 'x', pageIndex: 0, rotation: 0 }]);
    s().closeDoc(s().activeId!, { discarded: true });
    expect(s().closed).toHaveLength(1);
  });
});

describe('messages', () => {
  it('stay up if they are errors, and go by themselves otherwise', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    s().toast('error', 'Broken');
    s().toast('error', 'Broken');
    s().toast('info', 'Done');
    s().toast('success', 'Deleted', { label: 'Undo', run });
    expect(s().toasts.map((t) => t.text)).toEqual(['Broken', 'Done', 'Deleted']);
    vi.advanceTimersByTime(5000);
    expect(s().toasts.map((t) => [t.text, t.action?.label])).toEqual([['Broken', undefined], ['Deleted', 'Undo']]);
    vi.advanceTimersByTime(60_000);
    expect(s().toasts.map((t) => t.text)).toEqual(['Broken']);
    vi.useRealTimers();
  });
});
