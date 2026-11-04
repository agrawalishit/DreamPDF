import { useState, type ReactNode } from 'react';
import { pickAndOpen } from '../actions';
import { lockOriginal, saveLockedCopy, saveUnlockedCopy, unlockOriginal } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { CheckIcon, FolderIcon, LockIcon, UnlockIcon } from './icons';
import { PasswordInput } from './PasswordPrompt';
import { Button, Dialog, labelClass } from './ui';

function Lead({ icon, tone, children }: { icon: ReactNode; tone: string; children: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tone}`}>{icon}</span>
      <div className="min-w-0 text-[13px] leading-relaxed text-ink-muted">{children}</div>
    </div>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange(v: boolean): void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 py-1.5">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-accent-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-[13px] text-ink">
        {label}
        <span className="block text-xs text-ink-faint">{hint}</span>
      </span>
    </label>
  );
}

/** Rough strength hint for a password. */
function strength(pw: string): { label: string; tone: string; n: number } {
  let n = 0;
  if (pw.length >= 8) n++;
  if (pw.length >= 12) n++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) n++;
  if (/\d/.test(pw)) n++;
  if (/[^a-zA-Z0-9]/.test(pw)) n++;
  if (pw.length < 6) n = Math.min(n, 1);
  return n <= 1
    ? { label: 'Weak', tone: 'bg-rose-500', n: 1 }
    : n <= 3
      ? { label: 'OK', tone: 'bg-amber-500', n: 2 }
      : { label: 'Strong', tone: 'bg-emerald-500', n: 3 };
}

/** Add a password: save a locked copy, or lock the file itself. */
export function LockDialog() {
  const doc = useActiveDoc();
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [print, setPrint] = useState(true);
  const [copy, setCopy] = useState(true);
  const [edit, setEdit] = useState(true);
  if (!doc) return null;

  const mismatch = again.length > 0 && again !== pw;
  const ready = pw.length > 0 && again === pw;
  const opts = { password: pw, allowPrinting: print, allowCopying: copy, allowEditing: edit };
  const s = strength(pw);

  return (
    <Dialog
      title="Lock with a password"
      width="max-w-2xl"
      onClose={close}
      footer={
        <>
          {doc.path && (
            <Button
              variant="outline"
              className="mr-auto"
              disabled={!ready}
              title="Add the password to the file itself (asks before replacing it)"
              onClick={async () => {
                close();
                await lockOriginal(doc, opts);
              }}
            >
              Lock this file
            </Button>
          )}
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={async () => {
              if (await saveLockedCopy(doc, opts)) close();
            }}
          >
            <LockIcon width={15} height={15} /> Save locked copy…
          </Button>
        </>
      }
    >
      <Lead icon={<LockIcon width={18} height={18} />} tone="bg-accent-500/14 text-accent-600 dark:text-accent-300">
        Anyone opening the PDF will need this password. It is encrypted with AES-256, which every modern PDF reader supports.
        <strong className="mt-1 block font-medium text-ink">If you forget the password, the file can't be opened, not even by DreamPDF.</strong>
      </Lead>
      <form onSubmit={(e) => e.preventDefault()}>
        <label className={labelClass} htmlFor="lock-pw">
          Password
        </label>
        <PasswordInput id="lock-pw" autoFocus value={pw} onChange={setPw} />
        {pw && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="flex flex-1 gap-1">
              {[1, 2, 3].map((i) => (
                <span key={i} className={`h-1 flex-1 rounded-full ${i <= s.n ? s.tone : 'bg-tile'}`} />
              ))}
            </div>
            <span className="w-12 text-right text-xs text-ink-faint">{s.label}</span>
          </div>
        )}
        <label className={`${labelClass} mt-3`} htmlFor="lock-again">
          Type it again
        </label>
        <PasswordInput id="lock-again" value={again} onChange={setAgain} invalid={mismatch} />
        <p className="mt-1.5 h-4 text-xs">
          {mismatch ? (
            <span className="text-red-600 dark:text-red-400">The passwords don't match.</span>
          ) : ready ? (
            <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <CheckIcon width={12} height={12} strokeWidth={3} /> Passwords match
            </span>
          ) : null}
        </p>
      </form>

      <div className="mt-3 rounded-lg border border-line px-3 py-1.5">
        <p className="pt-1 text-xs font-medium text-ink-muted">After opening it, people may…</p>
        <Check checked={print} onChange={setPrint} label="Print" hint="Print the document" />
        <Check checked={copy} onChange={setCopy} label="Copy text and images" hint="Select and copy content" />
        <Check checked={edit} onChange={setEdit} label="Edit" hint="Change pages, fill forms, add comments" />
        {(!print || !copy || !edit) && (
          <p className="pb-1.5 text-xs leading-relaxed text-ink-faint">
            Restrictions are honoured by most PDF readers, but they are a request rather than a lock.
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Remove a password from a protected file the user has opened (with its password). */
export function UnlockDialog() {
  const doc = useActiveDoc();
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const locked = !!doc?.protection;

  return (
    <Dialog
      title="Remove password"
      width="max-w-2xl"
      onClose={close}
      footer={
        locked && doc ? (
          <>
            {doc.path && (
              <Button
                variant="outline"
                className="mr-auto"
                onClick={async () => {
                  close();
                  await unlockOriginal(doc);
                }}
              >
                Unlock this file
              </Button>
            )}
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (await saveUnlockedCopy(doc)) close();
              }}
            >
              <UnlockIcon width={15} height={15} /> Save unlocked copy…
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={close}>
              Close
            </Button>
            <Button variant="primary" onClick={() => pickAndOpen()}>
              <FolderIcon width={15} height={15} /> Open a protected PDF…
            </Button>
          </>
        )
      }
    >
      {locked && doc ? (
        <Lead icon={<UnlockIcon width={18} height={18} />} tone="bg-emerald-500/14 text-emerald-600 dark:text-emerald-400">
          <strong className="block truncate font-medium text-ink" title={doc.name}>
            {doc.name}
          </strong>
          is password-protected and you've opened it with its password. Save a copy that opens without one, or remove the
          password from the file itself.
        </Lead>
      ) : (
        <Lead icon={<LockIcon width={18} height={18} />} tone="bg-accent-500/14 text-accent-600 dark:text-accent-300">
          {doc ? (
            <>
              <strong className="block truncate font-medium text-ink">{doc.name}</strong>
              doesn't have a password.
            </>
          ) : (
            'No file is open.'
          )}{' '}
          Open a password-protected PDF: DreamPDF asks for its password, and then you can remove it here. You need to know the
          password; DreamPDF can't unlock a file without it.
        </Lead>
      )}
    </Dialog>
  );
}
