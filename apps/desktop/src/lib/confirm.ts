import { ask as nativeAsk } from '@tauri-apps/plugin-dialog';
import { create } from 'zustand';
import { isTauri } from './fileAccess';
import { IS_PHONE } from './phone';

export interface Choice<T extends string = string> {
  id: T;
  /** What will happen: "Save", "Don't save". Never "OK" or "Yes". */
  label: string;
  /** Loses something: shown in red, and Enter never chooses it by itself. */
  danger?: boolean;
}

export interface Question<T extends string = string> {
  title: string;
  /** Plain text; an empty line starts a new paragraph. */
  body?: string;
  /** The main one first. Cancel is always there too, last. */
  choices: Choice<T>[];
  cancel?: string;
}

export interface OpenQuestion extends Question {
  key: number;
  answer(id: string | null): void;
}

/** Questions waiting for an answer; the first is on screen (components/parts/QuestionWindow.tsx). */
export const useQuestions = create<{ queue: OpenQuestion[] }>(() => ({ queue: [] }));

let nextKey = 1;

/** Ask, and wait for the choice. Null: cancelled. Questions asked meanwhile wait their turn. */
export function ask<T extends string>(q: Question<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const key = nextKey++;
    const answer = (id: string | null) => {
      // Once only: a second press lands while the window is already going.
      if (!useQuestions.getState().queue.some((o) => o.key === key)) return;
      useQuestions.setState((s) => ({ queue: s.queue.filter((o) => o.key !== key) }));
      resolve(id as T | null);
    };
    useQuestions.setState((s) => ({ queue: [...s.queue, { ...q, key, answer }] }));
  });
}

/** The question itself as the title, what leads up to it and follows as the body. */
export function splitMessage(message: string): { title: string; body?: string } {
  const [first = '', ...rest] = message.split('\n\n');
  const m = /^(.*[.!])\s+([A-Z][^"]*\?)$/s.exec(first);
  const body = [...(m ? [m[1]!] : []), ...rest].join('\n\n');
  return { title: m ? m[2]! : first, body: body || undefined };
}

/** A yes/no question: true if `okLabel` was pressed. `danger` when yes loses something. */
export async function confirmAction(message: string, okLabel = 'OK', { danger = false } = {}): Promise<boolean> {
  if (IS_PHONE) {
    if (isTauri()) return nativeAsk(message, { title: 'DreamPDF', kind: 'warning', okLabel, cancelLabel: 'Cancel' });
    return window.confirm(message);
  }
  return (await ask({ ...splitMessage(message), choices: [{ id: 'ok', label: okLabel, danger }] })) === 'ok';
}
