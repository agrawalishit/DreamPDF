import { useState } from 'react';
import type { ImageFit } from '@dreampdf/engine';
import { THEMES, getThemeSetting, setThemeSetting, type ThemeName, type ThemeSetting } from '../lib/theme';
import { applyImageFit } from '../actions';
import { useStore } from '../store';
import { KeyboardIcon, MonitorIcon } from './icons';
import { Button, Dialog, cx } from './ui';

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

const THEME_CHOICES: ThemeSetting[] = ['system', 'light', 'warm', 'mint', 'blue', 'dark', 'midnight', 'forest'];

/** Colours for the little previews (mirrors index.css). */
const SWATCH: Record<ThemeName, { canvas: string; panel: string; tile: string; line: string; accent: string }> = {
  blue: { canvas: '#0b1120', panel: '#111a2c', tile: '#1d2a47', line: '#aab6cc', accent: '#2f6fed' },
  light: { canvas: '#e6ebf3', panel: '#ffffff', tile: '#e8edf5', line: '#5f6b80', accent: '#2f6fed' },
  dark: { canvas: '#0e0f11', panel: '#18191c', tile: '#292a2f', line: '#b4b6bd', accent: '#2f6fed' },
  warm: { canvas: '#efe3d5', panel: '#fffaf4', tile: '#f1e5d7', line: '#7e6352', accent: '#e8630f' },
  mint: { canvas: '#dcebe5', panel: '#fbfefd', tile: '#e2efe9', line: '#536f68', accent: '#0f8a7e' },
  midnight: { canvas: '#000000', panel: '#0b0b0d', tile: '#1d1d21', line: '#b9bac1', accent: '#7c4fe0' },
  forest: { canvas: '#0a1310', panel: '#101c18', tile: '#1c3029', line: '#a6bcb2', accent: '#13866a' },
};

/** A tiny mock window: backdrop, a side panel, a main card with a page and an accent button. */
function ThemeSwatch({ name }: { name: ThemeName }) {
  const c = SWATCH[name];
  return (
    <span className="flex h-full w-full gap-1 p-1.5" style={{ background: c.canvas }}>
      <span className="w-1/4 rounded-[3px] p-1" style={{ background: c.panel }}>
        <span className="mb-1 block h-1 rounded-full opacity-60" style={{ background: c.line }} />
        <span className="block h-1 w-2/3 rounded-full opacity-40" style={{ background: c.line }} />
      </span>
      <span className="flex flex-1 flex-col gap-1 rounded-[3px] p-1" style={{ background: c.panel }}>
        <span className="flex items-center justify-between">
          <span className="block h-1 w-1/3 rounded-full opacity-60" style={{ background: c.line }} />
          <span className="block h-1.5 w-3 rounded-sm" style={{ background: c.accent }} />
        </span>
        <span className="flex flex-1 gap-1 rounded-[2px] p-1" style={{ background: c.tile }}>
          <span className="block w-1/3 rounded-[1px] bg-white" />
          <span className="block w-1/3 rounded-[1px] bg-white" />
        </span>
      </span>
    </span>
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
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Theme">
            {THEME_CHOICES.map((t) => {
              const on = theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setThemeSetting(t);
                    setTheme(t);
                  }}
                  className={cx(
                    'flex flex-col items-center gap-1.5 rounded-lg p-1.5 pb-2 ring-1 transition-[box-shadow,background-color] duration-150',
                    on ? 'bg-accent-500/12 ring-2 ring-accent-500' : 'ring-line hover:bg-hover hover:ring-line-strong',
                  )}
                >
                  {t === 'system' ? (
                    <span className="relative block h-14 w-full overflow-hidden rounded-md ring-1 ring-black/10">
                      <span className="absolute inset-0 [clip-path:polygon(0_0,100%_0,0_100%)]">
                        <ThemeSwatch name="light" />
                      </span>
                      <span className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
                        <ThemeSwatch name="blue" />
                      </span>
                    </span>
                  ) : (
                    <span className="block h-14 w-full overflow-hidden rounded-md ring-1 ring-black/10">
                      <ThemeSwatch name={t} />
                    </span>
                  )}
                  <span className={cx('flex items-center gap-1 text-xs', on ? 'font-semibold text-ink' : 'text-ink-muted')}>
                    {t === 'system' && <MonitorIcon width={12} height={12} />}
                    {t === 'system' ? 'System' : THEMES[t].label}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-muted">System uses Blue when Windows is in dark mode and White in light mode.</p>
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
