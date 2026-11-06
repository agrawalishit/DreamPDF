import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { isTauri } from './fileAccess';

/**
 * Windows doesn't let an app make itself the default: the user has to choose it in Settings.
 * So DreamPDF asks, opens the page and gives the steps, which only change `.pdf`.
 */

const PROMPT_KEY = 'dreampdf.defaultAppPrompt';
/** "Not now" asks again after this long. */
const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
const FIRST_ASK_MS = 8_000;

interface PromptState {
  never?: boolean;
  /** Time to ask again, in ms. */
  until?: number;
}

function readPrompt(): PromptState {
  try {
    return JSON.parse(localStorage.getItem(PROMPT_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function writePrompt(state: PromptState) {
  try {
    localStorage.setItem(PROMPT_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

export const snoozePrompt = () => writePrompt({ until: Date.now() + SNOOZE_MS });
export const neverPrompt = () => writePrompt({ never: true });

const isDefault = () => invoke<boolean>('is_default_pdf_app').catch(() => true);

/** Whether DreamPDF opens PDFs, or null until known. Follows the user back from Settings. */
export function useIsDefaultApp(): boolean | null {
  const [value, setValue] = useState<boolean | null>(null);
  useEffect(() => {
    const check = () => isDefault().then(setValue);
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, []);
  return value;
}

/** What to do on Windows' Default apps page. */
export const DEFAULT_APP_STEPS = 'In the "Set a default for a file type" box, type .pdf, press the result, then pick DreamPDF and press Set default. Only PDF files change.';

/** Open Windows' Default apps page. */
export function openDefaultAppsSettings() {
  return invoke('open_default_apps_settings');
}

/** True once it's worth asking: a little after starting, unless told not to. */
export function useDefaultAppPrompt(): [boolean, () => void] {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const timer = setTimeout(async () => {
      const { never, until } = readPrompt();
      if (!never && Date.now() >= (until ?? 0) && !(await isDefault())) setShow(true);
    }, FIRST_ASK_MS);
    return () => clearTimeout(timer);
  }, []);
  // Done in Settings while this is showing: nothing left to ask.
  useEffect(() => {
    if (!show) return;
    const check = () => isDefault().then((yes) => yes && setShow(false));
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [show]);
  return [show, () => setShow(false)];
}
