import type { Doc } from '../store';
import type { Question } from './confirm';

/** What saving one file came to. */
export type SaveResult = 'saved' | 'cancelled' | { error: string };

/** Why the question is asked. */
export type Leaving = 'close' | 'quit' | 'update';

export type UnsavedAnswer = 'save' | 'discard';

type Named = Pick<Doc, 'name' | 'path' | 'pages' | 'dirty'>;

/** The files whose changes would be lost, in tab order. */
export const unsavedOf = <T extends Named>(docs: T[]): T[] => docs.filter((d) => d.dirty);

/** A PDF needs a page, so there would be nothing to write. */
export const canSave = (d: Named) => d.pages.length > 0;

const LISTED = 6;
const listed = (docs: Named[]) => {
  const more = docs.length - LISTED;
  return [...docs.slice(0, LISTED).map((d) => `•  ${d.name}`), ...(more > 0 ? [`and ${more} more`] : [])].join('\n\n');
};

const BEFORE: Record<Leaving, string> = { close: '', quit: ' before quitting', update: ' before updating' };
const AFTER: Record<Leaving, string> = { close: '', quit: ' DreamPDF then quits.', update: ' DreamPDF then closes to install the update.' };

/** The one question about files with unsaved changes, or null when there is nothing to ask. */
export function unsavedQuestion(docs: Named[], leaving: Leaving): Question<UnsavedAnswer> | null {
  const [only, ...rest] = docs;
  if (!only) return null;
  const discard = { id: 'discard' as const, label: "Don't save", danger: true };
  if (rest.length) {
    return {
      title: `Save your changes to ${docs.length} files${BEFORE[leaving]}?`,
      body: `${listed(docs)}\n\nChanges you don't save are lost.${AFTER[leaving]}`,
      choices: [{ id: 'save', label: 'Save all' }, discard],
    };
  }
  if (!canSave(only)) {
    return {
      title: `"${only.name}" has no pages left`,
      body: `A PDF needs at least one page, so there is nothing to save.${only.path ? ' The file on your computer stays as it was.' : ''}${AFTER[leaving]}`,
      choices: [discard],
    };
  }
  return {
    title: `Save your changes to "${only.name}"${BEFORE[leaving]}?`,
    body: `${only.path ? 'Saving replaces the file with your changes.' : "It isn't saved anywhere yet, so you choose where to keep it."} Changes you don't save are lost.${AFTER[leaving]}`,
    choices: [{ id: 'save', label: 'Save' }, discard],
  };
}

/** What to say about a file that stays open because it wasn't saved. */
export function staysOpen(doc: Named, result: SaveResult): string {
  if (!canSave(doc)) return `"${doc.name}" is still open: it has no pages left, so it can't be saved.`;
  if (typeof result === 'object') return `"${doc.name}" couldn't be saved, so it's still open: ${result.error}`;
  return `"${doc.name}" is still open, because it wasn't saved.`;
}
