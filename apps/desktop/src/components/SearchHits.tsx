import { useMemo } from 'react';
import { viewport, type PageInfo } from '../lib/geometry';
import { useSearch } from '../lib/search';

/** Search matches on one page of the reader: every one in yellow, the one in focus in orange. */
export function SearchHits({ pageId, info, rotation, zoom }: { pageId: string; info: PageInfo; rotation: number; zoom: number }) {
  const hits = useSearch((s) => s.hits);
  const current = useSearch((s) => s.current);
  const mine = useMemo(() => hits.map((h, i) => [h, i] as const).filter(([h]) => h.pageId === pageId), [hits, pageId]);
  if (!mine.length) return null;
  const vp = viewport(info, rotation, zoom);
  const [a, b, c, d, e, f] = vp.transform as [number, number, number, number, number, number];
  const pt = (x: number, y: number) => `${a * x + c * y + e},${b * x + d * y + f}`;
  return (
    <svg className="pointer-events-none absolute inset-0" width={vp.width} height={vp.height} aria-hidden>
      {mine.map(([h, i]) =>
        h.quads.map((q, k) => (
          <polygon
            key={`${i}:${k}`}
            points={[pt(q[0]!, q[1]!), pt(q[2]!, q[3]!), pt(q[4]!, q[5]!), pt(q[6]!, q[7]!)].join(' ')}
            className={i === current ? 'search-hit-current' : 'search-hit'}
            data-search-current={i === current ? '' : undefined}
          />
        )),
      )}
    </svg>
  );
}
