# Layout and placement (PC)

The map below is the agreed target (November 2026). Parts not built yet are marked *planned*; check the code, and move the marker when you build one.

## Principles

- **Reading comes first.** A file opens ready to read (*planned*; merged files and photos open in Pages).
- **Tools follow the view.** Page tools in Pages, marking tools in Read, file tools in one Tools menu (*planned*). Never show a tool that can't act here.
- **Act where the eyes are.** A bar appears at what was selected, text or pages, with only what matters at that moment. It leaves an 8 px gap, never covers the selection, doesn't take the focus, and goes when the selection goes.
- **One home per feature.** A toolbar place, plus right-click and a key, is the most anything gets. Two toolbar places is a bug.
- **Shared buttons stay put** across views: Open, undo, redo, find, print, save.
- **Danger stands apart.** Delete and the like sit at the end of a group with a gap, never beside something harmless. Red is for these only, always with a word or a clear icon.
- **One primary button per screen.** Filled accent; everything else is quiet.
- **Don't move what people know** without a reason they would agree with. Acrobat's redesign is the warning.
- **Never interrupt.** No pop-ups, sign-ins, tips or ads on opening or while reading.

## Where things go

| Place | Holds |
|---|---|
| Logo menu (*planned*) | Home, Settings, About, Quit |
| Top bar | Open, undo, redo, file name, find, print, tools, save |
| Second bar | Read / Pages, then that view's tools, then page number and zoom together at the right |
| Files | Side tabs, or top tabs (*planned* toggle). Every tab feature works in both |
| Panel beside the page | Pages, Contents (*planned*). Right with side tabs, left with top tabs |
| Status bar | Facts only: size, saved state, reading progress. No tools |
| Home (*planned*) | Open, continue reading, pins, recent, main tools. Only when no file was asked for |

## Dialogs and settings

- A dialog has one job, a title that says it, and the result named on its main button ("Compress", not "OK"). `DialogButtons` puts them in Windows order (main button, then Cancel at the far right; the phone keeps its own). Questions go through `ask` in `lib/confirm.ts`, with `danger` on what loses work so Enter never picks it.
- Two panes for tools with a preview: options one side, live result the other.
- Settings: topics on the left with search, about five per topic, one column, at most 1000 px. A switch for on/off, a picker for two or three, a list for many; the same control for the same kind of choice. Applies at once, no Save button. A greyed setting says why.
- Not settings: thickness, colours, zoom, rulers. Those live with their tool.

## States

- **Empty:** say what will appear here and give the button that starts it. Never a blank panel, never a wall of disabled tools.
- **Loading:** feedback within 0.1 s; over 1 s show work happening; over 10 s show progress and Cancel. Don't show "nothing here" while still loading.
- **Error:** what happened, in plain words, and what to do now. It stays until closed.
- **Disabled:** stays visible if it will be usable soon, and its hover text says why.
- **Long names:** `MiddleTruncate`, so the end shows.
- **Narrow:** works at 640 px. Labels go before buttons do.

## Targets

At least 24 × 24 px on the PC (32 for anything used often), 44 on the phone. The label is part of the target. Nothing essential appears only on hover.
