import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isTauri } from '../../lib/fileAccess';
import { TOPICS, prefs, type PrefId, type Topic } from '../../lib/prefs';
import { lastTopic, rememberTopic, useSettingsNav, type SettingsPlace } from '../../lib/settingsNav';
import { pcRows, searchRows, termsOf, type SettingsRow } from '../../lib/settingsSearch';
import { useKeymap } from '../../lib/shortcuts';
import { useStore } from '../../store';
import { BookIcon, HighlighterIcon, InfoIcon, KeyboardIcon, LockIcon, SaveIcon, SearchIcon, SettingsIcon, SunIcon, XIcon } from '../icons';
import { Button, Dialog, IconButton, cx, inputClass } from '../ui';
import { AboutTopic, LicenceRow, UpdatesRow, VersionRow } from './AboutTopic';
import { KeyboardTopic, ShortcutRow, TopicReset, cancelCapture, fixedRow, mouseRow, useKeyRecorder } from './KeyboardTopic';
import { Card, DefaultAppRow, PrefRow, SearchTerms } from './Rows';

const ICONS: Record<Topic, ReactNode> = {
  General: <SettingsIcon className="size-icon-md" />,
  Appearance: <SunIcon className="size-icon-md" />,
  Reading: <BookIcon className="size-icon-md" />,
  Marking: <HighlighterIcon className="size-icon-md" />,
  'Saving and images': <SaveIcon className="size-icon-md" />,
  Keyboard: <KeyboardIcon className="size-icon-md" />,
  'Privacy and updates': <LockIcon className="size-icon-md" />,
  About: <InfoIcon className="size-icon-md" />,
};

/** A line under a topic's name, only where it says something the rows don't. */
const INTRO: Partial<Record<Topic, string>> = {
  'Privacy and updates': 'DreamPDF works without the internet. Your files never leave this computer; only the check for new versions goes online.',
  Keyboard: 'Click a shortcut and press the new keys. Esc cancels.',
};

/** A row, drawn by what it is. */
function renderRow(row: SettingsRow) {
  switch (row.kind) {
    case 'pref':
      return <PrefRow key={row.id} id={row.id as PrefId} />;
    case 'action':
      return <DefaultAppRow key={row.id} />;
    case 'shortcut':
      return <ShortcutRow key={row.id} id={row.id.slice(4)} rowId={row.id} />;
    case 'fixed':
      return fixedRow(Number(row.id.slice(6)));
    case 'mouse':
      return mouseRow(Number(row.id.slice(6)));
    case 'about':
      return row.id === 'version' ? <VersionRow key={row.id} /> : row.id === 'updates' ? <UpdatesRow key={row.id} /> : <LicenceRow key={row.id} />;
  }
}

/** "Reset all" for a topic made of settings. */
function PrefTopicReset({ topic, rows }: { topic: Topic; rows: SettingsRow[] }) {
  const ids = rows.filter((r) => r.kind === 'pref').map((r) => r.id as PrefId);
  const values = useValuesOf(ids);
  if (!ids.length) return null;
  const any = ids.some((id, i) => values[i] !== prefs.standard(id));
  return (
    <TopicReset
      label="Reset all"
      any={any}
      why={`Everything in ${topic} is at its default`}
      question={`Put every setting in ${topic} back to its default?`}
      onReset={() => ids.forEach((id) => prefs.reset(id))}
    />
  );
}

/** The current values of some settings, re-rendering when any changes. */
function useValuesOf(ids: PrefId[]) {
  const [, bump] = useState(0);
  useEffect(() => prefs.subscribe(() => bump((n) => n + 1)), []);
  return ids.map((id) => prefs.get(id));
}

/** Brings a row into view and rings it once, for links into Settings. */
function ringRow(root: HTMLElement | null, id: string) {
  const el = root?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.remove('glow-ring');
  void el.offsetWidth; // start the ring again if it was just shown
  el.classList.add('glow-ring');
  setTimeout(() => el.classList.remove('glow-ring'), 2400);
}

/**
 * The PC's Settings window: topics down the left with a search box above them, one column of
 * rows on the right. Everything applies at once; changed rows can be reset one by one.
 */
export function SettingsWindow({ start }: { start?: Topic }) {
  const setDialog = useStore((s) => s.setDialog);
  const [topic, setTopic] = useState<Topic>(() => useSettingsNav.getState().request?.topic ?? start ?? lastTopic());
  const [ring, setRing] = useState<string | undefined>(() => useSettingsNav.getState().request?.row);
  const [query, setQuery] = useState('');
  const overrides = useKeymap((s) => s.overrides);
  const rows = useMemo(() => pcRows({ installed: isTauri(), overrides }), [overrides]);
  const terms = useMemo(() => termsOf(query), [query]);
  const found = useMemo(() => searchRows(rows, query), [rows, query]);
  const searching = terms.length > 0;
  const content = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useKeyRecorder();

  // A link into Settings while it's open; the one it opened with is taken now.
  useEffect(() => {
    useSettingsNav.setState({ request: null });
    return useSettingsNav.subscribe(({ request }) => {
      if (!request) return;
      useSettingsNav.setState({ request: null });
      go(request);
    });
  }, []);

  useEffect(() => rememberTopic(topic), [topic]);
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [topic, searching]);
  useLayoutEffect(() => {
    if (!ring) return;
    ringRow(content.current, ring);
    setRing(undefined);
  }, [ring]);

  const go = ({ topic: t, row }: SettingsPlace) => {
    cancelCapture();
    setQuery('');
    if (t) setTopic(t);
    setRing(row);
  };

  const close = () => {
    // Esc while a shortcut is listening for keys stops that instead.
    if (!cancelCapture()) setDialog(null);
  };

  // Up and down move through the topics (and show them), like a list.
  const onNavKey = (e: KeyboardEvent) => {
    const i = TOPICS.indexOf(topic);
    const next = {
      ArrowDown: i + 1,
      ArrowUp: i - 1,
      Home: 0,
      End: TOPICS.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const t = TOPICS[(next + TOPICS.length) % TOPICS.length]!;
    setQuery('');
    setTopic(t);
    nav.current?.querySelector<HTMLElement>(`[data-topic="${t}"]`)?.focus();
  };

  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && query) {
      // The first Esc empties the box, the next closes the window.
      e.preventDefault();
      e.stopPropagation();
      setQuery('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      content.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"]')?.focus();
    }
  };

  const topicRows = rows.filter((r) => r.topic === topic);
  const hits = new Set(found.map((g) => g.topic));

  return (
    <Dialog title="Settings" onClose={close} width="max-w-[1000px]">
      <div
        className="-mx-5 -mb-5 flex h-[min(680px,calc(94vh-64px))] border-t border-line"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            e.stopPropagation();
            search.current?.select();
          }
        }}
      >
        <div className="flex w-48 shrink-0 flex-col gap-3 border-r border-line bg-panel p-3 md:w-56">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-icon-sm -translate-y-1/2 text-ink-faint" />
            <input
              ref={search}
              autoFocus
              type="search"
              aria-label="Search settings"
              placeholder="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              className={cx(inputClass, 'pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden')}
            />
            {query && (
              <IconButton
                label="Clear search"
                shortcut="Esc"
                className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2 text-ink-muted"
                onClick={() => {
                  setQuery('');
                  search.current?.focus();
                }}
              >
                <XIcon className="size-icon-sm" />
              </IconButton>
            )}
          </div>
          <div ref={nav} role="tablist" aria-orientation="vertical" aria-label="Topics" onKeyDown={onNavKey} className="flex flex-col gap-0.5 overflow-y-auto">
            {TOPICS.map((t) => {
              const on = !searching && t === topic;
              const dim = searching && !hits.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  data-topic={t}
                  aria-selected={on}
                  tabIndex={t === topic ? 0 : -1}
                  onClick={() => {
                    setQuery('');
                    setTopic(t);
                  }}
                  className={cx(
                    'relative flex h-9 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors duration-fast',
                    'focus-visible:outline-2 focus-visible:outline-accent-500',
                    on ? 'bg-hover font-semibold text-ink' : dim ? 'text-ink-faint hover:bg-hover' : 'text-ink-muted hover:bg-hover hover:text-ink',
                  )}
                >
                  {on && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-accent-500" />}
                  <span className={cx('shrink-0', on && 'text-accent-700 dark:text-accent-300')}>{ICONS[t]}</span>
                  <span className="min-w-0 truncate">{t}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div ref={content} role="tabpanel" aria-label={searching ? 'Search results' : topic} className="min-w-0 flex-1 overflow-y-auto bg-elevated">
          <SearchTerms.Provider value={terms}>
            <div key={searching ? 'search' : topic} className="anim-fade mx-auto max-w-[720px] px-6 py-5">
              {searching ? (
                found.length ? (
                  found.map((g) => (
                    <section key={g.topic} className="mb-5">
                      <h3 className="mb-1.5 flex items-center gap-2 px-1 text-xs font-semibold text-ink-muted">
                        {ICONS[g.topic]}
                        {g.topic}
                      </h3>
                      <Card>{g.rows.map(renderRow)}</Card>
                    </section>
                  ))
                ) : (
                  <div className="flex flex-col items-center gap-3 pt-16 text-center">
                    <SearchIcon className="size-icon-lg text-ink-faint" />
                    <p className="text-[13px] text-ink">No settings match “{query.trim()}”.</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setQuery('');
                        search.current?.focus();
                      }}
                    >
                      Clear search
                    </Button>
                  </div>
                )
              ) : (
                <>
                  <h2 className="mb-1 px-1 text-[15px] font-semibold text-ink">{topic}</h2>
                  {INTRO[topic] && <p className="mb-3 px-1 text-xs leading-relaxed text-ink-muted">{INTRO[topic]}</p>}
                  <div className={cx(!INTRO[topic] && 'mt-3')}>
                    {topic === 'Keyboard' ? (
                      <KeyboardTopic />
                    ) : topic === 'About' ? (
                      <AboutTopic />
                    ) : (
                      <>
                        <Card>{topicRows.map(renderRow)}</Card>
                        <PrefTopicReset topic={topic} rows={topicRows} />
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </SearchTerms.Provider>
        </div>
      </div>
    </Dialog>
  );
}
