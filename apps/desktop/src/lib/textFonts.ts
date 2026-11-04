import { create } from 'zustand';
import { SYMBOL_FAMILY, TEXT_FONTS, registerTextFonts, type FontId } from '@dreampdf/engine';
import inter from '@dreampdf/engine/fonts/Inter.ttf?url';
import condensed from '@dreampdf/engine/fonts/RobotoCondensed.ttf?url';
import serif from '@dreampdf/engine/fonts/NotoSerif.ttf?url';
import hand from '@dreampdf/engine/fonts/PatrickHand.ttf?url';
import mono from '@dreampdf/engine/fonts/JetBrainsMono.ttf?url';
import symbols from '@dreampdf/engine/fonts/DejaVuSans.ttf?url';

const URLS: Record<FontId, string> = { inter, condensed, serif, hand, mono, symbols };

const familyOf = (id: FontId) => TEXT_FONTS.find((f) => f.id === id)?.family ?? SYMBOL_FAMILY;

/** CSS font-family for a bundled font (a character it lacks falls back to the symbols font). */
export const fontFamilyOf = (id: FontId) => `"${familyOf(id)}", "${SYMBOL_FAMILY}"`;

const useReady = create(() => false);
export const useTextFontsReady = () => useReady();

/**
 * Text boxes use the same font files on screen and in the PDF: the bytes go to the engine,
 * which measures and embeds them, and to the browser as font faces. Never rejects: if the
 * fonts can't load, text boxes stay blank and saving a page with one explains why.
 */
export const textFontsReady: Promise<void> = (async () => {
  try {
    const entries = await Promise.all(
      (Object.keys(URLS) as FontId[]).map(async (id) => {
        const data = await (await fetch(URLS[id])).arrayBuffer();
        const face = new FontFace(familyOf(id), data.slice(0));
        await face.load();
        document.fonts.add(face);
        return [id, new Uint8Array(data)] as const;
      }),
    );
    registerTextFonts(Object.fromEntries(entries) as Record<FontId, Uint8Array>);
    useReady.setState(true);
  } catch (e) {
    console.error('Text box fonts failed to load', e);
  }
})();
