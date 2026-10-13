import { useState } from 'react';
import type { ImageFit } from '@dreampdf/engine';
import { getThemeSetting, setThemeSetting, type ThemeSetting } from '../lib/theme';
import { applyImageFit } from '../actions';
import { useStore } from '../store';
import { KeyboardIcon, MonitorIcon, MoonIcon, SunIcon } from './icons';
import { Button, Dialog, Segmented, cx } from './ui';

const FITS: { value: ImageFit; title: string; body: string }[] = [
  { value: 'a4', title: 'Fit to A4', body: 'Scaled to fit an A4 page (portrait or landscape) with a small margin.' },
  { value: 'original', title: 'Original size', body: 'Each page is exactly the size of its image.' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="py-4 first:pt-1">
      <h3 className="mb-2.5 text-[13px] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

export function SettingsDialog() {
  const imageFit = useStore((s) => s.imageFit);
  const { setDialog } = useStore.getState();
  const [theme, setTheme] = useState(getThemeSetting);
  const close = () => setDialog(null);

  return (
    <Dialog
      title="Settings"
      onClose={close}
      footer={
        <>
          <Button className="mr-auto" onClick={() => setDialog('shortcuts')}>
            <KeyboardIcon width={16} height={16} /> Keyboard shortcuts
          </Button>
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        </>
      }
    >
      <div className="divide-y divide-line">
        <Section title="Appearance">
          <Segmented<ThemeSetting>
            value={theme}
            onChange={(t) => {
              setThemeSetting(t);
              setTheme(t);
            }}
            options={[
              { value: 'system', label: <><MonitorIcon width={15} height={15} /> System</> },
              { value: 'light', label: <><SunIcon width={15} height={15} /> Light</> },
              { value: 'dark', label: <><MoonIcon width={15} height={15} /> Dark</> },
            ]}
          />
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
        </Section>
      </div>
    </Dialog>
  );
}
