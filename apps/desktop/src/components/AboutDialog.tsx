import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '../lib/fileAccess';
import { DialogButtons } from './parts/DialogButtons';
import { Dialog } from './ui';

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

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const [version, setVersion] = useState('');
  useEffect(() => {
    if (isTauri()) getVersion().then(setVersion, () => {});
  }, []);
  return createPortal(
    // The app's own shortcuts must not act behind it.
    <div onKeyDown={(e) => e.stopPropagation()}>
      <Dialog title="About DreamPDF" onClose={onClose} width="max-w-sm" footer={<DialogButtons onCancel={onClose} cancel="Close" />}>
        <div className="flex items-center gap-4 pt-1">
          <Mark className="size-14 rounded-2xl text-2xl" />
          <div>
            <p className="text-[15px] font-semibold text-ink">DreamPDF</p>
            <p className="text-[13px] text-ink-muted tabular-nums">{version ? `Version ${version}` : 'Browser version'}</p>
          </div>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-ink-muted">
          Read, mark up and change PDFs. Your files never leave this computer. Free and open source (MIT licence).
        </p>
      </Dialog>
    </div>,
    document.body,
  );
}
