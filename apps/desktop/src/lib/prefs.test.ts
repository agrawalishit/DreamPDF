import { describe, expect, it, vi } from 'vitest';
import { FakeStorage } from '../test/browser';
import { PREF_INFO, TOPICS, createPrefs, type PrefId } from './prefs';

describe('settings', () => {
  it('keeps what people saved before there was one store', () => {
    const p = createPrefs(
      new FakeStorage({
        'dreampdf.theme': 'forest',
        'dreampdf.haptics': '0',
        'dreampdf.trimMargins': '0',
        'dreampdf.selectionBar': '0',
        'dreampdf.autoUpdateCheck': '0',
        'dreampdf.pageTone': 'sepia',
        'dreampdf.imageMargin': '0',
      }),
    );
    expect(p.values()).toMatchObject({ theme: 'forest', haptics: false, trimMargins: false, selectionBar: false, autoUpdateCheck: false, pageTone: 'sepia', imageMargin: 0 });
  });

  it('uses the default for anything that makes no sense', () => {
    const p = createPrefs(new FakeStorage({ 'dreampdf.theme': 'neon', 'dreampdf.imageMargin': 'wide', 'dreampdf.haptics': 'maybe' }));
    expect(p.isChanged('theme') || p.isChanged('imageMargin') || p.isChanged('haptics')).toBe(false);
  });

  it('writes a key only once something is chosen, and removes it on reset', () => {
    const s = new FakeStorage();
    const p = createPrefs(s);
    expect(s.getItem('dreampdf.openIn')).toBe(null);
    p.set('openIn', 'pages');
    expect(s.getItem('dreampdf.openIn')).toBe('pages');
    expect(p.isChanged('openIn')).toBe(true);
    p.reset('openIn');
    expect(s.getItem('dreampdf.openIn')).toBe(null);
    expect(p.get('openIn')).toBe(p.standard('openIn'));
  });

  it('survives a restart', () => {
    const s = new FakeStorage();
    const p = createPrefs(s);
    p.set('keepRunning', false);
    p.set('imageMargin', 12.5);
    p.set('startZoom', 'actual');
    expect(createPrefs(s).values()).toEqual(p.values());
  });

  it('tells listeners only about real changes, and once on reset all', () => {
    const p = createPrefs(new FakeStorage());
    const theme = vi.fn();
    const haptics = vi.fn();
    const stop = p.on('theme', theme);
    p.on('haptics', haptics);
    p.set('theme', 'system');
    p.set('theme', 'mint');
    expect(theme.mock.calls).toEqual([['mint']]);
    p.resetAll();
    expect(theme).toHaveBeenLastCalledWith('system');
    expect(haptics).not.toHaveBeenCalled();
    stop();
    p.set('theme', 'rose');
    expect(theme).toHaveBeenCalledTimes(2);
  });

  it('gives top tabs to new installs and side tabs to people who have them', () => {
    const fresh = new FakeStorage();
    expect(createPrefs(fresh).get('fileTabs')).toBe('top');
    fresh.setItem('dreampdf.sidebarWidth', '240');
    expect(createPrefs(fresh).get('fileTabs')).toBe('top'); // decided once
    expect(createPrefs(new FakeStorage({ 'dreampdf.sidebarWidth': '240' })).get('fileTabs')).toBe('side');
  });

  it('works without storage', () => {
    const broken = new FakeStorage();
    const no = () => {
      throw new Error('blocked');
    };
    Object.assign(broken, { getItem: no, setItem: no, removeItem: no, key: no });
    const p = createPrefs(broken);
    p.set('theme', 'mint');
    expect(p.get('theme')).toBe('mint');
    p.resetAll();
    expect(p.get('theme')).toBe('system');
  });

  it('describes every setting once, with choices that are its values', () => {
    const ids = PREF_INFO.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const p = createPrefs(new FakeStorage());
    expect([...ids].sort()).toEqual([...p.ids].sort());
    for (const info of PREF_INFO) {
      expect(TOPICS).toContain(info.topic);
      if (info.control === 'picker' || info.control === 'list') expect(info.choices!.map((c) => c.value)).toContain(p.standard(info.id as PrefId));
      if (info.control === 'switch') expect(typeof p.standard(info.id as PrefId)).toBe('boolean');
    }
  });
});
