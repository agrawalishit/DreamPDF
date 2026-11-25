import { useEffect, useId, useMemo, useState, type ReactNode, type SVGProps } from 'react';
import {
  HIGHLIGHTER_OPACITY,
  TEXT_CSS_FEATURES,
  boxFrame,
  type BoxFrame,
  layoutTextBox,
  layoutWatermark,
  markupLine,
  quadsOf,
  pageNumberPosition,
  shapePath,
  pageNumberText,
  type Annotation,
  type PageNumberOptions,
  type Source,
  type WatermarkOptions,
} from '@dreampdf/engine';
import { imageMask, imageUrl } from '../lib/markImage';
import { fontFamilyOf, useTextFontsReady } from '../lib/textFonts';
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

/** A box's outline along the inside of its edge, in the box's own axes, as export draws it. */
function Outline({ a, f, radius = 0, opacity }: { a: Annotation; f: BoxFrame; radius?: number; opacity?: number }) {
  const o = a.outline;
  if (!o || o.width <= 0) return null;
  const inset = Math.min(o.width, f.width, f.height) / 2;
  return (
    <rect
      x={inset}
      y={inset}
      width={f.width - 2 * inset}
      height={f.height - 2 * inset}
      rx={Math.max(0, radius - inset)}
      fill="none"
      stroke={o.color}
      strokeWidth={o.width}
      strokeOpacity={opacity}
    />
  );
}

/**
 * A text box, drawn in PDF space along the box's own axes. The lines and their size come
 * from the same layout the export uses, so the screen matches the saved PDF.
 */
export function TextMark({ a, hideText }: { a: Annotation; hideText?: boolean }) {
  const ready = useTextFontsReady();
  const c = a.text!;
  const f = boxFrame(a.points);
  const layout = useMemo(
    () => (ready && !hideText ? layoutTextBox(c, f.width, f.height) : null),
    [ready, hideText, c.text, c.font, c.align, c.size, f.width, f.height], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <g transform={`matrix(${f.ux} ${f.uy} ${f.vx} ${f.vy} ${f.x} ${f.y})`}>
      {c.bg && c.bgOpacity > 0 && <rect width={f.width} height={f.height} fill={c.bg} fillOpacity={c.bgOpacity} />}
      <Outline a={a} f={f} />
      {layout?.lines.map((line, i) => (
        <text
          key={i}
          y={line.y}
          fontSize={layout.size}
          fill={a.color}
          style={{ whiteSpace: 'pre', textRendering: 'geometricPrecision', fontKerning: 'none', fontFeatureSettings: TEXT_CSS_FEATURES }}
        >
          {line.runs.map((r, k) => (
            <tspan key={k} x={r.x} fontFamily={fontFamilyOf(r.font)}>
              {r.text}
            </tspan>
          ))}
        </text>
      ))}
    </g>
  );
}

/** A picture mark. Its soft mask has the same geometry as the one baked in at export. */
export function ImageMark({ a }: { a: Annotation }) {
  const id = useId();
  const img = a.image!;
  const f = boxFrame(a.points);
  const mask = imageMask(f.width, f.height, img);
  const { left, top, right, bottom } = img.crop;
  return (
    <g transform={`matrix(${f.ux} ${f.uy} ${f.vx} ${f.vy} ${f.x} ${f.y})`}>
      {mask && (
        <defs>
          <filter id={`${id}b`} filterUnits="userSpaceOnUse" x={0} y={0} width={f.width} height={f.height}>
            <feGaussianBlur stdDeviation={mask.blur} />
          </filter>
          <mask id={`${id}m`} maskUnits="userSpaceOnUse" x={0} y={0} width={f.width} height={f.height}>
            <rect x={mask.inset} y={mask.inset} width={f.width - 2 * mask.inset} height={f.height - 2 * mask.inset} rx={mask.radius} fill="#fff" filter={mask.blur ? `url(#${id}b)` : undefined} />
          </mask>
        </defs>
      )}
      <g mask={mask ? `url(#${id}m)` : undefined} opacity={img.opacity}>
        <svg
          width={f.width}
          height={f.height}
          viewBox={`${left * img.width} ${top * img.height} ${(1 - left - right) * img.width} ${(1 - top - bottom) * img.height}`}
          preserveAspectRatio="none"
        >
          <image href={imageUrl(img)} width={img.width} height={img.height} preserveAspectRatio="none" />
        </svg>
      </g>
      <Outline a={a} f={f} radius={img.radius * Math.min(f.width, f.height)} opacity={img.opacity} />
    </g>
  );
}

/** A shape, along the box's own axes. The export draws the same path. */
function ShapeMark({ a }: { a: Annotation }) {
  const s = a.shape!;
  const f = boxFrame(a.points);
  return (
    <path
      transform={`matrix(${f.ux} ${f.uy} ${f.vx} ${f.vy} ${f.x} ${f.y})`}
      d={shapePath(s.type, f.width, f.height)}
      fill={s.fill ?? 'none'}
      fillOpacity={s.fillOpacity}
      stroke={a.width > 0 ? a.color : 'none'}
      strokeWidth={a.width}
    />
  );
}

/** Marked text: the export gives it the same look. */
function MarkupMark({ a }: { a: Annotation }) {
  const { type, opacity } = a.markup!;
  const quads = quadsOf(a.points);
  if (type === 'highlight')
    return (
      <g style={{ mixBlendMode: 'multiply' }} fillOpacity={opacity ?? HIGHLIGHTER_OPACITY}>
        {quads.map(({ tl, tr, bl, br }, i) => (
          <polygon key={i} points={[tl, tr, br, bl].join(' ')} fill={a.color} />
        ))}
      </g>
    );
  return (
    <g strokeOpacity={opacity ?? 1}>
      {quads.map((q, i) => {
        const { from, to, width } = markupLine(q, type);
        return <line key={i} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={a.color} strokeWidth={width} />;
      })}
    </g>
  );
}

/** Any mark, in PDF space. */
export function Mark({ a, hideText }: { a: Annotation; hideText?: boolean }) {
  if (a.kind === 'text') return <TextMark a={a} hideText={hideText} />;
  if (a.kind === 'image') return <ImageMark a={a} />;
  if (a.kind === 'shape') return <ShapeMark a={a} />;
  if (a.kind === 'markup') return <MarkupMark a={a} />;
  return <MarkPath a={a} />;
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

/** The watermark exactly where export draws it, on a page `width` x `height` as seen. */
export function WatermarkOverlay({ opts, width, height }: { opts: WatermarkOptions; width: number; height: number }) {
  const ready = useTextFontsReady();
  const layout = ready ? layoutWatermark(opts, width, height) : null;
  if (!layout) return null;
  return (
    <svg data-watermark viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      {layout.centers.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${(-layout.angle * 180) / Math.PI})`}>
          <text
            y={layout.baseline}
            fontSize={layout.size}
            fill={opts.color}
            fillOpacity={opts.opacity}
            style={{ whiteSpace: 'pre', textRendering: 'geometricPrecision', fontKerning: 'none', fontFeatureSettings: TEXT_CSS_FEATURES }}
          >
            {layout.runs.map((r, k) => (
              <tspan key={k} x={r.x} fontFamily={fontFamilyOf(r.font)}>
                {r.text}
              </tspan>
            ))}
          </text>
        </g>
      ))}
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
