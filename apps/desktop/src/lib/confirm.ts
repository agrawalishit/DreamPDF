import { ask } from '@tauri-apps/plugin-dialog';
import { isTauri } from './fileAccess';

/** Native yes/no question (Tauri dialog, or window.confirm in the browser). */
export async function confirmAction(message: string, okLabel = 'OK'): Promise<boolean> {
  if (isTauri()) return ask(message, { title: 'DreamPDF', kind: 'warning', okLabel, cancelLabel: 'Cancel' });
  return window.confirm(message);
}
