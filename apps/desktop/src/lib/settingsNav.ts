import { create } from 'zustand';
import { useStore } from '../store';
import { TOPICS, type Topic } from './prefs';

/** Where the Settings window opens: a topic and maybe one row to show. */
export interface SettingsPlace {
  topic?: Topic;
  /** A row id (a setting's id, `defaultApp`, `key:<shortcut>`, `updates`...): scrolled to and ringed. */
  row?: string;
}

/** The latest request, taken by the window when it opens (or at once if it's open). */
export const useSettingsNav = create<{ request: SettingsPlace | null }>(() => ({
  request: null,
}));

/** Opens Settings at a topic, and rings a row: `openSettings('Reading', 'startZoom')`. */
export function openSettings(topic?: Topic, row?: string) {
  useSettingsNav.setState({ request: { topic, row } });
  const { dialog, setDialog } = useStore.getState();
  if (dialog !== 'settings' && dialog !== 'shortcuts') setDialog('settings');
}

const LAST = 'dreampdf.settingsTopic';

export function lastTopic(): Topic {
  try {
    const t = localStorage.getItem(LAST);
    return TOPICS.find((x) => x === t) ?? 'General';
  } catch {
    return 'General';
  }
}

export function rememberTopic(topic: Topic) {
  try {
    localStorage.setItem(LAST, topic);
  } catch {
    /* storage unavailable */
  }
}
