import { useEffect, useState } from 'react';
import { IS_PHONE } from '../lib/phone';
import { useHaptics } from '../lib/haptics';
import { useTrim } from '../lib/trim';
import { selectionBarOn, setSelectionBar } from '../lib/textMarkup';
import { getVersion } from '@tauri-apps/api/app';
import type { ImageFit } from '@dreampdf/engine';
import { THEMES, getThemeSetting, setThemeSetting, type ThemeName, type ThemeSetting } from '../lib/theme';
import { applyImageFit } from '../actions';
import { DEFAULT_APP_STEPS, openDefaultAppsSettings, useIsDefaultApp } from '../lib/defaultApp';
import { isTauri } from '../lib/fileAccess';
import { autoCheckOn, checkForUpdate, installUpdate, setAutoCheck } from '../lib/updates';
import { useStore } from '../store';
import { KeyboardIcon, MonitorIcon } from './icons';
import { Button, Dialog, MarginPicker, cx } from './ui';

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

const LIGHT_THEMES: ThemeSetting[] = ['light', 'warm', 'mint', 'lavender', 'rose'];
const DARK_THEMES: ThemeSetting[] = ['blue', 'dark', 'midnight', 'forest', 'ember', 'ocean', 'plum', 'wine', 'slate', 'olive'];

/** Colours for the little previews (mirrors index.css). */
const SWATCH: Record<ThemeName, { canvas: string; panel: string; tile: string; line: string; accent: string }> = {
  blue: { canvas: '#0b1120', panel: '#111a2c', tile: '#1d2a47', line: '#aab6cc', accent: '#2f6fed' },
  light: { canvas: '#e6ebf3', panel: '#ffffff', tile: '#e8edf5', line: '#5c687d', accent: '#2f6fed' },
  dark: { canvas: '#0e0f11', panel: '#18191c', tile: '#292a2f', line: '#b4b6bd', accent: '#2f6fed' },
  warm: { canvas: '#efe3d5', panel: '#fffaf4', tile: '#f1e5d7', line: '#775c4c', accent: '#e8630f' },
  mint: { canvas: '#dcebe5', panel: '#fbfefd', tile: '#e2efe9', line: '#4f6b64', accent: '#0f8a7e' },
  lavender: { canvas: '#e6e3f4', panel: '#fdfcff', tile: '#ebe8f6', line: '#655f88', accent: '#7247d6' },
  rose: { canvas: '#f3e1e6', panel: '#fffbfc', tile: '#f6e7eb', line: '#80596a', accent: '#c92a72' },
  midnight: { canvas: '#000000', panel: '#0b0b0d', tile: '#1d1d21', line: '#b9bac1', accent: '#7c4fe0' },
  forest: { canvas: '#0a1310', panel: '#101c18', tile: '#1c3029', line: '#a6bcb2', accent: '#13866a' },
  ember: { canvas: '#120d0a', panel: '#1d1613', tile: '#31261f', line: '#c4b2a6', accent: '#c2570f' },
  ocean: { canvas: '#071417', panel: '#0d1f24', tile: '#193339', line: '#a3bfc5', accent: '#0e7f93' },
  plum: { canvas: '#140c17', panel: '#1f1423', tile: '#34233b', line: '#c2aec8', accent: '#a82fa0' },
  wine: { canvas: '#160a0d', panel: '#221116', tile: '#381e26', line: '#c9abb3', accent: '#b83240' },
  slate: { canvas: '#11151b', panel: '#1a2029', tile: '#2c3542', line: '#b0b9c6', accent: '#2f75a8' },
  olive: { canvas: '#0f110a', panel: '#191c11', tile: '#2b3022', line: '#b7bca3', accent: '#4f7a1d' },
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

function ThemeCard({ t, on, onPick }: { t: ThemeSetting; on: boolean; onPick(t: ThemeSetting): void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={() => onPick(t)}
      className={cx(
        'flex flex-col items-center gap-1.5 rounded-lg p-1.5 pb-2 ring-1 transition-[box-shadow,background-color] duration-150',
        on ? 'bg-accent-500/12 ring-2 ring-accent-500' : 'ring-line hover:bg-hover hover:ring-line-strong',
      )}
    >
      {t === 'system' ? (
        <span className="relative block h-12 w-full overflow-hidden rounded-md ring-1 ring-black/10">
          <span className="absolute inset-0 [clip-path:polygon(0_0,100%_0,0_100%)]">
            <ThemeSwatch name="light" />
          </span>
          <span className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
            <ThemeSwatch name="blue" />
          </span>
        </span>
      ) : (
        <span className="block h-12 w-full overflow-hidden rounded-md ring-1 ring-black/10">
          <ThemeSwatch name={t} />
        </span>
      )}
      <span className={cx('flex items-center gap-1 text-xs', on ? 'font-semibold text-ink' : 'text-ink-muted')}>
        {t === 'system' && <MonitorIcon width={12} height={12} />}
        {t === 'system' ? 'System' : THEMES[t].label}
      </span>
    </button>
  );
}

function ThemeGroup({ title, themes, theme, onPick }: { title: string; themes: ThemeSetting[]; theme: ThemeSetting; onPick(t: ThemeSetting): void }) {
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold text-ink-muted">{title}</h4>
      <div className="grid grid-cols-5 gap-2">
        {themes.map((t) => (
          <ThemeCard key={t} t={t} on={theme === t} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

/** Whether DreamPDF opens PDFs, and the way to make it so. */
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

/** PC only: the bar over selected text (some people find such bars in the way). */
function SelectionBarSection() {
  const [on, setOn] = useState(selectionBarOn);
  return (
    <Section title="Reading">
      <button
        role="switch"
        aria-checked={on}
        className="flex w-full items-center gap-3 rounded-lg border border-line p-3 text-left hover:bg-hover"
        onClick={() => {
          setSelectionBar(!on);
          setOn(!on);
        }}
      >
        <span className="flex-1">
          <span className="block text-[13px] font-medium text-ink">Highlight bar</span>
          <span className="block text-xs text-ink-muted">Shows colours, underline and strike out over text you select. Without it, use the highlighter or its shortcuts.</span>
        </span>
        <span className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-accent-600' : 'bg-tile')}>
          <span className={cx('absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-[left]', on ? 'left-6' : 'left-1')} />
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

function DefaultAppSection() {
  const isDefault = useIsDefaultApp();
  const toast = useStore((s) => s.toast);
  if (isDefault === null) return null;
  return (
    <Section title="Default PDF app">
      {isDefault ? (
        <p className="text-xs text-ink-muted">DreamPDF opens your PDF files.</p>
      ) : (
        <>
          <Button
            variant="outline"
            onClick={() => openDefaultAppsSettings().catch((e) => toast('error', String(e)))}
          >
            Make DreamPDF the default
          </Button>
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">Opens Windows Settings. {DEFAULT_APP_STEPS}</p>
        </>
      )}
    </Section>
  );
}

/** The version, a manual check, and whether to check by itself. */
function UpdatesSection() {
  const update = useStore((s) => s.update);
  const [version, setVersion] = useState('');
  const [auto, setAuto] = useState(autoCheckOn);
  const [status, setStatus] = useState<'idle' | 'checking' | 'latest' | 'failed'>('idle');
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  const checkNow = async () => {
    setStatus('checking');
    try {
      setStatus((await checkForUpdate()) ? 'idle' : 'latest');
    } catch {
      setStatus('failed');
    }
  };
  const said = { idle: '', checking: 'Checking…', latest: 'You have the latest version.', failed: "Couldn't reach GitHub. Are you online?" }[status];
  return (
    <Section title="Updates">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-ink-muted">Version {version}</span>
        {update ? (
          <Button variant="primary" onClick={() => installUpdate()}>
            Update to {update.version}
          </Button>
        ) : (
          <Button variant="outline" disabled={status === 'checking'} onClick={checkNow}>
            Check for updates
          </Button>
        )}
        {said && <span className="text-xs text-ink-muted">{said}</span>}
      </div>
      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
        <input
          type="checkbox"
          className="accent-accent-600"
          checked={auto}
          onChange={(e) => {
            setAuto(e.target.checked);
            setAutoCheck(e.target.checked);
          }}
        />
        Check for new versions automatically. Only the check goes online; your files never do.
      </label>
    </Section>
  );
}

export function SettingsDialog() {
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
    <Dialog
      title="Settings"
      onClose={close}
      footer={
        <>
          {/* A phone has no keyboard shortcuts. */}
          {!IS_PHONE && (
            <Button className="mr-auto" onClick={() => setDialog('shortcuts')}>
              <KeyboardIcon width={16} height={16} /> Keyboard shortcuts
            </Button>
          )}
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        </>
      }
    >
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
        {!IS_PHONE && <SelectionBarSection />}
        {IS_PHONE && <TrimSection />}
        {IS_PHONE && <HapticsSection />}
        {/* Windows-only settings. */}
        {isTauri() && !IS_PHONE && <DefaultAppSection />}
        {isTauri() && !IS_PHONE && <UpdatesSection />}
      </div>
    </Dialog>
  );
}
