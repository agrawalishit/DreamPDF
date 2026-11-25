import { create } from 'zustand';

/**
 * Reading comfort on the phone: the colour pages are shown in (the file itself never changes)
 * and keeping the screen on while reading. Both are remembered.
 */

export type PageTone = 'normal' | 'sepia' | 'dark';

const TONE_KEY = 'dreampdf.pageTone';
const AWAKE_KEY = 'dreampdf.keepAwake';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
};

interface ReadingState {
  tone: PageTone;
  /** Keep the screen on while a file is open for reading. */
  awake: boolean;
  setTone(tone: PageTone): void;
  setAwake(on: boolean): void;
}

export const useReading = create<ReadingState>()((set) => ({
  tone: (['normal', 'sepia', 'dark'] as const).find((t) => t === read(TONE_KEY)) ?? 'normal',
  awake: read(AWAKE_KEY) !== '0',
  setTone(tone) {
    set({ tone });
    write(TONE_KEY, tone);
  },
  setAwake(awake) {
    set({ awake });
    write(AWAKE_KEY, awake ? '1' : '0');
  },
}));

/** After this long without a touch, the screen may sleep again (a phone left reading on a desk). */
const IDLE_MS = 15 * 60 * 1000;

/**
 * Keep the screen on while `reading` (Android: FLAG_KEEP_SCREEN_ON through MainActivity), until
 * the phone has gone untouched for a while; the next touch keeps it on again. Returns the cleanup.
 */
export function keepAwakeWhileReading(): () => void {
  const bridge = window.DreamPdfAndroid;
  if (!bridge?.keepAwake) return () => {};
  let on = false;
  let timer = 0;
  const set = (v: boolean) => {
    if (v !== on) bridge.keepAwake!(v);
    on = v;
  };
  const touched = () => {
    set(true);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => set(false), IDLE_MS);
  };
  touched();
  window.addEventListener('pointerdown', touched, true);
  window.addEventListener('scroll', touched, true);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('pointerdown', touched, true);
    window.removeEventListener('scroll', touched, true);
    set(false);
  };
}
