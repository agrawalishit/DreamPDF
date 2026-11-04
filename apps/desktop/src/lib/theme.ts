import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type ThemeName = 'blue' | 'light' | 'dark' | 'warm' | 'mint' | 'lavender' | 'rose' | 'midnight' | 'forest' | 'ember' | 'ocean' | 'plum' | 'wine' | 'slate' | 'olive';
/** `system` = Blue when Windows is in dark mode, White when it's in light mode. */
export type ThemeSetting = 'system' | ThemeName;

/** Palettes live in index.css (`[data-theme=...]`); this is what the app needs to know about them. */
export const THEMES: Record<ThemeName, { label: string; dark: boolean; titleBar: string; titleText: string }> = {
  blue: { label: 'Blue', dark: true, titleBar: '#0b1120', titleText: '#e6ebf5' },
  light: { label: 'White', dark: false, titleBar: '#e6ebf3', titleText: '#111827' },
  dark: { label: 'Dark', dark: true, titleBar: '#0e0f11', titleText: '#ececee' },
  warm: { label: 'Warm', dark: false, titleBar: '#efe3d5', titleText: '#2a1d14' },
  mint: { label: 'Mint', dark: false, titleBar: '#dcebe5', titleText: '#0f1f1a' },
  lavender: { label: 'Lavender', dark: false, titleBar: '#e6e3f4', titleText: '#1b1733' },
  rose: { label: 'Rose', dark: false, titleBar: '#f3e1e6', titleText: '#2c1720' },
  midnight: { label: 'Midnight', dark: true, titleBar: '#000000', titleText: '#f2f2f4' },
  forest: { label: 'Forest', dark: true, titleBar: '#0a1310', titleText: '#e3eee9' },
  ember: { label: 'Ember', dark: true, titleBar: '#120d0a', titleText: '#f2e9e2' },
  ocean: { label: 'Ocean', dark: true, titleBar: '#071417', titleText: '#e2f0f2' },
  plum: { label: 'Plum', dark: true, titleBar: '#140c17', titleText: '#f1e8f3' },
  wine: { label: 'Wine', dark: true, titleBar: '#160a0d', titleText: '#f4e7ea' },
  slate: { label: 'Slate', dark: true, titleBar: '#11151b', titleText: '#e8ecf2' },
  olive: { label: 'Olive', dark: true, titleBar: '#0f110a', titleText: '#eceee0' },
};

const KEY = 'dreampdf.theme';
const SETTINGS: ThemeSetting[] = ['system', 'blue', 'light', 'dark', 'warm', 'mint', 'lavender', 'rose', 'midnight', 'forest', 'ember', 'ocean', 'plum', 'wine', 'slate', 'olive'];

export function getThemeSetting(): ThemeSetting {
  try {
    const v = localStorage.getItem(KEY) as ThemeSetting | null;
    if (v && SETTINGS.includes(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

export function setThemeSetting(t: ThemeSetting): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage unavailable */
  }
  applyTheme();
}

const media = window.matchMedia('(prefers-color-scheme: dark)');

export const resolveTheme = (t: ThemeSetting): ThemeName => (t === 'system' ? (media.matches ? 'blue' : 'light') : t);

export function applyTheme(): void {
  const name = resolveTheme(getThemeSetting());
  const theme = THEMES[name];
  const root = document.documentElement;
  root.dataset.theme = name;
  root.classList.toggle('dark', theme.dark);
  root.style.colorScheme = theme.dark ? 'dark' : 'light';
  if ('__TAURI_INTERNALS__' in window) {
    // Native title bar: light/dark chrome, then the exact colour of the app background (Windows 11).
    getCurrentWindow()
      .setTheme(theme.dark ? 'dark' : 'light')
      .catch(() => {});
    invoke('set_titlebar', { caption: theme.titleBar, text: theme.titleText }).catch(() => {});
  }
}

media.addEventListener('change', applyTheme);
