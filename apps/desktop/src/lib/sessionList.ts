/** The rules behind reopening the last files (lib/session.ts), pure so they can be tested. */

export interface LastFiles {
  /** Links (paths) of the open files, in tab order. */
  files: string[];
  /** The one being read, if any. */
  active: string | null;
}

/** What to note about the open documents: files with a link only (merged and new ones can't reopen). */
export function lastFilesOf<D extends { id: string }>(docs: D[], activeId: string | null, linkOf: (d: D) => string | undefined): LastFiles {
  const files: string[] = [];
  let active: string | null = null;
  for (const d of docs) {
    const link = linkOf(d);
    if (!link || files.includes(link)) continue;
    files.push(link);
    if (d.id === activeId) active = link;
  }
  return { files, active };
}

/** The order to open them in: tab order, with the active one last so it ends up in front. */
export function reopenOrder(last: LastFiles): string[] {
  const rest = last.files.filter((f) => f !== last.active);
  return last.active && last.files.includes(last.active) ? [...rest, last.active] : rest;
}

/** The noted list, from what was stored (anything odd counts as nothing). */
export function readLastFiles(text: string | null): LastFiles {
  try {
    const v = JSON.parse(text ?? '');
    const files = Array.isArray(v?.files) ? v.files.filter((f: unknown): f is string => typeof f === 'string' && f.length > 0) : [];
    return { files, active: typeof v?.active === 'string' && files.includes(v.active) ? v.active : null };
  } catch {
    return { files: [], active: null };
  }
}
