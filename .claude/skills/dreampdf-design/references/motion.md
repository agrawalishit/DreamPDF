# Motion

Movement answers "where did that come from, where did it go?" or "did that work?". If it answers neither, leave it out.

## Numbers

| Speed (`duration-fast`, `-mid`, `-slow`; `SPEED` in `parts/motion.ts`) | Use |
|---|---|
| **90 ms** | Leaving, small feedback, hover in |
| **160 ms** | Menus, bars, messages, tabs entering |
| **260 ms** | Big moves: windows, panels, Pages and Read, pages sliding |

- One curve: `ease-out` / `EASE_OUT` (fast start, soft stop). The spring is for one rare, happy moment.
- **Leaving is faster than entering**, and nothing just vanishes: menus, windows, messages and bars all get a short exit (`useLeave` in `parts/useLeave.ts`; the component is gone at once, only its picture fades).
- Grow from the thing that was pressed (`transform-origin`), from 0.96, never from 0.
- Never longer than 300 ms. 180 feels more responsive than 400.

## Never animate

- Scrolling, zooming, drawing, typing, dragging: these follow the hand exactly.
- What a key started, and what people do dozens of times a day (switching files, right-click menus): instant, or a fade of at most 90 ms.
- Two things at once that compete for attention.
- Theme changes.

## How

- Only `transform` and `opacity`. Animating width, height, top or padding lays the page out again on every frame.
- Must be interruptible: pressing again mid-way turns it round from where it is.
- Never delay an action until an animation ends.
- Reduced motion: no movement, small fades at most. `index.css` handles CSS; check `prefers-reduced-motion` for Web Animations.
- A turn goes the short way (270° on to 360°, not back to 0°).

## Small touches worth having

A press that gives (0.97), a row that settles after a move, a page that fades as it is deleted while the others close the gap, a tick that draws once when something is saved, a picture fading in over its placeholder instead of snapping. Quiet, quick, and only where something real happened.
