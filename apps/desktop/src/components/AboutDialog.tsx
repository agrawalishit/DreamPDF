import { useEffect } from 'react';
import { openSettings } from '../lib/settingsNav';

/** The app's mark, like its window icon. */
export function Mark({ className = 'size-8 rounded-[10px] text-[15px]' }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center bg-gradient-to-br from-accent-400 via-accent-500 to-accent-700 font-bold text-white shadow-md shadow-accent-600/30 ${className}`}
    >
      D
    </span>
  );
}

/**
 * Retired: About is Settings → About now. Kept only so older callers still land there;
 * remove with its last use in TopBar.
 */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    openSettings('About');
    onClose();
  }, [onClose]);
  return null;
}
