export type Rotation = 0 | 90 | 180 | 270;

export type SourceKind = 'pdf' | 'image';

import type { PageMarkup } from './markup';

/** A loaded input file. Bytes are never mutated. */
export interface Source {
  id: string;
  kind: SourceKind;
  name: string;
  bytes: Uint8Array;
  /** Images are always 1 page. */
  pageCount: number;
  /** Only for images. */
  mime?: 'image/jpeg' | 'image/png';
  /** Text markup the file came with: its marks by page, which replace the file's own annotations. */
  markup?: PageMarkup;
}

export type AnnotationKind = 'pen' | 'highlighter' | 'line' | 'text' | 'image' | 'shape' | 'markup';

export type MarkupType = 'highlight' | 'underline' | 'strike';

export type TextFont = 'inter' | 'condensed' | 'serif' | 'hand' | 'mono';
export type TextAlign = 'left' | 'center' | 'right';

/** What a text box says and how it looks. */
export interface TextContent {
  text: string;
  font: TextFont;
  align: TextAlign;
  /** The chosen font size in points. Text only goes smaller once it has filled the box. */
  size: number;
  /** Background colour, or null for none. */
  bg: string | null;
  /** 0-1. */
  bgOpacity: number;
}

export type ShapeType =
  | 'rectangle'
  | 'rounded'
  | 'oval'
  | 'triangle'
  | 'rightTriangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'arrowRight'
  | 'arrowLeft'
  | 'arrowUp'
  | 'arrowDown'
  | 'star4'
  | 'star5'
  | 'star6'
  | 'calloutRound'
  | 'calloutOval'
  | 'calloutCloud'
  | 'heart'
  | 'lightning';

/** A drawn shape. Its outline is the mark's `color` and `width`; width 0 is none. */
export interface ShapeContent {
  type: ShapeType;
  /** Fill colour, or null for none. */
  fill: string | null;
  /** 0-1. */
  fillOpacity: number;
}

/** A picture placed over a page. The bytes are shared, so undo snapshots stay cheap. */
export interface MarkImage {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
  /** Size of the whole image in pixels. */
  width: number;
  height: number;
  /** Share of the image cut off each side, 0-1. */
  crop: { left: number; top: number; right: number; bottom: number };
  /** Corner radius as a share of the box's shorter side, 0-0.5. */
  radius: number;
  /** Soft edge width as a share of the box's shorter side, 0-0.25. */
  feather: number;
  /** 0-1; also applies to the outline. */
  opacity: number;
  /**
   * The picture with crop, corners and feather applied (PNG), filled in just before export:
   * those effects need pixels, and the engine doesn't touch pixels. Without it `bytes` is used.
   */
  baked?: Uint8Array;
}

/** A border along the inside edge of a text box or picture. */
export interface MarkOutline {
  /** CSS hex colour. */
  color: string;
  /** In points. */
  width: number;
}

/**
 * A mark on a page. Coordinates are in the source page's PDF user space (points, y up,
 * before any /Rotate), so marks rotate with the page and can be drawn straight onto the
 * copied page at export.
 *
 * Text boxes, pictures and shapes store three corners (top-left, top-right, bottom-left), so any
 * page transform that maps points also maps the box, whatever its angle.
 */
export interface Annotation {
  id: string;
  kind: AnnotationKind;
  /** CSS hex colour, e.g. "#e11d48" (the text colour for text boxes). */
  color: string;
  /** Stroke width in points (0 for text boxes). */
  width: number;
  /** Flat [x0, y0, x1, y1, ...] in PDF user space. */
  points: number[];
  /** Only on `kind: 'text'`. */
  text?: TextContent;
  /** Only on `kind: 'image'`. */
  image?: MarkImage;
  /** Text boxes and pictures. */
  outline?: MarkOutline;
  /** Only on `kind: 'shape'`. */
  shape?: ShapeContent;
  /** Only on `kind: 'markup'`: marked text (see markup.ts for `points`). */
  markup?: { type: MarkupType; /** 0-1. */ opacity?: number; note?: string; author?: string };
}

/** One page in the workspace/output order. Pure data, cheap to snapshot for undo. */
export interface PageRef {
  id: string;
  sourceId: string;
  pageIndex: number;
  /** Extra rotation applied on top of the source page's own rotation. */
  rotation: Rotation;
  annotations?: Annotation[];
}

/** Highlighter marks are drawn translucent with multiply blending so text stays readable. */
export const HIGHLIGHTER_OPACITY = 0.4;

export type ImageFit = 'a4' | 'original';

/** Margin around an image fitted to a page, in points. */
export const DEFAULT_IMAGE_MARGIN = 24;

export type NumberPosition =
  | 'bottom-center'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center'
  | 'top-left'
  | 'top-right';

/** How the number itself is written: 1 2 3, i ii iii, I II III, a b c, A B C. */
export type NumberStyle = 'decimal' | 'roman' | 'ROMAN' | 'alpha' | 'ALPHA';

export type NumberFont = 'sans' | 'serif' | 'mono';

export interface PageNumberOptions {
  position: NumberPosition;
  /** Template; `{n}` = page number, `{total}` = last page number in the output. */
  format: string;
  /** Number given to the first page of the output. */
  startAt: number;
  /** Leave the first page unnumbered (numbering of later pages is unaffected). */
  skipFirst: boolean;
  fontSize: number;
  /** Distance from the page edge in points. */
  margin: number;
  style?: NumberStyle;
  /** Minimum digits for decimal numbers (3 → 001). */
  pad?: number;
  font?: NumberFont;
  bold?: boolean;
  /** CSS hex colour. */
  color?: string;
  /** Book layout: left/right positions swap on even pages, so numbers sit on the outer edge. */
  mirror?: boolean;
}

/** Text across every page, from the bottom-left corner towards the top-right. */
export interface WatermarkOptions {
  text: string;
  /** 0-1. */
  opacity: number;
  /** Length of the text as a share of the page's diagonal, 0-1. */
  scale: number;
  /** CSS hex colour. */
  color: string;
  font: TextFont;
  /**
   * Where it sits, 0-1 across the room the page leaves it: 0 is against the left (or top)
   * margin and 1 the right (or bottom) one, so it stays on the page wherever it's put.
   */
  x: number;
  y: number;
  /** Degrees anticlockwise, or null for the page's own bottom-left to top-right diagonal. */
  angle: number | null;
  /** Repeat it across the whole page; `x` and `y` are ignored. */
  tile: boolean;
}

export const DEFAULT_WATERMARK: WatermarkOptions = {
  text: '',
  opacity: 0.15,
  scale: 0.75,
  color: '#000000',
  font: 'inter',
  x: 0.5,
  y: 0.5,
  angle: null,
  tile: false,
};

/** A line of text read from a scanned page. Its baseline runs (x0, y0) to (x1, y1) in PDF user space. */
export interface HiddenLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** In points. */
  height: number;
  /** Where each word is along the line, 0-1, when known. */
  words?: { text: string; from: number; to: number }[];
}

/** Marks DreamPDF's hidden text in a saved PDF, so the page isn't read again. */
export const HIDDEN_TEXT_TAG = 'DreamPDFText';

export interface ExportOptions {
  imageFit?: ImageFit;
  /** Margin in points for `imageFit: 'a4'`. */
  imageMargin?: number;
  pageNumbers?: PageNumberOptions;
  watermark?: WatermarkOptions;
  /** Text read from a page, added invisibly so the saved PDF can be searched and copied from. */
  hiddenText?: (sourceId: string, pageIndex: number) => HiddenLine[] | undefined;
}

export const DEFAULT_PAGE_NUMBERS: PageNumberOptions = {
  position: 'bottom-center',
  format: '{n}',
  startAt: 1,
  skipFirst: false,
  fontSize: 11,
  margin: 28,
};
