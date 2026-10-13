import { useEffect, useState, type ReactNode, type SVGProps } from 'react';
import {
  HIGHLIGHTER_OPACITY,
  pageNumberPosition,
  pageNumberText,
  type Annotation,
  type PageNumberOptions,
  type Source,
} from '@dreampdf/engine';
import { DEFAULT_PAGE, viewport, type PageInfo } from '../lib/geometry';
import { getPageInfo } from '../lib/thumbnails';

/** Page box + own rotation, loaded via pdf.js (null until known). */
export function usePageInfo(source: Source | undefined, pageIndex: number): PageInfo | null {
  const [info, setInfo] = useState<PageInfo | null>(null);
  useEffect(() => {
    if (!source) return;
    let alive = true;
    getPageInfo(source, pageIndex).then(
      (i) => alive && setInfo(i),
      () => alive && setInfo(DEFAULT_PAGE),
    );
    return () => {
      alive = false;
    };
  }, [source, pageIndex]);
  return info;
}

export function pathD(points: number[]): string {
  if (points.length < 2) return '';
  // A single tap: a tiny segment so the round cap draws a dot.
  if (points.length === 2) return `M${points[0]} ${points[1]}l0.01 0`;
  let d = `M${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length; i += 2) d += `L${points[i]} ${points[i + 1]}`;
  return d;
}

export function MarkPath({ a, ...rest }: { a: Pick<Annotation, 'kind' | 'color' | 'width' | 'points'> } & SVGProps<SVGPathElement>) {
  const hl = a.kind === 'highlighter';
  return (
    <path
      d={pathD(a.points)}
      fill="none"
      stroke={a.color}
      strokeWidth={a.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeOpacity={hl ? HIGHLIGHTER_OPACITY : 1}
      style={hl ? { mixBlendMode: 'multiply' } : undefined}
      {...rest}
    />
  );
}

/**
 * SVG covering a page, with a group transformed from PDF user space to the
 * page's viewport. Children are drawn in PDF coordinates.
 */
export function PageSvg({
  info,
  rotation,
  children,
  className,
  ...rest
}: { info: PageInfo; rotation: number; children: ReactNode } & SVGProps<SVGSVGElement>) {
  const vp = viewport(info, rotation);
  return (
    <svg
      viewBox={`0 0 ${vp.width} ${vp.height}`}
      preserveAspectRatio="none"
      className={className ?? 'pointer-events-none absolute inset-0 h-full w-full'}
      {...rest}
    >
      <g transform={`matrix(${vp.transform.join(' ')})`}>{children}</g>
    </svg>
  );
}

const CSS_FONTS = { sans: 'Helvetica, Arial, sans-serif', serif: "'Times New Roman', Times, serif", mono: "'Courier New', Courier, monospace" };

/**
 * The page number exactly where export will stamp it, drawn over a page whose visible
 * (rotated) size in points is `width` x `height`. Mirrors `drawVisibleText` in the engine.
 */
export function NumberOverlay({
  opts,
  index,
  count,
  width,
  height,
  className = 'pointer-events-none absolute inset-0 h-full w-full',
}: {
  opts: PageNumberOptions;
  index: number;
  count: number;
  width: number;
  height: number;
  className?: string;
}) {
  const text = pageNumberText(opts, index, count);
  if (!text) return null;
  const [v, h] = pageNumberPosition(opts, index).split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
  const x = h === 'left' ? opts.margin : h === 'right' ? width - opts.margin : width / 2;
  // SVG y grows down; export puts the baseline `margin` from the bottom, or the top of the em box `margin` from the top.
  const y = v === 'bottom' ? height - opts.margin : opts.margin + opts.fontSize;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className} aria-hidden>
      <text
        x={x}
        y={y}
        fontSize={opts.fontSize}
        fontFamily={CSS_FONTS[opts.font ?? 'sans']}
        fontWeight={opts.bold ? 700 : 400}
        fill={opts.color ?? '#000'}
        textAnchor={h === 'left' ? 'start' : h === 'right' ? 'end' : 'middle'}
      >
        {text}
      </text>
    </svg>
  );
}
