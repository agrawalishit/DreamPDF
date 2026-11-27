import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { startOcr } from './lib/ocr';
import { startUpdateChecks } from './lib/updates';
import { trackRecentFiles } from './lib/recent';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { exportSelected, insertFiles, mergeFiles, openFiles, pickAndOpen, printActive, quitApp, save, saveCopy } from './actions';
import { pasteClipboard } from './lib/paste';
import { playViewEnter } from './lib/viewTransition';
import { comboOf, matches, pressesControl } from './lib/shortcuts';
import { fileAccess, isTauri, readBrowserFiles, type OpenedFile } from './lib/fileAccess';
import { actionTargets, getActiveDoc, useActiveDoc, useStore } from './store';
import { DocToolbar } from './components/DocToolbar';
import { FindBar, findStep, openFind } from './components/FindBar';
import { CompressDialog } from './components/CompressDialog';
import { ImagesToPdfDialog, PdfToImagesDialog } from './components/ConvertDialogs';
import { CropDialog } from './components/CropDialog';
import { EnhanceDialog } from './components/EnhanceDialog';
import { InsertDialog } from './components/InsertDialog';
import { MergeDialog } from './components/MergeDialog';
import { DragGhost, PageGrid } from './components/PageGrid';
import { PageNumbersDialog } from './components/PageNumbersDialog';
import { SplitDropPreview, SplitView } from './components/SplitView';
import { WatermarkDialog } from './components/WatermarkDialog';
import { PasswordPrompt } from './components/PasswordPrompt';
import { QuestionWindow } from './components/parts/QuestionWindow';
import { TooltipLayer } from './components/parts/Tooltip';
import { LockDialog, UnlockDialog } from './components/SecurityDialogs';
import { insertionIndexAt } from './components/pageDrag';
import { ReadView } from './components/ReadView';
import { TextMarkup } from './components/TextMarkup';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { SplitDialog } from './components/SplitDialog';
import { PreviewSlot } from './components/PreviewPanel';
import { RailSlot } from './components/PageRail';
import { TopBar } from './components/TopBar';
import { BusyOverlay, DefaultAppPrompt, DropOverlay, SelectionBar, StatusBar, Toasts } from './components/Overlays';
import { HomeScreen } from './components/HomeScreen';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { PhoneApp } from './components/phone/PhoneApp';
import { IS_PHONE, useBackLayer } from './lib/phone';

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

/** Where dropped files go: next to the page under the pointer, else null (open as new tabs). */
function dropIndexAt(x: number, y: number): number | null {
  const doc = getActiveDoc();
  if (!doc || doc.view !== 'pages') return null;
  const el = document.elementFromPoint(x, y);
  if (!el?.closest('[data-page-id]')) return null;
  return insertionIndexAt(x, y);
}

/** Ctrl+V and the Win+V clipboard list, wherever focus is (text fields paste as usual). */
function usePaste() {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const s = useStore.getState();
      if (isTyping(e.target) || s.dialog || s.busy || s.drag || !e.clipboardData) return;
      const handled = pasteClipboard(e.clipboardData);
      if (handled) e.preventDefault();
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
}

/** App-wide shortcuts. The reader handles its own navigation/zoom keys. */
function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const c = comboOf(e);
      if (!c || pressesControl(e)) return;
      const is = (id: Parameters<typeof matches>[1]) => matches(c, id);
      if (is('fullscreen')) {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      // Finding works from anywhere, including the find bar itself.
      if (!IS_PHONE && !s.dialog && !s.busy && !s.drag && (is('find') || is('findNext') || is('findPrev'))) {
        e.preventDefault();
        if (is('find')) openFind();
        else findStep(is('findNext') ? 1 : -1);
        return;
      }
      // Saving still works while typing in a text box.
      const inTextBox = e.target instanceof Element && !!e.target.closest('[data-mark-ui]');
      if ((isTyping(e.target) && !(inTextBox && (is('save') || is('saveCopy') || is('print')))) || s.dialog || s.busy || s.drag) return;
      const doc = getActiveDoc();
      const reading = doc?.view === 'read';
      // Selection, else the page in the preview panel.
      const targets = actionTargets(s);
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };

      if (is('undo')) run(s.undo);
      else if (is('redo')) run(s.redo);
      else if (is('open')) run(() => pickAndOpen());
      else if (is('saveCopy')) run(() => saveCopy());
      else if (is('save')) run(() => save());
      else if (is('print')) run(() => printActive());
      else if (is('exportSelected')) run(() => exportSelected());
      else if (is('shortcuts')) run(() => s.setDialog('shortcuts'));
      else if (reading) return; // the reader handles the rest (incl. going back to pages)
      else if (is('toggleView') && doc && doc.pages.length) {
        // Open the reader at the (first) selected page, else where you last were.
        const i = doc.pages.findIndex((p) => s.selected.has(p.id));
        run(() => s.setView('read', i >= 0 ? i : undefined));
      } else if (is('selectAll')) run(s.selectAll);
      else if (is('duplicate') && targets.size) run(() => s.duplicate(targets));
      else if (is('rotateRight') && targets.size) run(() => s.rotate(targets, 90));
      else if (is('rotateLeft') && targets.size) run(() => s.rotate(targets, -90));
      else if (is('delete') && targets.size) run(() => s.remove(targets));
      else if (is('clearSelection')) s.clearSelection();
      else if (is('thumbsBigger')) run(() => s.stepThumbSize(1));
      else if (is('thumbsSmaller')) run(() => s.stepThumbSize(-1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** The user's own preview-panel choice (the auto-collapse doesn't overwrite it). */
const previewWanted = () => {
  try {
    return localStorage.getItem('dreampdf.previewOpen') !== '0';
  } catch {
    return true;
  }
};

/** The user's own reader pages-panel choice. */
const railWanted = () => {
  try {
    return localStorage.getItem('dreampdf.railOpen') !== '0';
  } catch {
    return true;
  }
};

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

const anyDirty = () => useStore.getState().docs.some((d) => d.dirty);

/** Desktop: tray quit, second launches, native file drops. Browser: warn before leaving. */
function useNativeIntegration(launched: () => void) {
  useEffect(() => {
    if (!isTauri()) {
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        if (anyDirty()) e.preventDefault();
      };
      window.addEventListener('beforeunload', onBeforeUnload);
      return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }

    const unlisteners: Promise<() => void>[] = [];
    // Opened with files (Explorer, "Open with"): they go straight to the file, and Home isn't
    // drawn meanwhile. Asking which files is quick; reading them is what takes time.
    const loadPending = async () => {
      const s = useStore.getState();
      try {
        const list = await fileAccess.launchFiles();
        if (list.length) {
          s.setBusy(list.length === 1 ? `Opening ${list[0]!.name}…` : `Opening ${list.length} files…`);
          await openFiles(await fileAccess.readOpened(list));
        }
      } catch (e) {
        s.setBusy(null);
        s.toast('error', String(e));
      } finally {
        launched();
      }
    };
    loadPending();

    // A second launch ("Open with", the shortcut) hands files to this window.
    unlisteners.push(listen('files-pending', loadPending));

    // Explorer's "Merge with DreamPDF" starts DreamPDF once per selected file; collect the
    // files for a moment, then merge them into one document (sorted by name).
    let mergeTimer = 0;
    const scheduleMerge = () => {
      window.clearTimeout(mergeTimer);
      mergeTimer = window.setTimeout(async () => {
        try {
          const list = await invoke<OpenedFile[]>('take_merge_files');
          if (list.length) await mergeFiles(await fileAccess.readOpened(list));
        } catch (e) {
          useStore.getState().toast('error', String(e));
        }
      }, 700);
    };
    scheduleMerge();
    unlisteners.push(listen('merge-pending', scheduleMerge));

    // Tray → Quit: the only way (besides Task Manager) to really close DreamPDF.
    unlisteners.push(listen('quit-requested', () => quitApp()));

    // Files dragged in from Explorer: show where they'd land, then insert or open them.
    unlisteners.push(
      getCurrentWebview().onDragDropEvent((event) => {
        const s = useStore.getState();
        const p = event.payload;
        if (p.type === 'enter' || p.type === 'over') {
          const dpr = window.devicePixelRatio || 1;
          s.setFileDrag(true, dropIndexAt(p.position.x / dpr, p.position.y / dpr));
        } else if (p.type === 'leave') {
          s.setFileDrag(false, null);
        }
      }),
    );
    unlisteners.push(
      listen<{ files: OpenedFile[]; x: number; y: number }>('files-dropped', async ({ payload }) => {
        const s = useStore.getState();
        const dpr = window.devicePixelRatio || 1;
        const at = dropIndexAt(payload.x / dpr, payload.y / dpr);
        s.setFileDrag(false, null);
        try {
          const files = await fileAccess.readOpened(payload.files);
          if (at !== null) await insertFiles(files, at);
          else await openFiles(files);
        } catch (e) {
          s.toast('error', String(e));
        }
      }),
    );

    return () => unlisteners.forEach((u) => u.then((fn) => fn()));
  }, []);
}

/**
 * Collapse the side panels when the window gets narrow, restore them when it widens
 * again: files panel at 900 px, preview panel at 1100 px.
 */
function useAutoSidebar() {
  useEffect(() => {
    const width = () => document.documentElement.clientWidth;
    let wide = width() >= 900;
    let roomy = width() >= 1100;
    const onResize = () => {
      // Only act when crossing a breakpoint, so a manual toggle sticks otherwise.
      if (width() >= 900 !== wide) {
        wide = !wide;
        useStore.getState().setSidebarOpen(wide);
        useStore.setState({ railOpen: wide && railWanted() });
      }
      if (width() >= 1100 !== roomy) {
        roomy = !roomy;
        useStore.setState({ previewOpen: roomy && previewWanted() });
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
}

/** Only DreamPDF's own right-click menus: no browser "Save as / Refresh / Print". */
function useNoBrowserContextMenu() {
  useEffect(() => {
    const block = (e: MouseEvent) => {
      if (!isTyping(e.target)) e.preventDefault();
    };
    window.addEventListener('contextmenu', block);
    return () => window.removeEventListener('contextmenu', block);
  }, []);
}

/**
 * A touchpad pinch reaches the page as Ctrl+wheel (WebView2 sends it there as long as its
 * pinch setting stays at the default). Outside the reader and page grid, which zoom on it,
 * cancel it so the whole app never zooms like a web page.
 */
function useNoPageZoom() {
  useEffect(() => {
    const block = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('wheel', block, { passive: false });
    return () => window.removeEventListener('wheel', block);
  }, []);
}

/** One view (grid or reader); zooms in/out of the page card when switching between them. */
function ViewPane({ view, children }: { view: 'pages' | 'read'; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) playViewEnter(ref.current, view);
  }, [view]);
  return (
    <div ref={ref} className="relative h-full">
      {children}
    </div>
  );
}

export function App() {
  const doc = useActiveDoc();
  const split = useStore((s) => !!s.split);
  const previewOpen = useStore((s) => s.previewOpen);
  const railOpen = useStore((s) => s.railOpen);
  const dialog = useStore((s) => s.dialog);
  const nativeFileDrag = useStore((s) => s.fileDragging);
  const [htmlDragging, setHtmlDragging] = useState(false);
  const dragDepth = useRef(0);
  const dragging = htmlDragging || nativeFileDrag;

  useShortcuts();
  usePaste();
  useEffect(startUpdateChecks, []);
  useEffect(startOcr, []);
  useEffect(() => (IS_PHONE ? undefined : trackRecentFiles()), []); // the phone starts its own
  useAutoSidebar();
  useNoBrowserContextMenu();
  useNoPageZoom();
  // Opened with files: nothing is drawn in the main area until it's known which (a few ms), so Home doesn't flash.
  const [launching, setLaunching] = useState(isTauri());
  useNativeIntegration(() => setLaunching(false));
  const hasDocs = useStore((s) => s.docs.length > 0);

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');

  // The phone's back button closes a tool window.
  useBackLayer(!!dialog, () => useStore.getState().setDialog(null));

  const dialogs = (
    <>
      {dialog === 'split' && <SplitDialog />}
      {dialog === 'extract' && <SplitDialog extract />}
      {dialog === 'pageNumbers' && <PageNumbersDialog />}
      {dialog === 'watermark' && <WatermarkDialog />}
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'merge' && <MergeDialog />}
      {dialog === 'insert' && <InsertDialog />}
      {dialog === 'compress' && <CompressDialog />}
      {dialog === 'lock' && <LockDialog />}
      {dialog === 'unlock' && <UnlockDialog />}
      {dialog === 'toImages' && <PdfToImagesDialog />}
      {dialog === 'imagesToPdf' && <ImagesToPdfDialog />}
      {dialog === 'crop' && <CropDialog />}
      {dialog === 'enhance' && <EnhanceDialog />}
      <PasswordPrompt />
      <DragGhost />
      <BusyOverlay />
      <Toasts />
      <QuestionWindow />
      <TooltipLayer />
    </>
  );

  if (IS_PHONE) {
    return (
      <>
        <PhoneApp />
        {dialogs}
      </>
    );
  }

  return (
    <div
      className="flex h-full flex-col bg-canvas text-ink"
      // Browser fallback only; the desktop app gets native drag-drop events.
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current++;
        setHtmlDragging(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setHtmlDragging(false);
      }}
      onDragOver={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={async (e) => {
        dragDepth.current = 0;
        setHtmlDragging(false);
        if (!isFileDrag(e)) return;
        e.preventDefault();
        await openFiles(await readBrowserFiles([...e.dataTransfer.files]));
      }}
      onDropCapture={() => {
        dragDepth.current = 0;
        setHtmlDragging(false);
      }}
    >
      <TopBar />
      <div className="flex min-h-0 flex-1 px-2 pb-2">
        {hasDocs && <Sidebar />}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-card">
          {doc && <DocToolbar doc={doc} />}
          <div data-split-drop className="relative min-h-0 flex-1 overflow-hidden bg-sunken">
            {!doc ? (
              launching ? null : <HomeScreen dragging={dragging} />
            ) : split ? (
              <SplitView />
            ) : doc.view === 'read' && doc.pages.length > 0 ? (
              <ViewPane key={`read-${doc.id}`} view="read">
                <ReadView doc={doc} />
              </ViewPane>
            ) : (
              <ViewPane key={`pages-${doc.id}`} view="pages">
                <PageGrid />
                <SelectionBar />
              </ViewPane>
            )}
            {doc && <FindBar doc={doc} />}
            <TextMarkup />
            {doc && dragging && <DropOverlay />}
            <SplitDropPreview />
          </div>
          {doc && <StatusBar />}
        </main>
        <PreviewSlot show={!!doc && doc.view === 'pages' && previewOpen} view={doc?.view} />
        <RailSlot show={!!doc && doc.view === 'read' && doc.pages.length > 0 && railOpen} view={doc?.view} />
      </div>

      {dialogs}
      <DefaultAppPrompt />
    </div>
  );
}
