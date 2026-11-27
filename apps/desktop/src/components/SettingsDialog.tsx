import { useState } from 'react';
import { IS_PHONE } from '../lib/phone';
import { useHaptics } from '../lib/haptics';
import { useTrim } from '../lib/trim';
import type { Topic } from '../lib/prefs';
import type { ImageFit } from '@dreampdf/engine';
import { getThemeSetting, setThemeSetting, type ThemeSetting } from '../lib/theme';
import { applyImageFit } from '../actions';
import { useStore } from '../store';
import { DialogButtons } from './parts/DialogButtons';
import { DARK_THEMES, LIGHT_THEMES, ThemeCard, ThemeGroup } from './settings/ThemePicker';
import { SettingsWindow } from './settings/SettingsWindow';
import { Dialog, MarginPicker, cx } from './ui';

/** Settings: the PC's window with topics and search, or the phone's own single page. */
export function SettingsDialog({ start }: { start?: Topic }) {
  return IS_PHONE ? <PhoneSettings /> : <SettingsWindow start={start} />;
}

// ---- the phone (unchanged: it has its own look) ------------------------------------

const FITS: { value: ImageFit; title: string; body: string }[] = [
  { value: 'a4', title: 'Fit to A4', body: 'Every image becomes a normal A4 sheet (210 × 297 mm, turned sideways for wide images), with a small white margin. Best for printing and sharing.' },
  { value: 'original', title: 'Original size', body: 'The page is as big as the image itself (1 pixel = 1 point), so a phone photo makes a page over 1 m wide. Looks the same on screen; matters when printing or opening the PDF elsewhere.' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="py-4 first:pt-1">
      <h3 className="mb-2.5 text-[13px] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

/** Phone only: little taps from the vibration motor when tools are picked, pages held, and so on. */
function HapticsSection() {
  const on = useHaptics((s) => s.on);
  const set = useHaptics((s) => s.set);
  return (
    <Section title="Touch feedback">
      <button
        role="switch"
        aria-checked={on}
        className="flex w-full items-center gap-3 rounded-lg border border-line p-3 text-left"
        onClick={() => set(!on)}
      >
        <span className="flex-1">
          <span className="block text-[13px] font-medium text-ink">Haptics</span>
          <span className="block text-xs text-ink-muted">A light tap from the phone when you pick a tool, hold a page, copy text and more.</span>
        </span>
        <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', on ? 'bg-accent-600' : 'bg-tile')}>
          <span className={cx('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left]', on ? 'left-6' : 'left-1')} />
        </span>
      </button>
    </Section>
  );
}

/** Phone only: "fit width" fits the text, with the white side margins left out. */
function TrimSection() {
  const on = useTrim((s) => s.on);
  const set = useTrim((s) => s.set);
  return (
    <Section title="Reading">
      <button
        role="switch"
        aria-checked={on}
        className="flex w-full items-center gap-3 rounded-lg border border-line p-3 text-left"
        onClick={() => set(!on)}
      >
        <span className="flex-1">
          <span className="block text-[13px] font-medium text-ink">Trim white margins</span>
          <span className="block text-xs text-ink-muted">Pages fill the screen with their text, so it reads bigger. Turn off to always see the whole page width.</span>
        </span>
        <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', on ? 'bg-accent-600' : 'bg-tile')}>
          <span className={cx('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left]', on ? 'left-6' : 'left-1')} />
        </span>
      </button>
    </Section>
  );
}

function PhoneSettings() {
  const imageFit = useStore((s) => s.imageFit);
  const imageMargin = useStore((s) => s.imageMargin);
  const { setDialog } = useStore.getState();
  const [theme, setTheme] = useState(getThemeSetting);
  const close = () => setDialog(null);
  const pick = (t: ThemeSetting) => {
    setThemeSetting(t);
    setTheme(t);
  };

  return (
    <Dialog title="Settings" onClose={close} footer={<DialogButtons main={{ label: 'Done', onClick: close }} />}>
      <div className="divide-y divide-line">
        <Section title="Appearance">
          <div role="radiogroup" aria-label="Theme" className="space-y-3">
            <div className="grid grid-cols-5 items-center gap-2">
              <ThemeCard t="system" on={theme === 'system'} onPick={pick} />
              <p className="col-span-4 pl-1 text-xs leading-relaxed text-ink-muted">
                <strong className="block font-medium text-ink">Match Windows</strong>
                Uses Blue when Windows is in dark mode and White in light mode.
              </p>
            </div>
            <ThemeGroup title="Light" themes={LIGHT_THEMES} theme={theme} onPick={pick} />
            <ThemeGroup title="Dark" themes={DARK_THEMES} theme={theme} onPick={pick} />
          </div>
        </Section>

        <Section title="Image pages">
          <p className="-mt-1 mb-2.5 text-xs text-ink-muted">Applies to every image page, including ones already open.</p>
          <div className="space-y-2">
            {FITS.map((f) => (
              <label
                key={f.value}
                className={cx(
                  'flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors',
                  imageFit === f.value ? 'border-accent-500 bg-accent-500/8' : 'border-line hover:bg-hover',
                )}
              >
                <input
                  type="radio"
                  name="fit"
                  className="mt-0.5 accent-accent-600"
                  checked={imageFit === f.value}
                  onChange={() => applyImageFit(f.value)}
                />
                <span>
                  <span className="block text-[13px] font-medium text-ink">{f.title}</span>
                  <span className="block text-xs text-ink-muted">{f.body}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="mt-3">
            <MarginPicker value={imageMargin} disabled={imageFit !== 'a4'} onChange={(m) => applyImageFit(imageFit, m)} />
          </div>
        </Section>
        <TrimSection />
        <HapticsSection />
      </div>
    </Dialog>
  );
}
