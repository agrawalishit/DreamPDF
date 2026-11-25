# Shortcuts

`lib/shortcuts.ts` is the only list; every one can be changed by the user. Keys are shown with `keyLabel` / `keyHint`, never typed into text.

**Use the standard key when one exists.** People bring these from other apps:

| Action | Keys |
|---|---|
| Open, save, save a copy, print, find | Ctrl+O, Ctrl+S, Ctrl+Shift+S, Ctrl+P, Ctrl+F |
| Next / previous match | F3 or Ctrl+G, with Shift to go back |
| Undo, redo, select all, copy, cut, paste | Ctrl+Z, Ctrl+Y, Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V |
| Close, next, previous, reopen file | Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+T |
| Zoom; fit page, actual size, fit width | Ctrl+plus, Ctrl+minus; Ctrl+0, Ctrl+1, Ctrl+2 |
| Previous / next page, first / last | Left / Right, Home / End |
| Go to page | Ctrl+Shift+N |
| Back / forward after a jump | Alt+Left / Alt+Right |
| Hand, select | H, V; hold Space to drag |
| Full screen, help, cancel, delete | F11, F1, Esc, Del |
| Insert, delete, extract pages | Ctrl+Shift+I, D, E |

Rules:

- One key means one thing in every view.
- Keys that lose something need a deliberate press: Del yes, Backspace no.
- Single letters only for reader tools, and never while typing.
- Esc always steps back one level: typing, then selection, then tool, then dialog.
- Never take Windows or WebView keys (Alt+F4, Ctrl+Alt+Del, Win+anything).
- Everything reachable by mouse is reachable by keyboard, with a visible focus ring.
