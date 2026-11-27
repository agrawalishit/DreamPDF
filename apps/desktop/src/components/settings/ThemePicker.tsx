import { useRef, type KeyboardEvent } from 'react';
import { THEMES, type ThemeName, type ThemeSetting } from '../../lib/theme';
import { MonitorIcon } from '../icons';
import { cx } from '../ui';

export const LIGHT_THEMES: ThemeSetting[] = ['light', 'warm', 'mint', 'lavender', 'rose'];
export const DARK_THEMES: ThemeSetting[] = ['blue', 'dark', 'midnight', 'forest', 'ember', 'ocean', 'plum', 'wine', 'slate', 'olive'];

export const themeName = (t: ThemeSetting) => (t === 'system' ? 'Match Windows' : THEMES[t].label);

/** Colours for the little previews (mirrors index.css). */
const SWATCH: Record<ThemeName, { canvas: string; panel: string; tile: string; line: string; accent: string }> = {
  blue: {
    canvas: '#0b1120',
    panel: '#111a2c',
    tile: '#1d2a47',
    line: '#aab6cc',
    accent: '#2f6fed',
  },
  light: {
    canvas: '#e6ebf3',
    panel: '#ffffff',
    tile: '#e8edf5',
    line: '#5c687d',
    accent: '#2f6fed',
  },
  dark: {
    canvas: '#0e0f11',
    panel: '#18191c',
    tile: '#292a2f',
    line: '#b4b6bd',
    accent: '#2f6fed',
  },
  warm: {
    canvas: '#efe3d5',
    panel: '#fffaf4',
    tile: '#f1e5d7',
    line: '#775c4c',
    accent: '#e8630f',
  },
  mint: {
    canvas: '#dcebe5',
    panel: '#fbfefd',
    tile: '#e2efe9',
    line: '#4f6b64',
    accent: '#0f8a7e',
  },
  lavender: {
    canvas: '#e6e3f4',
    panel: '#fdfcff',
    tile: '#ebe8f6',
    line: '#655f88',
    accent: '#7247d6',
  },
  rose: {
    canvas: '#f3e1e6',
    panel: '#fffbfc',
    tile: '#f6e7eb',
    line: '#80596a',
    accent: '#c92a72',
  },
  midnight: {
    canvas: '#000000',
    panel: '#0b0b0d',
    tile: '#1d1d21',
    line: '#b9bac1',
    accent: '#7c4fe0',
  },
  forest: {
    canvas: '#0a1310',
    panel: '#101c18',
    tile: '#1c3029',
    line: '#a6bcb2',
    accent: '#13866a',
  },
  ember: {
    canvas: '#120d0a',
    panel: '#1d1613',
    tile: '#31261f',
    line: '#c4b2a6',
    accent: '#c2570f',
  },
  ocean: {
    canvas: '#071417',
    panel: '#0d1f24',
    tile: '#193339',
    line: '#a3bfc5',
    accent: '#0e7f93',
  },
  plum: {
    canvas: '#140c17',
    panel: '#1f1423',
    tile: '#34233b',
    line: '#c2aec8',
    accent: '#a82fa0',
  },
  wine: {
    canvas: '#160a0d',
    panel: '#221116',
    tile: '#381e26',
    line: '#c9abb3',
    accent: '#b83240',
  },
  slate: {
    canvas: '#11151b',
    panel: '#1a2029',
    tile: '#2c3542',
    line: '#b0b9c6',
    accent: '#2f75a8',
  },
  olive: {
    canvas: '#0f110a',
    panel: '#191c11',
    tile: '#2b3022',
    line: '#b7bca3',
    accent: '#4f7a1d',
  },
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

export function ThemeCard({ t, on, onPick, tabIndex }: { t: ThemeSetting; on: boolean; onPick(t: ThemeSetting): void; tabIndex?: number }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={tabIndex}
      onClick={() => onPick(t)}
      className={cx(
        'flex flex-col items-center gap-1.5 rounded-lg p-1.5 pb-2 ring-1 transition-[box-shadow,background-color] duration-fast',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500',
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
        {t === 'system' && <MonitorIcon width={14} height={14} />}
        {t === 'system' ? 'System' : THEMES[t].label}
      </span>
    </button>
  );
}

export function ThemeGroup({
  title,
  themes,
  theme,
  onPick,
  roving,
}: {
  title: string;
  themes: ThemeSetting[];
  theme: ThemeSetting;
  onPick(t: ThemeSetting): void;
  /** One Tab stop for the whole picker (the PC): only the chosen theme takes the focus. */
  roving?: boolean;
}) {
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold text-ink-muted">{title}</h4>
      <div className="grid grid-cols-5 gap-2">
        {themes.map((t) => (
          <ThemeCard key={t} t={t} on={theme === t} onPick={onPick} tabIndex={roving ? (theme === t ? 0 : -1) : undefined} />
        ))}
      </div>
    </div>
  );
}

const ALL: ThemeSetting[] = ['system', ...LIGHT_THEMES, ...DARK_THEMES];

/** The PC's theme picker: Match Windows, then light and dark ones. Arrow keys choose, one Tab stop. */
export function ThemePicker({ theme, onPick }: { theme: ThemeSetting; onPick(t: ThemeSetting): void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const i = ALL.indexOf(theme);
    // Left and right step; up and down jump a row of five (System sits above the first light one).
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 5, ArrowUp: -5 } as Record<string, number>)[e.key];
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ALL.length - 1;
    else if (step === undefined) return;
    else next = i === 0 && step === 5 ? 1 : i + step;
    e.preventDefault();
    e.stopPropagation();
    next = Math.max(0, Math.min(ALL.length - 1, next));
    onPick(ALL[next]!);
    // The cards are in the same order as ALL.
    wrap.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div ref={wrap} role="radiogroup" aria-label="Theme" onKeyDown={onKeyDown} className="space-y-3">
      <div className="grid grid-cols-5 items-center gap-2">
        <ThemeCard t="system" on={theme === 'system'} onPick={onPick} tabIndex={theme === 'system' ? 0 : -1} />
        <p className="col-span-4 pl-1 text-xs leading-relaxed text-ink-muted">
          <strong className="block font-medium text-ink">Match Windows</strong>
          Uses Blue when Windows is in dark mode and White in light mode.
        </p>
      </div>
      <ThemeGroup title="Light" themes={LIGHT_THEMES} theme={theme} onPick={onPick} roving />
      <ThemeGroup title="Dark" themes={DARK_THEMES} theme={theme} onPick={onPick} roving />
    </div>
  );
}
