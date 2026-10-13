# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

DreamPDF: a personal, fully offline PDF toolbox (merge, split by ranges, extract, delete, reorder, rotate, insert pages from another PDF, images as pages, page numbers, reading with pen/highlighter/line marks, printing). Windows desktop first, Android later; possibly open source. Files must never leave the device. The approved plan is at `C:\Users\agraw\.claude\plans\alright-give-me-a-velvet-horizon.md` (outside the repo).

Layout: `packages/engine` (PDF logic, pure TS) and `apps/desktop` (React + Vite + Tailwind v4 + Zustand UI, wrapped by Tauri 2 in `apps/desktop/src-tauri`).

## Commands

npm workspaces monorepo (Node 24). Rust lives in `~/.cargo/bin`; in Git Bash run `export PATH="$HOME/.cargo/bin:$PATH"` first if `cargo` isn't found.

- Install: `npm install` (root)
- Engine tests: `npm test` (root); single test from `packages/engine`: `npx vitest run src/engine.test.ts -t "merges two documents"`
- Typecheck: `npm run typecheck` in `packages/engine` or `apps/desktop`
- UI in a browser (no Rust needed): `npm run dev -w @dreampdf/desktop` → http://localhost:1420 (also `.claude/launch.json` entry `desktop-web`). If Vite complains about outdated/missing deps after a package change, delete `node_modules/.vite` and restart.
- Native app (from `apps/desktop`): `npx tauri dev`. If the Vite server is already running on 1420, use `npx tauri dev --config '{"build":{"beforeDevCommand":""}}'`
- Release (from `apps/desktop`): `npx tauri build` → `src-tauri/target/release/dreampdf.exe` + NSIS installer in `src-tauri/target/release/bundle/nsis/`. The user runs a copy at `%LOCALAPPDATA%\Programs\DreamPDF\DreamPDF.exe` (Desktop shortcut points there); it can't be replaced while running.

There is no build step for the engine: its `package.json` points `main`/`types` at `src/index.ts`, and Vite compiles it directly. In the desktop package it is a workspace dep (`"@dreampdf/engine": "*"`); `npm install @dreampdf/engine` would hit the public registry and fail.

## Architecture

**A document is an ordered list of page references, not a mutated PDF.** A `PageRef` is `{id, sourceId, pageIndex, rotation, annotations?}` pointing into a map of loaded `Source`s (PDF bytes). Every feature is an operation on that list, and `exportPdf(sources, pages, options)` in `packages/engine/src/export.ts` is the only place a PDF is written:

- merge / insert = concatenate or splice `pagesOfSource(...)`; delete / extract / split = filter or slice; reorder = `movePages`; rotate = change `rotation`
- images: the app converts each image to a one-page PDF at load time (`imageToPdf`), so every source the app holds is a PDF. The original image bytes are kept in the store (`images`) so changing the image-fit setting rebuilds those sources in place (`applyImageFit`, plus `invalidateSource` to drop pdf.js caches). The engine still supports `kind: 'image'` sources.
- marks (pen / highlighter / line): `PageRef.annotations`, stored in the source page's PDF user space (y up, before /Rotate), drawn onto the copied page by `exportPdf` (highlighter = 40% opacity + multiply blend). Because they live on the ref, they survive rotate/reorder/undo and are carried into merges.
- page numbers are a per-document setting (`Doc.numbers`, a `PageNumberOptions`: template, start, style decimal/roman/alpha, pad, font, bold, colour, `mirror` for book layout). They are stamped by `exportPdf` and drawn live over thumbnails, the reader and the preview by `NumberOverlay` (`components/Annotations.tsx`), which mirrors the engine's `drawVisibleText` placement (`pageNumberText` / `pageNumberPosition` are shared). Split/extract outputs are renumbered from their own first page.
- the list operations in `workspace.ts` are pure. `clonePages` copies refs (new ids) when pages move between documents.

App model (`apps/desktop/src/store.ts`): `docs: Doc[]` = open tabs, each with its own `pages`, undo history (`past`/`future` page-list snapshots), `dirty` flag, `view` (`pages` grid or `read`) and, for files, `path`. `kind: 'file'` is one opened file; `kind: 'merge'` is assembled from several (Merge tool, Images to PDF) and is the only kind that shows the per-source colour strip. All page operations act on the active doc through the store's `commit`; `insert` also selects and reveals the inserted pages. Sources are never removed from the store's map (closing a tab doesn't free them), which keeps undo snapshots and merged docs valid.

Original source bytes are never modified in memory. Save (Ctrl+S) on a doc with a `path` overwrites that file (confirmed once per doc); "Save a copy" (Ctrl+Shift+S) writes a new file and re-points the doc to it.

**`packages/engine` must stay platform-neutral** (no Tauri, filesystem, DOM-only or React imports) because the Android app will reuse it. Everything platform-specific about files is behind `FileAccess` in `apps/desktop/src/lib/fileAccess.ts`, with a Tauri implementation (our Rust commands) and a browser implementation (file input + downloads), picked at runtime by `isTauri()`. Android will add another implementation; the engine never sees paths.

Desktop app flow: `actions.ts` connects the store, `FileAccess`, `lib/sources.ts` (detects PDF/PNG/JPEG by magic bytes; other images are re-encoded to PNG via canvas, then wrapped as PDF) and `exportPdf`. Opening files = new tabs (`openFiles`); dropping files on a page in the grid inserts them (`insertFiles`).

Page grid (`components/PageGrid.tsx`, `components/pageDrag.ts`): a CSS grid of fixed-width columns (`thumbSize + 12`) centred as a block. page dragging is custom and pointer-based, not dnd-kit, so the picked-up page stays faded in place, nothing reflows during the drag, and an insertion line shows the target (`insertionIndexAt` groups card rects into rows). Hovering a sidebar tab (`[data-doc-id]`) for 550 ms opens that doc; dropping into another doc *copies* (`clonePages`). Drag state lives in the store (`drag`) so the sidebar and the floating `DragGhost` can react. Reorders/inserts animate via FLIP (`useReflowAnimation`, Web Animations API). dnd-kit is only used for the Merge dialog's file list.

Switching views (`lib/viewTransition.ts`): `store.setView` calls `noteTransition` first (while the old view is still mounted), then `ViewPane` in `App.tsx` calls `playViewEnter` from a layout effect: grid → reader grows out of the opened card; reader → grid centres the page's card and zooms out onto it, and that page gets a short `glow-ring` (`glowId`, not a selection). Don't add a smooth `scrollIntoView` for that page: it would measure the scaled container mid-animation. The reader zoom-in waits for `readerReady()` (pages laid out, 400 ms cap) and pages show the grid's cached thumbnail (`peekThumbnail`) until their canvas renders. Each doc's grid scroll (`gridPlaces`) and reader spot (`readerPlaces`: top page + fraction, so zoom-proof) are remembered, so switching views or tabs returns to the same place; the reader restores its spot only when reopened on the page it was on. `PreviewSlot` appears instantly (no slide) on view switches so the grid is at its final width before the transition measures it. Ctrl+wheel in the grid resizes thumbnails anchored at the pointer (`useCtrlWheelThumbZoom`).

Layout: header on `bg-canvas` (same colour as the native title bar, set via the `set_titlebar` command / DWM caption colour), then three rounded cards: Sidebar (Files / Bookmarks tabs; file tabs show first-page thumbnail, colour strip, pages and size), main (DocToolbar, grid or reader on `bg-sunken`, StatusBar with page size / file size / state), and `PreviewPanel` (pages view only; selected page preview, page actions, page + file info incl. pdf.js metadata). The preview panel is toggled from the header (persisted), resizable from its left edge like the files panel (drag far right to hide; width persisted) and auto-hides below 1100 px; the files panel below 900 px. File tabs keep their buttons (more, close) as a hover overlay so names get the full width; bookmarking is in the tab's right-click / more menu, and removing a bookmark asks first. Extract and split outputs open as new tabs after saving (`write_file_unique` allowlists what it writes). F11 toggles full screen.

Bookmarks (`src-tauri/src/bookmarks.rs`): bookmarking copies the file (same name, " (2)" on clashes) into `<app data>/Bookmarks/` and records `{original, stored}` in `<app data>/bookmarks.json` (written via temp file + rename). The list is loaded lazily on the first bookmark command, not in `setup`, and the old paths-only format is migrated. A BOM is tolerated; an unreadable list is copied to `bookmarks.json.bad` instead of being overwritten. Opening a bookmark (`bookmark_open`) uses the original while it exists (refreshing the copy if the original is newer), else the saved copy. Removing a bookmark deletes only the copy inside the Bookmarks folder. `fileAccess.bookmarks` is absent in the browser build. To test natively without touching the user's install, build with `--config '{"identifier":"com.dreampdf.bmtest"}'` (separate data dir and single-instance lock); debug builds log to `%LOCALAPPDATA%\<identifier>\logs`.

Reader (`components/ReadView.tsx`): pages render only once every page size is known. A `pending` page index is re-aligned to the top on every layout change until the user scrolls or zooms; that is what makes double-click → read land exactly on the page. Fit modes: store `fit` = `'width' | 'page' | null` (Ctrl+2 / Ctrl+0 / manual; Ctrl+1 = 100%). Space toggles Pages ⇄ Read. Ctrl+wheel zoom is anchored at the cursor (non-passive wheel listener; anchor = page + fraction, restored in a layout effect); ←/→ jump pages, ↑/↓ scroll 56 px. Each page renders its own pdf.js canvas only while near the viewport (IntersectionObserver), re-rendered debounced after zoom. Marks are an SVG per page whose group uses the PDF→viewport matrix from `lib/geometry.ts` (a re-implementation of pdf.js PageViewport, which pdf.js doesn't export; verified identical against `page.getViewport`). `readerApi` exposes goTo / zoomTo / fit to the toolbar and status bar. `lib/thumbnails.ts` renders grid thumbnails with pdf.js lazily (3 concurrent, width-bucketed, cached as object URLs).

Tauri specifics (`src-tauri/src/lib.rs`):
- **Closing the window only hides it** (`CloseRequested` → `prevent_close` + `hide`), so documents stay in memory. A tray icon reopens it; tray "Quit" emits `quit-requested`, the UI confirms unsaved changes and calls `quit_app`. `tauri-plugin-single-instance` (registered first) makes a second launch / "Open with" re-show the window and queue its files (`files-pending` event → `take_pending_files`).
- **All file I/O goes through our own commands** (no fs plugin): `pick_files` / `save_dialog` / `pick_folder` (native dialogs), `read_file`, `write_file` (raw body, path in the `x-path` header, temp file + rename) and `write_file_unique` (split output, never overwrites). They only touch an allowlist: paths the user picked, saved to, dropped, or launched with, plus files inside picked folders. Keep it that way.
- `dragDropEnabled: true`: Explorer drops arrive as native events. Rust allowlists dropped paths and emits `files-dropped` `{files, x, y}` (physical px); the UI uses `onDragDropEvent` enter/over/leave for the overlay and insertion line. HTML5 file-drop handlers remain only for the browser dev build.
- WebView lock-down at startup: the default context menu and browser accelerator keys (F5, Ctrl+R, Ctrl+P, ...) are disabled via WebView2 settings; the UI also cancels `contextmenu`.
- Printing: the UI exports the doc, renders its pages to images in `#print-root` (shown only under `@media print`, kept until the next print because the dialog renders asynchronously), then `print_system` calls WebView2 `ShowPrintUI` with the SYSTEM dialog kind.
- The "Open with DreamPDF" file association and the CSP live in `tauri.conf.json` (`worker-src blob:` and `img-src blob:` are needed by pdf.js and thumbnails).
- The theme setting also calls `getCurrentWindow().setTheme()` so the native title bar follows it (needs `core:window:allow-set-theme`).

UI styling rules:
- Use the semantic colour tokens from `src/index.css` (`bg-canvas`, `bg-panel`, `bg-sunken`, `bg-elevated`, `bg-tile`, `border-line`, `text-ink`, `text-ink-muted`, `text-ink-faint`, `bg-hover`, ...), not raw `zinc-*`/`white`. They switch with the `dark` class (dark = navy). If you change `--canvas`, change the title-bar colours in `lib/theme.ts` too. Accent is `accent-*` (blue). Tool icons are colour-coded (rotate sky, delete rose, numbers violet, split amber, extract emerald, insert sky, images pink).
- Motion: use the `anim-fade` / `anim-pop` / `anim-menu` / `anim-rise` / `anim-in` classes and `--ease-out` from `index.css`; reduced-motion users get none.
- `TopBar` and `DocToolbar` are size containers: labels hide with `@max-[...]:` variants and the Save button is `shrink-0`. Check any new toolbar item at a 640 px window width (the window's `minWidth`).
- The files panel (document tabs) is resizable (width persisted in localStorage); dragging it below 120 px collapses it, and `useAutoSidebar` closes it when the window crosses below 900 px.

Dev/testing aids:
- In dev, `src/dev.ts` exposes `window.__dreampdf` (`loadSamples()`, `openFiles`, `insertFiles`, `startMerge`, `useStore`, `PDFDocument`) for driving the UI from the browser console or browser tools. To test exports without writing files, replace `fileAccess.saveFile`/`saveMany` (imported from `/src/lib/fileAccess.ts`) with functions that capture the bytes. After hot reloads, import the exact module URL the app uses (it has a `?t=` suffix; find it via `performance.getEntriesByType('resource')`), otherwise you patch a different module instance.
- pdf.js rendering, CSS transitions and `img.decode()` pause while the browser preview pane is hidden; take a screenshot to make it paint. With viewport emulation, click tools may mis-scale coordinates; prefer dispatching events from JS.
- `apps/desktop/.testfiles/` (git-ignored) holds the user's real sample PDFs (scanned lab notebooks; `EDC_Lab_all_exp 2.pdf` already contains printed page numbers). Fetch them in dev at `/.testfiles/<name>`.

Gotchas:
- React bubbles events from portals through the *component* tree. Anything portaled from inside the page grid (e.g. the context menu) must stop pointer events, or the grid's rubber-band handler clears the selection and captures the pointer, eating the click.
- Anything driven by fast pointer events (reader strokes, sidebar resize, page drag) must keep live values in a ref, not only in state, or the release handler reads a stale value. Don't unmount the element holding pointer capture mid-drag.
- Uses `@cantoo/pdf-lib` (maintained fork of pdf-lib), not `pdf-lib`. It cannot decrypt, so encrypted PDFs throw a clear `ExportError` when loaded.
- `exportPdf` copies each source's needed pages in one `copyPages` call (to avoid duplicating shared fonts/images), and re-copies only when the same page appears more than once. Verified on real files: split outputs match the original file sizes.
- Page numbers are positioned in *visible* space and mapped back through the page's `/Rotate` (`drawVisibleText`). `engine.test.ts` verifies this with pdf.js's viewport transform; if you change placement, keep that test.
- pdf.js transfers the buffer it is given to its worker; always pass `bytes.slice()`. pdf.js 6 documents are destroyed via `doc.loadingTask.destroy()`.
- In this Windows environment, shell heredocs and inline `node -e` scripts mangle backticks, `$` and apostrophes; use the Write/Edit tools for source and Markdown files.
