---
name: dreampdf-design
description: DreamPDF's design and UX rules - where buttons go, colours, icons, hover text, animation, shortcuts, wording, states - and the steps to check a change against them. Use this for ANY work people will see or feel in DreamPDF, before writing code - a new feature, tool, dialog, menu, setting, message, shortcut or screen, a bug fix that touches the interface, or a tweak - on the PC or the phone, even when the request only describes what it should do and never says "design" or "UI". Also use it to review the app or plan UI work.
---

# DreamPDF design

The bar is Acrobat or Google Drive: calm, obvious, fast, and alive in small ways. The user is new to UI/UX and relies on this judgement being brought without asking.

These rules exist because of how the interface once went wrong. Every feature was fine alone, but nobody looked at the whole: Rotate ended up in five places, a dark-theme tab was unreadable for months, and "think about animations" was an instruction nobody could check. So the work has three parts, and the last one is not optional.

## 1. Before: decide, in a few lines

Write these answers down before coding (in your reply or notes; short is fine):

1. **Who and when.** What is the person in the middle of when they need this? A hurried student, a first-time user and a power user should all cope.
2. **Where it lives.** One home per feature. Search the code for the same action first; if it exists, move or improve it instead of adding another. See the map in `references/layout.md`.
3. **How close.** Used constantly: one click away, in the place their eyes already are. Sometimes: one clear step behind. Never three levels deep.
4. **Every state.** Empty, loading, failed, disabled (and why), first time, one item, very many, very long names, read-only file, unsaved changes.
5. **Way out.** Undo, Esc, Back. Reversible things get undo and no question; only losing work gets a question, with the outcome on the buttons ("Save", "Don't save", "Cancel").
6. **Keys.** The standard shortcut if one exists (`references/keys.md`); visible in hover text and menus.
7. **How it enters and leaves.** Where does it come from, where does it go? (`references/motion.md`)
8. **Cost.** Nothing that slows opening, scrolling, zooming, drawing or typing. No new library without asking.

For anything bigger than a tweak, look at how Acrobat, Edge, Chrome or Drive handle the same moment and say what you took or rejected. Don't copy a whole design.

## 2. During: use the shared parts

The right way should be the easy way. Read the reference for what you touch:

| Touching | Read |
|---|---|
| Placement, toolbars, dialogs, Home, settings, tabs | `references/layout.md` |
| Colours, text, icons, hover text, wording | `references/look.md` |
| Anything that moves, appears or disappears | `references/motion.md` |
| Shortcuts | `references/keys.md` |
| The phone (`components/phone/`) | `references/phone.md` |

- Build from `components/ui.tsx` and what it offers. If a part is missing, add it there once instead of styling it in place.
- Use the semantic colour tokens, the three speeds and the three icon sizes. `node scripts/design-check.mjs` fails on anything new outside them.
- PC work leaves the phone unchanged and the other way round, unless that is the request.

## 3. After: look at it, then judge it

Code that passes tests can still feel bad. Do all of this before saying it is done:

1. `npm test` (includes the design check) and the typechecks.
2. Run it and use it yourself: mouse, then keyboard only. Try the states from step 1.
3. Screenshots in a light and a dark theme, at 1280 and at 640 px wide, and with reduced motion. Phone work: on the phone.
4. Step back and look at the **whole screen**, not your part. Is anything now said twice? Does the most important thing stand out? Did something get crowded?
5. Fill in the scorecard, honestly:

```
Design scorecard: <feature>
Findable   1-5  <why>
Clear      1-5  <why>
Fast       1-5  <why>
Consistent 1-5  <why>
Feel       1-5  <why>
Weaknesses (at least three):
- ...
Fixed now: ...   Left for later: ...
```

Anything at 3 or below gets fixed now, or named to the user with the reason. Finding no weaknesses means you haven't looked; there are always three.

6. Tell the user in plain words what changed and what to try, including the small design touches.

## Whole-app review

Every few features, before every release, and whenever asked: go through every screen as a first-time user with a real file, and list what is repeated, crowded, hidden, inconsistent or slow. This is what single-feature checks miss.

## Keep this skill true

When a rule turns out wrong or the user corrects one, change the reference file in the same piece of work, with the reason. Never put personal details here: the repository is public.
