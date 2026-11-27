import { useEffect } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { closeFiles, exportSelected, pickAndOpen, printActive, reopenClosed, save, saveCopy } from '../actions';
import { findStep, openFind } from '../components/FindBar';
import { gridMotion } from '../components/gridMotion';
import { actionTargets, getActiveDoc, useStore } from '../store';
import { isTauri } from './fileAccess';
import { removePages } from './pageActions';
import { copyPages } from './pageClipboard';
import { IS_PHONE } from './phone';
import { prefs } from './prefs';
import { comboOf, isFree, isTyping, matches, pressesControl, type ShortcutId } from './shortcuts';
import { TOOLS, toolContext } from './tools';

/** These mean the same while typing, as in other apps. */
const WHILE_TYPING: ShortcutId[] = [
  'save', 'saveCopy', 'print', 'closeFile', 'reopenFile', 'nextFile', 'prevFile', 'home', 'goToPage', 'toggleView', 'filesPanel', 'settings', 'shortcuts',
];
/** Does this combo write or edit text in a field? (Shift+/ does, F1 doesn't.) */
const writes = (combo: string) => !/^(Ctrl|Alt)\+/.test(combo) && !/^(Shift\+)?F\d+$/.test(combo);

/** F11: the whole screen for DreamPDF (no title bar), F11 again to leave. */
async function toggleFullscreen() {
  if (isTauri()) {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  } else if (document.fullscreenElement) {
    await document.exitFullscreen();
  } else {
    await document.documentElement.requestFullscreen();
  }
}

/** The next or previous file, in tab order; from Home, the file that was showing. */
function stepFile(by: 1 | -1) {
  const { docs, activeId, place, activate, backToFile } = useStore.getState();
  const i = docs.findIndex((d) => d.id === activeId);
  if (i < 0) {
    if (docs[0]) activate(docs[0].id);
  } else if (place === 'home') backToFile();
  else activate(docs[(i + by + docs.length) % docs.length]!.id);
}

/** Put the keyboard in the page box; in Pages that opens the reader first. */
function focusPageBox(tries = 20) {
  const box = document.querySelector<HTMLInputElement>('[aria-label="Page number"]');
  if (box) return box.focus();
  const doc = getActiveDoc();
  if (!doc?.pages.length || !tries) return;
  if (doc.view !== 'read') useStore.getState().setView('read');
  setTimeout(() => focusPageBox(tries - 1), 16);
}

async function reopen() {
  if (!(await reopenClosed())) useStore.getState().toast('info', 'There is no closed file to open again');
}

/** App-wide shortcuts. The reader handles its own navigation, zoom and tool keys, the page grid its arrows. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const c = comboOf(e);
      if (!c || e.defaultPrevented || pressesControl(e)) return;
      const is = (id: ShortcutId) => matches(c, id);
      const run = (fn: () => unknown) => {
        e.preventDefault();
        fn();
      };
      /** For what shouldn't happen again and again while its key is held. */
      const once = (fn: () => unknown) => run(() => !e.repeat && fn());
      if (is('fullscreen')) return once(toggleFullscreen);
      // Finding works from anywhere, including the find bar itself.
      if (!IS_PHONE && !s.dialog && !s.busy && !s.drag && (is('find') || is('findNext') || is('findPrev'))) {
        return run(() => (is('find') ? openFind() : findStep(is('findNext') ? 1 : -1)));
      }
      if (isTyping(e.target)) {
        // Saving still works while typing in a text box.
        const inTextBox = e.target instanceof Element && !!e.target.closest('[data-mark-ui]');
        const ok = IS_PHONE ? inTextBox && (is('save') || is('saveCopy') || is('print')) : !writes(c) && WHILE_TYPING.some(is);
        if (!ok) return;
      }
      if (s.dialog || s.busy || s.drag) return;
      const doc = getActiveDoc();
      const reading = doc?.view === 'read';

      if (!IS_PHONE) {
        const n = /^Alt\+([1-9])$/.exec(c)?.[1];
        if (n && isFree(c, 'global')) {
          const to = n === '9' ? s.docs.at(-1) : s.docs[Number(n) - 1];
          return run(() => to && s.activate(to.id));
        }
        if (is('closeFile')) return once(() => doc && closeFiles([doc.id]));
        if (is('reopenFile')) return once(reopen);
        if (is('nextFile')) return run(() => stepFile(1));
        if (is('prevFile')) return run(() => stepFile(-1));
        if (is('home')) return run(s.goHome);
        if (is('settings')) return run(() => s.setDialog('settings'));
        if (is('filesPanel'))
          return once(() => {
            if (prefs.get('fileTabs') === 'side') return s.setSidebarOpen(!s.sidebarOpen);
            if (doc?.view === 'read') s.setRailOpen(!s.railOpen);
            else s.setPreviewOpen(!s.previewOpen);
          });
        if (is('goToPage')) return run(focusPageBox);
        if ((c === 'Ctrl+C' || c === 'Ctrl+X') && isFree(c, 'global')) {
          // Selected text is the browser's to copy.
          const pages = actionTargets(s);
          if (document.getSelection()?.isCollapsed !== false && !s.markSel && pages.size) once(() => copyPages(pages, c === 'Ctrl+X'));
          return;
        }
      }

      if (is('saveCopy')) run(() => saveCopy());
      else if (is('save')) run(() => save());
      else if (is('print')) run(() => printActive());
      else if (is('shortcuts')) run(() => s.setDialog('shortcuts'));
      else if (is('toggleView') && doc?.pages.length) {
        // The reader opens at the (first) selected page, else where you last were.
        const i = doc.pages.findIndex((p) => s.selected.has(p.id));
        once(() => (reading ? s.setView('pages') : s.setView('read', i >= 0 ? i : undefined)));
      } else if (is('undo')) run(s.undo);
      else if (is('redo')) run(s.redo);
      else if (is('open')) run(() => pickAndOpen());
      // Page actions: the selection, else the previewed page, or in Read the page being read.
      else if (is('insertPages')) run(() => doc && TOOLS.insertPages.run());
      else if (is('deletePages')) once(() => removePages(toolContext().targets));
      else if (is('exportSelected')) once(() => doc?.pages.length && (s.selected.size ? exportSelected() : TOOLS.extract.run()));
      else if (is('rotateRight')) run(TOOLS.rotateRight.run);
      else if (is('rotateLeft')) run(TOOLS.rotateLeft.run);
      else if (reading) return; // the reader handles the rest
      else {
        const targets = actionTargets(s);
        if (is('selectAll')) run(s.selectAll);
        else if (is('duplicate') && targets.size) run(() => s.duplicate(targets));
        else if (is('delete') && targets.size) run(() => removePages(targets));
        else if (is('clearSelection')) s.clearSelection();
        else if (is('thumbsBigger')) run(() => s.stepThumbSize(1));
        else if (is('thumbsSmaller')) run(() => s.stepThumbSize(-1));
      }
    };
    const held = (e: KeyboardEvent) => (gridMotion.instant = e.repeat);
    const released = () => (gridMotion.instant = false);
    window.addEventListener('keydown', held, true);
    window.addEventListener('keyup', released, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', held, true);
      window.removeEventListener('keyup', released, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
