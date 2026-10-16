export type Rotation = 0 | 90 | 180 | 270;

export type SourceKind = 'pdf' | 'image';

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
}

export type AnnotationKind = 'pen' | 'highlighter' | 'line';

/**
 * A freehand/line mark drawn on a page. Coordinates are in the source page's PDF
 * user space (points, y up, before any /Rotate), so marks rotate with the page
 * and can be drawn straight onto the copied page at export.
 */
export interface Annotation {
  id: string;
  kind: AnnotationKind;
  /** CSS hex colour, e.g. "#e11d48". */
  color: string;
  /** Stroke width in points. */
  width: number;
  /** Flat [x0, y0, x1, y1, ...] in PDF user space. */
  points: number[];
}

/**
 * A text box or picture placed on a page (page editor). Like marks, it lives in the source
 * page's PDF user space, so it turns with the page. The box is anchored at its own
 * bottom-left corner (`x`, `y`), is `w` x `h` points along its own axes, and those axes are
 * turned `angle` degrees counter-clockwise (the angle that makes it upright on screen).
 */
export interface Overlay {
  id: string;
  kind: 'text' | 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  /** 0..1, default 1. */
  opacity?: number;
  /** Text: lines separated by "
", left-aligned, first line at the top of the box. */
  text?: string;
  /** Text size in points. */
  size?: number;
  font?: NumberFont;
  bold?: boolean;
  /** CSS hex colour. */
  color?: string;
  /** Picture bytes (shared, never mutated). */
  image?: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' };
}

/** Text line height and first-line ascent, as fractions of the text size (editor and export agree). */
export const TEXT_LINE_HEIGHT = 1.2;
export const TEXT_ASCENT = 0.8;

/** One page in the workspace/output order. Pure data, cheap to snapshot for undo. */
export interface PageRef {
  id: string;
  sourceId: string;
  pageIndex: number;
  /** Extra rotation applied on top of the source page's own rotation. */
  rotation: Rotation;
  annotations?: Annotation[];
  overlays?: Overlay[];
}

/** Highlighter marks are drawn translucent with multiply blending so text stays readable. */
export const HIGHLIGHTER_OPACITY = 0.4;

export type ImageFit = 'a4' | 'original';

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

export interface ExportOptions {
  imageFit?: ImageFit;
  pageNumbers?: PageNumberOptions;
}

export const DEFAULT_PAGE_NUMBERS: PageNumberOptions = {
  position: 'bottom-center',
  format: '{n}',
  startAt: 1,
  skipFirst: false,
  fontSize: 11,
  margin: 28,
};
