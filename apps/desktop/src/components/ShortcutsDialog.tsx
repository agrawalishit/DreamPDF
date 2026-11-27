import { SettingsDialog } from './SettingsDialog';

/**
 * Keyboard shortcuts live in Settings → Keyboard now (searchable with the settings); this is
 * what `setDialog('shortcuts')` (the logo menu, ? and F1) opens.
 */
export function ShortcutsDialog() {
  return <SettingsDialog start="Keyboard" />;
}
