import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { keyHint } from '../lib/shortcuts';
import { TONE, TOOL_SECTIONS, useToolContext, type Tool, type ToolContext } from '../lib/tools';
import { ChevronDownIcon, ToolsIcon } from './icons';
import { useFocusInside, useLayer } from './parts/layers';
import { placeMenu } from './parts/place';
import { useLeave } from './parts/useLeave';
import { Button, cx } from './ui';

/** At Home or with nothing open, only what needs no file: no wall of tools that can't run. */
function sectionsFor({ doc }: ToolContext) {
  if (doc) return TOOL_SECTIONS;
  return [{ title: '', tools: TOOL_SECTIONS.flatMap((s) => s.tools).filter((t) => t.needs === 'nothing') }];
}

function Row({ t, ctx, onRun }: { t: Tool; ctx: ToolContext; onRun: () => void }) {
  const why = t.reason(ctx);
  return (
    <button
      type="button"
      role="menuitem"
      data-tool-row
      tabIndex={-1}
      // Not `disabled`: the arrow keys still reach it, and the reason is read out.
      aria-disabled={!!why}
      onClick={() => !why && onRun()}
      className={cx('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none focus:bg-hover', why ? 'cursor-default' : 'active:bg-press')}
    >
      <span className={cx('grid size-8 shrink-0 place-items-center', TONE[t.group], why && 'opacity-45')}>
        <t.icon className="size-icon-lg" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx('flex items-center gap-2 text-[13px]', why ? 'text-ink-muted' : 'text-ink')}>
          <span className="truncate font-medium">{t.name}</span>
          {t.isOn?.(ctx) && (
            <span className="rounded-full bg-accent-500/14 px-1.5 text-xs font-semibold text-accent-700 dark:text-accent-300">On</span>
          )}
          {t.shortcut && <span className="ml-auto pl-2 text-xs text-ink-faint">{keyHint(t.shortcut)}</span>}
        </span>
        <span className="block truncate text-xs text-ink-muted">{why ?? t.hint(ctx)}</span>
      </span>
    </button>
  );
}

function ToolsPanel({ at, onClose, focusFirst }: { at: RefObject<HTMLButtonElement | null>; onClose: () => void; focusFirst: boolean }) {
  const ctx = useToolContext();
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeMenu> | null>(null);
  const rows = () => [...(panel.current?.querySelectorAll<HTMLElement>('[data-tool-row]') ?? [])];
  useLayer(true, onClose);
  useLeave(panel, 'menu', { key: 'tools' });
  useFocusInside(panel, () => (focusFirst ? rows()[0] : null));

  useLayoutEffect(() => {
    const el = panel.current!;
    const button = at.current!;
    setPlace(placeMenu(button.getBoundingClientRect(), { width: el.offsetWidth, height: el.scrollHeight + 2 }, 'end'));
    const onDown = (e: PointerEvent) => {
      if (!el.contains(e.target as Node) && !button.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [at, onClose]);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = rows();
    const now = document.activeElement as HTMLElement;
    const i = all.indexOf(now);
    let to: HTMLElement | undefined;
    if (e.key === 'ArrowDown') to = all[(i + 1) % all.length];
    else if (e.key === 'ArrowUp') to = all.at(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') to = all[0];
    else if (e.key === 'End') to = all.at(-1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // The nearest row of the other column.
      const side = e.key === 'ArrowRight' ? 1 : -1;
      const b = now.getBoundingClientRect();
      const far = (r: HTMLElement) => Math.abs(r.getBoundingClientRect().top - b.top);
      to = i < 0 ? all[0] : (all.filter((r) => (r.getBoundingClientRect().left - b.left) * side > 8).sort((x, y) => far(x) - far(y))[0] ?? now);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const letter = e.key.toLowerCase();
      to = [...all.slice(i + 1), ...all.slice(0, i + 1)].find((r) => r.textContent?.trim().toLowerCase().startsWith(letter)) ?? now;
    } else {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
  };

  // Two columns, each with its sections one under the other.
  const list = sectionsFor(ctx);
  const columns = list.length > 1 ? [list.slice(0, 2), list.slice(2)] : [list];
  const keep = (e: { stopPropagation(): void }) => e.stopPropagation();
  return createPortal(
    <div
      ref={panel}
      role="menu"
      aria-label="Tools"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={keep}
      onClick={keep}
      // The pointer and the arrow keys share one highlight: the focus.
      onPointerMove={(e) => {
        const to = (e.target as Element).closest<HTMLElement>('[data-tool-row]') ?? panel.current;
        if (to !== document.activeElement) to?.focus({ preventScroll: true });
      }}
      className="anim-menu fixed z-50 flex overflow-y-auto rounded-xl border border-line bg-elevated p-1.5 shadow-xl shadow-black/15 outline-none"
      style={
        {
          left: place?.left ?? 0,
          top: place?.top ?? 0,
          maxHeight: place?.maxHeight,
          maxWidth: 'calc(100vw - 16px)',
          '--origin': place?.origin,
        } as CSSProperties
      }
    >
      {columns.map((col, c) => (
        <div key={c} role="none" className={cx('w-[18rem] min-w-0', c > 0 && 'ml-1.5 border-l border-line pl-1.5')}>
          {col.map((s, n) => (
            <div key={s.title} role="group" aria-label={s.title || undefined} className={cx(n > 0 && 'mt-1.5 border-t border-line pt-1.5')}>
              {s.title && <div className="px-2.5 pt-1 pb-0.5 text-xs font-semibold text-ink-muted">{s.title}</div>}
              {s.tools.map((t) => (
                <Row
                  key={t.id}
                  t={t}
                  ctx={ctx}
                  onRun={() => {
                    onClose();
                    t.run();
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** The Tools button: everything that works on whole files. */
export function ToolsButton({ name }: { name: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<'mouse' | 'keyboard' | null>(null);
  const close = useCallback(() => setOpen(null), []);
  return (
    <>
      <Button
        ref={button}
        className="h-9"
        pressed={open ? true : undefined}
        aria-label="Tools"
        aria-haspopup="menu"
        aria-expanded={!!open}
        tip="Tools"
        more="Merge, split, compress, page numbers, passwords"
        onClick={(e) => setOpen(open ? null : e.detail === 0 ? 'keyboard' : 'mouse')}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || open) return;
          e.preventDefault();
          e.stopPropagation();
          setOpen('keyboard');
        }}
      >
        <ToolsIcon className="size-icon-lg" />
        <span className={name}>Tools</span>
        <ChevronDownIcon className="size-icon-sm -mr-0.5 text-ink-muted" />
      </Button>
      {open && <ToolsPanel at={button} onClose={close} focusFirst={open === 'keyboard'} />}
    </>
  );
}
