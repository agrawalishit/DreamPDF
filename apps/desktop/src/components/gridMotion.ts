/** Hints from keys and drags to the page grid about its next change. */
export const gridMotion: {
  /** A key is being held down: no movement, so the pages keep up with it. */
  instant: boolean;
  /** Where dragged pages were just dropped: they land from there instead of jumping. */
  dropped: { x: number; y: number; ids: Set<string> } | null;
} = { instant: false, dropped: null };
