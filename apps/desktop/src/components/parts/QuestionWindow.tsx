import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuestions, type OpenQuestion } from '../../lib/confirm';
import { IS_PHONE, useBackLayer } from '../../lib/phone';
import { Button, cx } from '../ui';
import { useFocusInside, useLayer } from './layers';
import { SPEED } from './motion';
import { useLeave } from './useLeave';

/** The question waiting for an answer (`ask` in lib/confirm.ts), one at a time. Mounted once. */
export function QuestionWindow() {
  const q = useQuestions((s) => s.queue[0]);
  return q ? createPortal(<Window key={q.key} q={q} />, document.body) : null;
}

function Window({ q }: { q: OpenQuestion }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const cancel = () => q.answer(null);
  // What Enter does: the main choice, or Cancel when that one loses something.
  const safe = q.choices.find((c) => !c.danger)?.id ?? '';

  useLeave(backdrop, 'fade', { key: 'question', ms: SPEED.mid });
  useLayer(true, cancel, panel);
  useBackLayer(true, cancel);
  useFocusInside(panel, () => panel.current?.querySelector<HTMLElement>('[data-safe]'));

  useEffect(() => {
    if (IS_PHONE) return;
    const app = document.getElementById('root');
    if (app) app.inert = true;
    // Nothing behind the question hears a key or a paste (a focused button still acts on Enter and Space).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') return; // layers.ts
      e.stopImmediatePropagation();
      const inside = panel.current?.contains(document.activeElement);
      const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const step = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0;
      if (step) {
        e.preventDefault();
        buttons.at(i < 0 ? (step > 0 ? 0 : -1) : (i + step) % buttons.length)?.focus();
      } else if ((e.key === 'Enter' || e.key === ' ') && inside && i >= 0) {
        // Held down since before the question came: not an answer.
        if (e.repeat) e.preventDefault();
      } else {
        e.preventDefault();
        if (e.key === 'Enter' && !e.repeat) panel.current?.querySelector<HTMLButtonElement>('[data-safe]')?.click();
      }
    };
    const block = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('paste', block, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('paste', block, true);
      // Another question may already be up.
      if (app && useQuestions.getState().queue.length === 0) app.inert = false;
    };
  }, []);

  const button = (id: string, label: string, i: number) => {
    const c = q.choices[i];
    return (
      <Button
        key={id}
        {...((c ? c.id === safe : !safe) && { 'data-safe': '' })}
        variant={c?.danger ? 'danger' : i === 0 ? 'primary' : 'outline'}
        className={cx(
          'min-w-20 focus:outline-2 focus:outline-offset-2 focus:outline-accent-500',
          IS_PHONE && 'h-11 w-full',
          c?.danger && 'bg-elevated ring-1 ring-line-strong ring-inset',
        )}
        onClick={() => q.answer(c ? c.id : null)}
      >
        {label}
      </Button>
    );
  };
  const buttons = [...q.choices.map((c, i) => button(c.id, c.label, i)), button('cancel', q.cancel ?? 'Cancel', -1)];

  return (
    <div
      ref={backdrop}
      // A press outside doesn't answer: the click that led here may still be going on.
      className="anim-fade fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) e.preventDefault(); // keeps the focus on its button
      }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="question-title"
        aria-describedby={q.body ? 'question-body' : undefined}
        tabIndex={-1}
        data-leave="pop"
        className="anim-pop flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-line bg-elevated shadow-2xl shadow-black/30 outline-none"
      >
        <div className="min-h-0 overflow-y-auto px-5 pt-4 pb-5">
          <h2 id="question-title" className="text-[15px] leading-snug font-semibold wrap-anywhere text-ink">
            {q.title}
          </h2>
          {q.body && (
            <div id="question-body" className="mt-2 space-y-2 text-[13px] leading-relaxed wrap-anywhere text-ink-muted">
              {q.body.split('\n\n').map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          )}
        </div>
        <div className={cx('flex justify-end gap-2 border-t border-line bg-panel px-5 py-3', IS_PHONE ? 'flex-col' : 'flex-wrap')}>{buttons}</div>
      </div>
    </div>
  );
}
