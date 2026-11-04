/**
 * Zoom factor for a Ctrl+wheel event. A touchpad pinch arrives as Ctrl+wheel too, but as
 * many small steps whose deltaY encodes the pinch scale (scale = e^(-deltaY / 100)), while
 * a mouse wheel sends big notches (about 100 each). Pinches follow the fingers exactly;
 * mouse notches zoom in comfortable steps.
 */
export function wheelZoomFactor(e: WheelEvent): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // lines -> pixels
  const pinch = e.deltaMode === 0 && Math.abs(dy) < 50;
  return Math.exp(-dy * (pinch ? 0.01 : 0.0015));
}
