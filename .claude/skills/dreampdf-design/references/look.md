# Colour, text, icons, hover text, wording

## Colour

- Semantic tokens only (`bg-panel`, `text-ink-muted`, ...). Roughly 60% quiet ground, 30% panels, 10% accent.
- **Accent** means: the main button, what is selected, and focus. Nothing else.
- **One meaning per tool colour** (tokens in `index.css`, used as `text-tool-arrange`, `bg-tool-look/14`, ...):

| Token | Colour | Means |
|---|---|---|
| `tool-arrange` | Sky | Move and arrange pages: rotate, insert, duplicate, blank page |
| `tool-delete` | Rose | Delete, only |
| `tool-look` | Teal | Change how a page looks: crop, enhance |
| `tool-new-file` | Green | Make a new file: extract, split, merge, compress, images |
| `tool-stamp` | Violet | Add to every page: numbers, watermark |
| `tool-secure` | Indigo | Passwords |
| `status` | Amber | Status only: unsaved, pinned |
| none | `text-ink-muted` | Everything else |

- Messages use `good` and `bad`. One value serves all light themes and one all dark ones; the design check keeps each at 4.5:1 on every ground. Raw palette colours (`text-sky-500`) fail it.
- Accent text is `text-accent-700 dark:text-accent-300`; without the dark half it is unreadable in dark themes, and the check says so.
- Colour never carries meaning alone: pair it with a word or an icon.
- Contrast: text 4.5:1, icons and focus rings 3:1, in all 15 themes. The design check measures it.
- A shade that isn't defined is silently ignored and falls back to something wrong. That is how the dark-theme tab became unreadable.
- Tailwind class order doesn't follow writing order: `h-8` beats `h-6`. `Button` and `IconButton` drop their default size or side padding when the caller sets one; do the same in new parts.

## Text

At least 12 px. Segoe UI Variable. Weight and space make hierarchy before size does. Sentence case everywhere. Digits that change use `tabular-nums`.

## Icons

- One family: 24-unit grid, 2-unit line, round ends, outline. Filled only to show "on" (pinned).
- Three sizes: **14** small, **16** menus and buttons with words, **20** toolbars. (Older spots are being moved; don't add others.)
- A recognisable picture helps people learn far more than colour or style does. If you can't think of the picture in five seconds, use a word.
- Show the name beside the icon when there is room. Icon-only is fine for: close, search, undo, redo, zoom, arrows, more.
- Two icons in one bar must not be mistaken for each other at a glance.

## Hover text

- Every icon-only button has one: **name, then its key** in a small box. An extra line only when it truly helps.
- Not when the button already shows its name and has no key. Never repeat the label.
- A disabled button's hover text says why ("Select a page first").
- Opens after 0.4 s; the next one within 0.3 s opens at once without animation; also on keyboard focus; closes on leave, press or Esc.
- Below the top bars, above the bottom bar, 8 px away, never over what is being read.
- `Button` and `IconButton` take `tip`, `shortcut`, `more`, `why`; anything else `{...tip('Name', { shortcut })}`. Never `title=`: it can't follow the themes and isn't reliable by keyboard.

## Wording

- Plain words, short sentences, the person's point of view. "Couldn't save: the file is open in another app. Close it there, or save a copy."
- Buttons say what will happen. Never "OK", "Yes", "Submit".
- Say "page", "file", "computer" (PC) or "phone" (phone). No internal words.
- Numbers agree: "1 page", "2 pages".
- Success is quiet: a short message, or just the result.
