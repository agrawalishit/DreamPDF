import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type ThemeSetting = 'system' | 'light' | 'dark';

const KEY = 'dreampdf.theme';

export function getThemeSetting(): ThemeSetting {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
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

export function applyTheme(): void {
  const t = getThemeSetting();
  const dark = t === 'dark' || (t === 'system' && media.matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  // Keep the native Windows title bar in step with the in-app theme.
  if ('__TAURI_INTERNALS__' in window) {
    getCurrentWindow()
      .setTheme(t === 'system' ? null : t)
      .catch(() => {});
    // ...and paint the title bar the same colour as the app background (Windows 11).
    invoke('set_titlebar', dark ? { caption: '#0b1120', text: '#e6ebf5' } : { caption: '#e8edf5', text: '#0f172a' }).catch(() => {});
  }
}

media.addEventListener('change', applyTheme);
