/**
 * The rules behind recovery copies (lib/recovery.ts), kept pure so they can be tested: which
 * open files need a fresh copy, which copies can go, and which ones Home offers back.
 */

/** A copy as Rust lists it (recovery.rs). */
export interface RecoveryCopy {
  id: string;
  /** The file it's a copy of, if it had one. */
  path: string | null;
  name: string;
  /** When it was last written (ms). */
  at: number;
}

/** What a copy needs to know about an open document. */
export interface DocLike {
  id: string;
  dirty: boolean;
  pages: unknown;
  numbers?: unknown;
  watermark?: unknown;
  protection?: unknown;
}

/** Everything that changes what would be saved. Compared piece by piece, by identity. */
export const stampOf = (d: DocLike): unknown[] => [d.pages, d.numbers, d.watermark, d.protection];

const sameStamp = (a: unknown[] | undefined, b: unknown[]) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);

/** A copy's id: this run of DreamPDF, then the document. Letters, digits, - and _ only. */
export const copyId = (session: string, docId: string): string => `${session}-${docId}`.replace(/[^A-Za-z0-9_-]/g, '_');

/** Copies from an earlier run: those Home offers back. (This run's own are for its open files.) */
export const fromEarlier = (list: RecoveryCopy[], session: string): RecoveryCopy[] =>
  list.filter((c) => !c.id.startsWith(`${session}-`)).sort((a, b) => b.at - a.at);

export interface Kept {
  /** The copy's id. */
  id: string;
  /** What the document was when it was copied. */
  stamp: unknown[];
}

/** Changed files whose copy is missing or older than their changes. */
export function needCopy<D extends DocLike>(docs: D[], kept: Map<string, Kept>): D[] {
  return docs.filter((d) => d.dirty && !sameStamp(kept.get(d.id)?.stamp, stampOf(d)));
}

/** Copies whose file was saved, or closed (saved or not): their copy can go. */
export function noLongerNeeded(docs: DocLike[], kept: Map<string, Kept>): string[] {
  const open = new Map(docs.map((d) => [d.id, d]));
  return [...kept.keys()].filter((id) => !open.get(id)?.dirty);
}

/** "2 minutes ago", "yesterday at 14:05": when a copy was last kept. */
export function whenKept(at: number, now: number, locale?: string): string {
  const min = Math.round((now - at) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const time = new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return `today at ${time}`;
  if (day(at) === day(now - 86400000)) return `yesterday at ${time}`;
  return `${new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} at ${time}`;
}
