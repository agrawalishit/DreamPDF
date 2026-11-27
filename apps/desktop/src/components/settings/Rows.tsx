import { createContext, useContext, useId, type ReactNode } from 'react';
import { PREF_INFO, prefs, usePref, type PrefId, type PrefInfo } from '../../lib/prefs';
import { markMatches } from '../../lib/settingsSearch';
import { DEFAULT_APP_STEPS, openDefaultAppsSettings, useIsDefaultApp } from '../../lib/defaultApp';
import { isTauri } from '../../lib/fileAccess';
import { useStore } from '../../store';
import { CheckIcon } from '../icons';
import { Switch } from '../parts/Switch';
import { Button, MarginPicker, Segmented, cx } from '../ui';
import { ThemePicker, themeName } from './ThemePicker';

/** The words typed in the search box, for highlighting. */
export const SearchTerms = createContext<string[]>([]);

/** Text with what was searched for marked. */
export function Hl({ text }: { text: string }) {
  const terms = useContext(SearchTerms);
  if (!terms.length) return <>{text}</>;
  return (
    <>
      {markMatches(text, terms).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-[2px] bg-status/30 text-ink">
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/** The rows of a topic sit on one card, divided by lines. */
export function Card({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-line rounded-xl border border-line bg-panel">{children}</div>;
}

export function ResetButton({ to, onReset }: { to: string; onReset(): void }) {
  return (
    <Button variant="ghost" className="h-6 px-1.5 text-xs text-ink-muted" tip={`Back to ${to}`} onClick={onReset}>
      Reset
    </Button>
  );
}

/**
 * One row: the name (and a Reset once it's changed), a sentence of help, why it can't be
 * changed now, and the control at the right, or under it when it needs the width.
 */
export function Row({
  id,
  label,
  labelFor,
  help,
  why,
  reset,
  control,
  below,
}: {
  id: string;
  label: string;
  /** The control the name belongs to (clicking the name presses a switch). */
  labelFor?: string;
  help?: string;
  /** Why it's greyed out. */
  why?: string;
  reset?: ReactNode;
  control?: ReactNode;
  below?: ReactNode;
}) {
  const Name = labelFor ? 'label' : 'span';
  return (
    <div data-row={id} className="scroll-my-6 px-4 first:rounded-t-xl last:rounded-b-xl py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex min-h-6 items-center gap-1.5">
            <Name htmlFor={labelFor} className={cx('text-[13px] font-medium', why ? 'text-ink-faint' : 'text-ink')}>
              <Hl text={label} />
            </Name>
            {reset}
          </div>
          {help && (
            <p id={`${id}-help`} className="text-xs leading-relaxed text-ink-muted">
              <Hl text={help} />
            </p>
          )}
          {why && <p className="text-xs leading-relaxed text-ink-faint">{why}</p>}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {below && <div className="mt-3">{below}</div>}
    </div>
  );
}

const ONLY_INSTALLED = 'Only in the installed app.';

/** Why a setting can't be changed now, if it can't. */
function whyNot(id: PrefId, imageFit: string): string | undefined {
  if ((id === 'keepRunning' || id === 'autoUpdateCheck') && !isTauri()) return ONLY_INSTALLED;
  if (id === 'imageMargin' && imageFit !== 'a4') return 'Only for Fit to A4.';
}

/** How the default reads on a Reset button's hover text. */
function defaultName(info: PrefInfo): string {
  const value = prefs.standard(info.id);
  if (info.control === 'switch') return value ? 'on' : 'off';
  if (info.control === 'themes') return themeName(value as never);
  if (info.control === 'margin') return `${((value as number) / (72 / 2.54)).toFixed(2)} cm`;
  return info.choices?.find((c) => c.value === value)?.label ?? String(value);
}

/** A setting from `PREF_INFO`, drawn by the kind of choice it is. */
export function PrefRow({ id }: { id: PrefId }) {
  const info = PREF_INFO.find((i) => i.id === id) as PrefInfo;
  const value = usePref(id);
  const imageFit = usePref('imageFit');
  const control = useId();
  const why = whyNot(id, imageFit);
  const set = (v: unknown) => prefs.set(id, v as never);
  const reset = value !== prefs.standard(id) && !why ? <ResetButton to={defaultName(info)} onReset={() => prefs.reset(id)} /> : undefined;
  const common = { id, label: info.label, help: info.help, why, reset };

  switch (info.control) {
    case 'switch':
      return (
        <Row
          {...common}
          labelFor={control}
          control={<Switch id={control} checked={value as boolean} onChange={set} disabled={!!why} describedBy={info.help ? `${id}-help` : undefined} />}
        />
      );
    case 'picker': {
      const chosen = info.choices?.find((c) => c.value === value);
      return (
        <Row
          {...common}
          control={
            <Segmented
              label={info.label}
              value={value as string}
              onChange={set}
              options={(info.choices ?? []).map((c) => ({
                value: c.value as string,
                label: c.label,
                disabled: !!why,
              }))}
            />
          }
          below={chosen?.help && <p className="text-xs leading-relaxed text-ink-muted">{chosen.help}</p>}
        />
      );
    }
    case 'list':
      return (
        <Row
          {...common}
          below={
            <div role="radiogroup" aria-label={info.label} className="space-y-1">
              {(info.choices ?? []).map((c) => (
                <label key={String(c.value)} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
                  <input
                    type="radio"
                    name={id}
                    className="mt-0.5 accent-accent-600"
                    checked={value === c.value}
                    disabled={!!why}
                    onChange={() => set(c.value)}
                  />
                  <span>
                    <span className="block text-[13px] text-ink">{c.label}</span>
                    {c.help && <span className="block text-xs text-ink-muted">{c.help}</span>}
                  </span>
                </label>
              ))}
            </div>
          }
        />
      );
    case 'themes':
      return <Row {...common} below={<ThemePicker theme={value as never} onPick={set} />} />;
    case 'margin':
      return <Row {...common} below={<MarginPicker value={value as number} disabled={!!why} onChange={set} />} />;
  }
}

/** Whether DreamPDF opens PDFs, and the way to make it so (only Windows can set it). */
export function DefaultAppRow() {
  const isDefault = useIsDefaultApp();
  const toast = useStore((s) => s.toast);
  const help = 'Open PDF files with DreamPDF when you double-click them.';
  if (isDefault)
    return (
      <Row
        id="defaultApp"
        label="Default PDF app"
        help={help}
        control={
          <span className="flex items-center gap-1.5 text-xs text-ink-muted">
            <CheckIcon className="size-icon-md text-good" /> DreamPDF opens your PDFs
          </span>
        }
      />
    );
  return (
    <Row
      id="defaultApp"
      label="Default PDF app"
      help={isDefault === false ? `${help} Opens Windows Settings. ${DEFAULT_APP_STEPS}` : help}
      control={
        <Button variant="outline" disabled={isDefault === null} onClick={() => openDefaultAppsSettings().catch((e) => toast('error', String(e)))}>
          Make DreamPDF the default
        </Button>
      }
    />
  );
}
