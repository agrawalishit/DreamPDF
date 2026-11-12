import { useEffect, useRef } from 'react';
import { create } from 'zustand';

/**
 * The phone layout: on Android, or a narrow touch screen (also in the browser's phone
 * emulation). `?phone` / `?phone=0` in the dev build forces it on or off. Decided once at
 * start: a phone doesn't turn into a PC.
 */
function detect(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('phone');
    if (q !== null) return q !== '0';
  } catch {
    /* ignore */
  }
  if (/Android/i.test(navigator.userAgent)) return true;
  return window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 700;
}

export const IS_PHONE = detect();
// Phone-only CSS hangs off this (e.g. the text layer is DreamPDF's to select, not the browser's).
if (IS_PHONE) document.documentElement.classList.add('phone');

/** Phone-only screen state. */
interface PhoneState {
  /** The list of files rather than an open file. */
  home: boolean;
  /** Top and bottom bars showing over the reader (a tap on the page toggles them). */
  bars: boolean;
  /** Pages view: taps select pages instead of opening them. */
  selecting: boolean;
  setHome(home: boolean): void;
  setBars(bars: boolean): void;
  setSelecting(selecting: boolean): void;
}

export const usePhone = create<PhoneState>()((set) => ({
  home: true,
  bars: true,
  selecting: false,
  setHome: (home) => set({ home, bars: true, selecting: false }),
  setBars: (bars) => set({ bars }),
  setSelecting: (selecting) => set({ selecting }),
}));

// ---- the phone's back button ------------------------------------------------
// The Android side (MainActivity) asks `window.__dreampdfBack()` on every back press. Each
// open layer (a file, a sheet, a tool window) is on a stack and back closes the newest one;
// with none open it answers false and the app goes to the background. (Browser history
// was tried first: closing one layer while opening another made the entries cancel out,
// and back then closed the app.)

const layers: { id: number; close: () => void }[] = [];
let nextId = 1;

declare global {
  interface Window {
    __dreampdfBack?: () => boolean;
  }
}
if (IS_PHONE) {
  window.__dreampdfBack = () => {
    const top = layers.pop();
    if (!top) return false;
    top.close();
    return true;
  };
}

/** While `open`, the back button calls `close` (once). */
export function useBackLayer(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open || !IS_PHONE) return;
    const id = nextId++;
    layers.push({ id, close: () => latest.current() });
    return () => {
      const i = layers.findIndex((l) => l.id === id);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [open]);
}
