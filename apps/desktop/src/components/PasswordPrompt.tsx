import { useState } from 'react';
import { create } from 'zustand';
import { EyeIcon, EyeOffIcon, LockIcon } from './icons';
import { DialogButtons } from './parts/DialogButtons';
import { Dialog, IconButton, cx, inputClass, labelClass } from './ui';
import { tip } from './parts/tip';

interface Ask {
  name: string;
  wrong: boolean;
  resolve(password: string | null): void;
}

const usePrompt = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** Ask for a PDF's password. Resolves null if the user cancels. */
export function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => usePrompt.setState({ ask: { name, wrong, resolve } }));
}

/** Password field with a show/hide toggle. */
export function PasswordInput({
  id,
  value,
  onChange,
  autoFocus,
  invalid,
  placeholder,
}: {
  id: string;
  value: string;
  onChange(v: string): void;
  autoFocus?: boolean;
  invalid?: boolean;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cx(inputClass, 'pr-10', invalid && 'border-bad focus:border-bad focus:ring-bad/25')}
      />
      <IconButton
        label={show ? 'Hide password' : 'Show password'}
        className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2 text-ink-muted"
        onClick={() => setShow(!show)}
      >
        {show ? <EyeOffIcon width={16} height={16} /> : <EyeIcon width={16} height={16} />}
      </IconButton>
    </div>
  );
}

/** Shown while a password-protected PDF is being opened. */
export function PasswordPrompt() {
  const ask = usePrompt((s) => s.ask);
  const [value, setValue] = useState('');
  if (!ask) return null;
  const finish = (pw: string | null) => {
    usePrompt.setState({ ask: null });
    setValue('');
    ask.resolve(pw);
  };
  return (
    <Dialog
      title="Password required"
      width="max-w-xl"
      onClose={() => finish(null)}
      footer={
        <DialogButtons
          onCancel={() => finish(null)}
          cancel="Skip this file"
          main={{ label: 'Open', disabled: !value, onClick: () => finish(value) }}
        />
      }
    >
      <form
        key={ask.name + String(ask.wrong)}
        onSubmit={(e) => {
          e.preventDefault();
          if (value) finish(value);
        }}
      >
        <div className="mb-4 flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-500/14 text-accent-600 dark:text-accent-300">
            <LockIcon width={20} height={20} />
          </span>
          <p className="min-w-0 text-[13px] leading-relaxed text-ink-muted">
            <strong className="block truncate font-medium text-ink" {...tip(ask.name)}>
              {ask.name}
            </strong>
            is protected with a password. Enter it to open the file. DreamPDF keeps the password when you save.
          </p>
        </div>
        <label className={labelClass} htmlFor="pdf-password">
          Password
        </label>
        <PasswordInput id="pdf-password" autoFocus value={value} onChange={setValue} invalid={ask.wrong && !value} />
        {ask.wrong && <p className="mt-1.5 text-xs text-bad">That password didn't work. Try again.</p>}
      </form>
    </Dialog>
  );
}
