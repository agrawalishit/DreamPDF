import { getActiveDoc, useStore } from '../store';

/**
 * Delete pages of the active file, with a message that offers Undo. The message goes as soon as
 * the pages change in another way, because Undo would then take back something else.
 */
export function removePages(ids: Set<string>, did?: string) {
  const doc = getActiveDoc();
  const n = doc?.pages.filter((p) => ids.has(p.id)).length ?? 0;
  if (!doc || !n) return;
  useStore.getState().remove(ids);
  const pagesNow = () => useStore.getState().docs.find((d) => d.id === doc.id)?.pages;
  const after = pagesNow();
  const action = {
    label: 'Undo',
    run() {
      if (pagesNow() !== after) return;
      useStore.getState().activate(doc.id);
      useStore.getState().undo();
    },
  };
  useStore.getState().toast('info', did ?? `Deleted ${n} page${n === 1 ? '' : 's'}`, action);
  const stop = useStore.subscribe((s) => {
    const mine = s.toasts.find((t) => t.action === action);
    if (mine && pagesNow() === after) return;
    stop();
    if (mine) s.dismissToast(mine.id);
  });
}
