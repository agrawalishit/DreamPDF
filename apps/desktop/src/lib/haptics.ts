import { create } from 'zustand';
import { IS_PHONE } from './phone';
import { isTauri } from './fileAccess';

/**
 * Touch feedback from the phone's own vibration motor (short, crisp taps, not a buzz).
 * Off the phone, or switched off in Settings, every call does nothing.
 */

const KEY = 'dreampdf.haptics';
const saved = () => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
};

export const useHaptics = create<{ on: boolean; set(on: boolean): void }>()((set) => ({
  on: saved(),
  set(on) {
    set({ on });
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (on) haptic.select();
  },
}));

type Plugin = typeof import('@tauri-apps/plugin-haptics');
let plugin: Promise<Plugin | null> | null = null;
const load = () => (plugin ??= IS_PHONE && isTauri() ? import('@tauri-apps/plugin-haptics').catch(() => null) : Promise.resolve(null));

function run(fn: (p: Plugin) => Promise<unknown>, fallbackMs: number) {
  if (!IS_PHONE || !useHaptics.getState().on) return;
  load().then((p) => {
    if (p) fn(p).catch(() => undefined);
    else navigator.vibrate?.(fallbackMs);
  });
}

export const haptic = {
  /** Choosing something: a tool, a colour, a tab. The lightest tick. */
  select: () => run((p) => p.selectionFeedback(), 8),
  /** A tap that does something: undo, a menu action. */
  light: () => run((p) => p.impactFeedback('light'), 10),
  /** Something picked up by holding: a page, a tool's options, a selection. */
  medium: () => run((p) => p.impactFeedback('medium'), 18),
  /** It worked: saved, copied. */
  success: () => run((p) => p.notificationFeedback('success'), 14),
  /** Careful: something was removed. */
  warning: () => run((p) => p.notificationFeedback('warning'), 24),
};
