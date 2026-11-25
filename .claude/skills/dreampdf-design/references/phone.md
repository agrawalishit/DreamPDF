# Phone

The goal is to replace Google Drive's PDF viewer for students opening files from WhatsApp. Reading first, tools second. CLAUDE.md's "Android and the phone app" says how it is built.

- Thumbs: main actions at the bottom, targets 44 px or more, nothing only on hover.
- Back closes the top layer (`useBackLayer` for every sheet, dialog and mode).
- Sheets rise from the bottom and follow the finger; tool windows are full screen.
- One finger scrolls, two pinch. A drawing tool never steals the second finger.
- Wording has no keys and no "computer".
- Light haptics for picking up, choosing and success (`lib/haptics.ts`), never for scrolling.
- Colour, contrast, wording and "leaving is faster than entering" are the same as on the PC. The PC's icon and speed lists don't apply: the phone's are larger.
- Test on the phone itself, with its real files, before saying it works.
