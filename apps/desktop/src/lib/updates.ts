import { check, type Update } from '@tauri-apps/plugin-updater';
import { useStore } from '../store';
import { confirmAction } from './confirm';
import { isTauri } from './fileAccess';

/**
 * New versions, from GitHub Releases. This is the only thing DreamPDF does online, it sends
 * nothing about the user's files, and updates only ever install when asked to. The download
 * is checked against the public key in `tauri.conf.json`.
 */

const AUTO_KEY = 'dreampdf.autoUpdateCheck';
const FIRST_CHECK_MS = 5_000;
/** The window only hides on close, so the app can stay running for days. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let found: Update | null = null;

export function autoCheckOn(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoCheck(on: boolean) {
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0');
  } catch {
    /* storage unavailable */
  }
}

/** Ask GitHub for a newer version. Throws if it can't be reached. */
export async function checkForUpdate(): Promise<boolean> {
  found = await check();
  useStore.setState({ update: found ? { version: found.version, notes: found.body } : null });
  return !!found;
}

/** Offline is normal for this app, so background checks fail silently. */
const quietCheck = () => {
  if (autoCheckOn()) checkForUpdate().catch(() => {});
};

/** Check soon after starting and every few hours after that. Returns how to stop. */
export function startUpdateChecks(): () => void {
  if (!isTauri()) return () => {};
  const first = setTimeout(quietCheck, FIRST_CHECK_MS);
  const later = setInterval(quietCheck, CHECK_EVERY_MS);
  return () => {
    clearTimeout(first);
    clearInterval(later);
  };
}

/** Download and install. The installer closes DreamPDF and opens the new version. */
export async function installUpdate(): Promise<void> {
  if (!found) return;
  const s = useStore.getState();
  if (s.docs.some((d) => d.dirty)) {
    const go = await confirmAction('Updating closes DreamPDF, and some documents have unsaved changes. Update anyway?', 'Update');
    if (!go) return;
  }
  let total = 0;
  let got = 0;
  s.setBusy('Downloading update…');
  try {
    await found.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data.contentLength ?? 0;
      if (e.event === 'Progress') {
        got += e.data.chunkLength;
        if (total) s.setBusy(`Downloading update… ${Math.round((got / total) * 100)}%`);
      }
      if (e.event === 'Finished') s.setBusy('Installing update…');
    });
  } catch (e) {
    s.toast('error', `The update couldn't be installed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    s.setBusy(null);
  }
}
