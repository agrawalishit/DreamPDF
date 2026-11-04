import type { Tool } from '../store';

/** Browsers ignore cursor images bigger than this. */
const MAX_SIZE = 128;

/**
 * CSS cursor for a drawing tool, sized like the stroke it will paint (`size` = stroke width in
 * screen pixels): pen and line get a solid dot in the ink colour, the highlighter a see-through
 * blob in its colour. A thin light and dark outline keeps it visible on any page.
 */
export function toolCursor(tool: Tool, color: string, size: number): string {
  const d = Math.min(MAX_SIZE - 8, Math.max(tool === 'highlighter' ? 8 : 4, size));
  const box = Math.ceil(d) + 6;
  const c = box / 2;
  const r = d / 2;
  const dot =
    tool === 'highlighter'
      ? `<circle cx="${c}" cy="${c}" r="${r}" fill="${color}" fill-opacity="0.55" stroke="${color}" stroke-width="1.5"/>`
      : `<circle cx="${c}" cy="${c}" r="${r}" fill="${color}"/>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}">` +
    `<circle cx="${c}" cy="${c}" r="${r + 1.5}" fill="none" stroke="#fff" stroke-opacity="0.9"/>` +
    `<circle cx="${c}" cy="${c}" r="${r + 2.5}" fill="none" stroke="#000" stroke-opacity="0.35"/>` +
    dot +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(c)} ${Math.round(c)}, crosshair`;
}

/** A tilted eraser (pink tip, white sleeve); it erases from the bottom-left corner of the tip. */
const ERASER_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">` +
  `<g stroke-linejoin="round">` +
  `<path d="M3 19 16 6l9 9-13 13H8z" fill="#000" fill-opacity="0.25" transform="translate(0 -1.5)"/>` +
  `<path d="M3 18 15 6l8 8-12 12H8z" fill="#fb7185" stroke="#fff" stroke-width="1.5"/>` +
  `<path d="M9 12 15 6l8 8-6 6z" fill="#f8fafc" stroke="#475569" stroke-width="1"/>` +
  `</g></svg>`;

export const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ERASER_SVG)}") 6 24, pointer`;
