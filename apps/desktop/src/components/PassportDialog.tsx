import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { newId, pagesOfSource, photoSheetPdf, type SheetItem, type Source } from '@dreampdf/engine';
import { fileAccess } from '../lib/fileAccess';
import { canvasOf, ctx2d, release, toBytes, toUrl } from '../lib/imaging';
import { reencodeAsPng } from '../lib/sources';
import { useStore } from '../store';
import { useBoxSize } from './Compare';
import { PassportIcon, PlusIcon, TrashIcon } from './icons';
import { Button, Dialog, IconButton, cx, inputClass, labelClass } from './ui';

/** Points per millimetre. */
const MM = 72 / 25.4;
/** Print resolution of each photo. */
const PHOTO_DPI = 300;

const SIZES = [
  { id: 'passport', label: 'Passport (India) · 35 × 45 mm', w: 35, h: 45 },
  { id: 'us', label: 'US passport / visa · 2 × 2 in', w: 50.8, h: 50.8 },
  { id: 'square', label: 'Visa · 35 × 35 mm', w: 35, h: 35 },
  { id: 'stamp', label: 'Stamp size · 20 × 25 mm', w: 20, h: 25 },
  { id: 'custom', label: 'Custom size…', w: 0, h: 0 },
] as const;

const PAPERS = [
  { id: 'a4', label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  { id: 'letter', label: 'Letter (8.5 × 11 in)', w: 215.9, h: 279.4 },
  { id: '4x6', label: 'Photo 4 × 6 in', w: 101.6, h: 152.4 },
  { id: '5x7', label: 'Photo 5 × 7 in', w: 127, h: 177.8 },
] as const;

interface Photo {
  id: string;
  name: string;
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
  url: string;
  iw: number;
  ih: number;
  /** Framing: zoom (1 = just covers the frame), offset (fractions of the frame), turn (degrees). */
  zoom: number;
  ox: number;
  oy: number;
  turn: number;
  copies: number;
  /** Small framed preview. */
  thumb?: string;
}

/** Draw a photo, framed, into a `w` x `h` canvas (white behind, optional greyscale). */
async function frame(p: Photo, w: number, h: number, gray: boolean): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(new Blob([p.bytes as BlobPart], { type: p.mime }));
  const c = canvasOf(w, h);
  const ctx = ctx2d(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  if (gray) ctx.filter = 'grayscale(1)';
  ctx.imageSmoothingQuality = 'high';
  const s = Math.max(c.width / bmp.width, c.height / bmp.height) * p.zoom;
  ctx.translate(c.width / 2 + p.ox * c.width, c.height / 2 + p.oy * c.height);
  ctx.rotate((p.turn * Math.PI) / 180);
  ctx.scale(s, s);
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  return c;
}

/** How many photos fit on a sheet, and where (mm from the top-left). */
function layout(paperW: number, paperH: number, w: number, h: number, margin: number, gap: number) {
  if (w <= 0 || h <= 0) return { cols: 0, rows: 0, x0: 0, y0: 0 };
  const cols = Math.max(0, Math.floor((paperW - 2 * margin + gap) / (w + gap)));
  const rows = Math.max(0, Math.floor((paperH - 2 * margin + gap) / (h + gap)));
  // Centre the block across the sheet; start at the top margin.
  const x0 = (paperW - (cols * w + (cols - 1) * gap)) / 2;
  return { cols, rows, x0, y0: margin };
}

/** The framing editor for one photo: drag to move, slider/wheel to zoom, slider to turn. */
function Framer({ photo, ratio, onChange }: { photo: Photo; ratio: number; onChange(p: Partial<Photo>): void }) {
  const box = useBoxSize<HTMLDivElement>();
  const fh = Math.max(80, Math.min(box.h - 24, (box.w - 24) / ratio));
  const fw = fh * ratio;
  const s = Math.max(fw / photo.iw, fh / photo.ih) * photo.zoom;
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: photo.ox, oy: photo.oy };
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    onChange({ ox: d.ox + (e.clientX - d.x) / fw, oy: d.oy + (e.clientY - d.y) / fh });
  };
  return (
    <div ref={box.ref} className="relative grid h-full min-h-0 place-items-center overflow-hidden rounded-lg bg-sunken">
      <div
        className="relative cursor-grab touch-none overflow-hidden bg-white shadow-lg ring-1 ring-black/15 active:cursor-grabbing"
        style={{ width: fw, height: fh }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={(e) => onChange({ zoom: Math.min(5, Math.max(1, photo.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06))) })}
      >
        <img
          src={photo.url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none"
          style={{
            left: `calc(50% + ${photo.ox * fw}px)`,
            top: `calc(50% + ${photo.oy * fh}px)`,
            width: photo.iw * s,
            height: photo.ih * s,
            transform: `translate(-50%, -50%) rotate(${photo.turn}deg)`,
          }}
        />
        {/* Where the head usually goes: a soft oval and an eye line, to help framing. */}
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <ellipse cx={50} cy={44} rx={27} ry={30} fill="none" stroke="white" strokeOpacity={0.85} strokeWidth={0.6} strokeDasharray="2 1.5" vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={100} y1={40} y2={40} stroke="white" strokeOpacity={0.5} strokeDasharray="1 1.5" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <p className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-black/60 px-2 py-0.5 text-xs whitespace-nowrap text-white">
        Drag to move · scroll to zoom · fit the face in the oval
      </p>
    </div>
  );
}

/** The first sheet, scaled down. */
function SheetPreview({
  paper,
  size,
  gap,
  grid,
  photos,
  cutLines,
}: {
  paper: { w: number; h: number };
  size: { w: number; h: number };
  gap: number;
  grid: { cols: number; x0: number; y0: number };
  photos: Photo[];
  cutLines: boolean;
}) {
  const pv = useBoxSize<HTMLDivElement>();
  const pk = Math.min((pv.w - 8) / paper.w, (pv.h - 8) / paper.h);
  return (
    <div ref={pv.ref} className="grid h-64 place-items-center rounded-lg bg-sunken">
      {pk > 0 && (
        <div className="relative bg-white shadow ring-1 ring-black/10" style={{ width: paper.w * pk, height: paper.h * pk }}>
          {photos.map((p, n) => {
            const col = n % grid.cols;
            const row = Math.floor(n / grid.cols);
            return (
              <span
                key={n}
                className={cx('absolute overflow-hidden bg-tile', cutLines && 'ring-[0.5px] ring-black/40')}
                style={{ left: (grid.x0 + col * (size.w + gap)) * pk, top: (grid.y0 + row * (size.h + gap)) * pk, width: size.w * pk, height: size.h * pk }}
              >
                {p.thumb && <img src={p.thumb} alt="" className="block h-full w-full" />}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Passport / ID photo sheets: add photos, frame each one to the chosen size, choose how many
 * copies of each, and they're laid out in a grid on the paper (more pages if needed) with
 * thin cutting lines. The sheet opens as a new tab, ready to print.
 */
export function PassportDialog() {
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [sizeId, setSizeId] = useState<(typeof SIZES)[number]['id']>('passport');
  const [custom, setCustom] = useState({ w: 35, h: 45 });
  const [paperId, setPaperId] = useState<(typeof PAPERS)[number]['id']>('a4');
  const [margin, setMargin] = useState(5);
  const [gap, setGap] = useState(2);
  const [cutLines, setCutLines] = useState(true);
  const [gray, setGray] = useState(false);
  const [busy, setBusy] = useState(false);

  const size = sizeId === 'custom' ? custom : SIZES.find((s) => s.id === sizeId)!;
  const paper = PAPERS.find((p) => p.id === paperId)!;
  const ratio = size.w > 0 && size.h > 0 ? size.w / size.h : 35 / 45;
  const grid = layout(paper.w, paper.h, size.w, size.h, margin, gap);
  const perPage = grid.cols * grid.rows;
  const total = photos.reduce((n, p) => n + p.copies, 0);
  const sheets = perPage ? Math.max(1, Math.ceil(total / perPage)) : 0;
  const sel = photos.find((p) => p.id === selId) ?? photos[0];

  const patch = (id: string, change: Partial<Photo>) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...change } : p)));

  // Framed previews (small), refreshed shortly after the framing or size changes.
  const thumbKey = photos.map((p) => `${p.id}:${p.zoom}:${p.ox}:${p.oy}:${p.turn}`).join('|') + `|${ratio}|${gray}`;
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      for (const p of photos) {
        const c = await frame(p, 140, 140 / ratio, gray);
        const url = await toUrl(c, 'image/jpeg', 0.85);
        release(c);
        if (!alive) return URL.revokeObjectURL(url);
        setPhotos((list) =>
          list.map((x) => {
            if (x.id !== p.id) return x;
            if (x.thumb) setTimeout(() => URL.revokeObjectURL(x.thumb!), 1000);
            return { ...x, thumb: url };
          }),
        );
      }
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbKey]);

  useEffect(
    () => () => photos.forEach((p) => URL.revokeObjectURL(p.url)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const add = async () => {
    const files = await fileAccess.pickFiles({ imagesOnly: true }).catch(() => []);
    const added: Photo[] = [];
    for (const f of files) {
      try {
        const isPng = f.bytes[0] === 0x89 && f.bytes[1] === 0x50;
        const isJpg = f.bytes[0] === 0xff && f.bytes[1] === 0xd8;
        const bytes = isPng || isJpg ? f.bytes : await reencodeAsPng(f.bytes);
        const mime = isJpg ? 'image/jpeg' : 'image/png';
        const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
        added.push({
          id: newId('ph'),
          name: f.name,
          bytes,
          mime,
          url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })),
          iw: bmp.width,
          ih: bmp.height,
          zoom: 1,
          ox: 0,
          oy: 0,
          turn: 0,
          copies: perPage ? Math.min(perPage, 8) : 8,
        });
        bmp.close();
      } catch {
        useStore.getState().toast('error', `"${f.name}" could not be read as an image.`);
      }
    }
    if (added.length) {
      setPhotos((list) => [...list, ...added]);
      setSelId(added[0]!.id);
    }
  };

  const create = async () => {
    if (!perPage || total === 0) return;
    setBusy(true);
    try {
      const pxW = Math.round((size.w / 25.4) * PHOTO_DPI);
      const pxH = Math.round((size.h / 25.4) * PHOTO_DPI);
      const images = new Map<string, SheetItem['image']>();
      for (const p of photos) {
        if (!p.copies) continue;
        const c = await frame(p, pxW, pxH, gray);
        images.set(p.id, { bytes: await toBytes(c, 'image/jpeg', 0.95), mime: 'image/jpeg' });
        release(c);
      }
      const order = photos.flatMap((p) => Array.from({ length: p.copies }, () => p.id));
      const pages: { width: number; height: number; items: SheetItem[] }[] = [];
      order.forEach((id, n) => {
        const k = n % perPage;
        if (k === 0) pages.push({ width: paper.w * MM, height: paper.h * MM, items: [] });
        const col = k % grid.cols;
        const row = Math.floor(k / grid.cols);
        pages.at(-1)!.items.push({
          image: images.get(id)!,
          x: (grid.x0 + col * (size.w + gap)) * MM,
          y: (grid.y0 + row * (size.h + gap)) * MM,
          w: size.w * MM,
          h: size.h * MM,
        });
      });
      const bytes = await photoSheetPdf(pages, cutLines ? 0.4 : 0);
      const source: Source = { id: newId('src'), kind: 'pdf', name: 'Passport photos', bytes, pageCount: pages.length };
      const s = useStore.getState();
      s.registerSources([source]);
      const used = new Set(s.docs.map((d) => d.name));
      let name = 'Passport photos';
      for (let i = 2; used.has(name); i++) name = `Passport photos ${i}`;
      s.newDoc('merge', name, pagesOfSource(source));
      s.toast('success', `${total} photo${total === 1 ? '' : 's'} on ${pages.length} page${pages.length === 1 ? '' : 's'}. Print it or save it from the new tab.`);
      close();
    } catch (e) {
      useStore.getState().toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // The first sheet, for the preview.
  const preview = useMemo(() => {
    const order = photos.flatMap((p) => Array.from({ length: p.copies }, () => p));
    return order.slice(0, perPage);
  }, [photos, perPage]);

  return (
    <Dialog
      title="Passport photos"
      width="max-w-6xl"
      onClose={close}
      footer={
        <>
          <p className="mr-auto self-center text-xs text-ink-faint">
            {perPage ? `${perPage} fit on a page · ${total} photo${total === 1 ? '' : 's'} → ${sheets} page${sheets === 1 ? '' : 's'}` : 'The photo is too big for this paper.'}
          </p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!total || !perPage || busy} onClick={create}>
            <PassportIcon width={15} height={15} /> {busy ? 'Making sheet…' : 'Make photo sheet'}
          </Button>
        </>
      }
    >
      {photos.length === 0 ? (
        <button
          type="button"
          onClick={add}
          className="grid h-[min(60vh,520px)] w-full place-items-center gap-2 rounded-xl border-2 border-dashed border-line-strong px-6 text-center hover:border-accent-500 hover:bg-accent-500/5"
        >
          <span className="grid justify-items-center gap-2">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-cyan-500/12 text-cyan-500">
              <PassportIcon width={22} height={22} />
            </span>
            <span className="text-[14px] font-medium text-ink">Choose photos</span>
            <span className="max-w-sm text-xs text-ink-faint">
              One or more photos (e.g. saved from WhatsApp). You'll frame each one to passport size and choose how many copies to print.
            </span>
          </span>
        </button>
      ) : (
        <div className="grid h-[min(72vh,720px)] min-h-[460px] grid-cols-[210px_minmax(0,1fr)_280px] gap-4">
          {/* Photos and their copies */}
          <div className="flex min-h-0 flex-col gap-2">
            <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {photos.map((p) => (
                <li
                  key={p.id}
                  onClick={() => setSelId(p.id)}
                  className={cx(
                    'flex cursor-pointer items-center gap-2 rounded-lg p-1.5 ring-1 transition-colors',
                    sel?.id === p.id ? 'bg-accent-500/12 ring-accent-500' : 'ring-line hover:bg-hover',
                  )}
                >
                  <span className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded bg-white ring-1 ring-black/10">
                    {p.thumb ? <img src={p.thumb} alt="" className="h-full w-full object-cover" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-ink" title={p.name}>
                      {p.name}
                    </span>
                    <label className="mt-1 flex items-center gap-1 text-xs text-ink-muted" onClick={(e) => e.stopPropagation()}>
                      Copies
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={p.copies}
                        onChange={(e) => patch(p.id, { copies: Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))) })}
                        className={cx(inputClass, 'h-7 w-16 px-1.5 tabular-nums')}
                      />
                    </label>
                  </span>
                  <IconButton
                    label={`Remove ${p.name}`}
                    className="h-6 w-6 text-ink-faint hover:text-rose-500"
                    onClick={(e) => {
                      e.stopPropagation();
                      URL.revokeObjectURL(p.url);
                      setPhotos((list) => list.filter((x) => x.id !== p.id));
                    }}
                  >
                    <TrashIcon width={13} height={13} />
                  </IconButton>
                </li>
              ))}
            </ul>
            <Button variant="outline" onClick={add}>
              <PlusIcon width={15} height={15} /> Add photos
            </Button>
            {perPage > 0 && (
              <Button className="text-xs text-ink-muted" onClick={() => setPhotos((list) => list.map((p) => ({ ...p, copies: Math.floor(perPage / list.length) })))}>
                Fill one page ({perPage})
              </Button>
            )}
          </div>

          {/* Framing */}
          <div className="flex min-h-0 min-w-0 flex-col gap-2">
            {sel && (
              <>
                <div className="min-h-0 flex-1">
                  <Framer photo={sel} ratio={ratio} onChange={(c) => patch(sel.id, c)} />
                </div>
                <div className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-1">
                  <label className="block text-xs text-ink-muted">
                    <span className="flex justify-between">
                      Zoom <span className="tabular-nums">{Math.round(sel.zoom * 100)}%</span>
                    </span>
                    <input type="range" min={100} max={500} value={Math.round(sel.zoom * 100)} onChange={(e) => patch(sel.id, { zoom: Number(e.target.value) / 100 })} className="w-full accent-accent-600" />
                  </label>
                  <label className="block text-xs text-ink-muted">
                    <span className="flex justify-between">
                      Straighten <span className="tabular-nums">{sel.turn.toFixed(1)}°</span>
                    </span>
                    <input type="range" min={-150} max={150} value={Math.round(sel.turn * 10)} onChange={(e) => patch(sel.id, { turn: Number(e.target.value) / 10 })} className="w-full accent-accent-600" />
                  </label>
                  <div className="col-span-2 flex gap-1">
                    <Button className="h-7 text-xs" onClick={() => patch(sel.id, { zoom: 1, ox: 0, oy: 0, turn: 0 })}>
                      Reset framing
                    </Button>
                    <Button className="h-7 text-xs" onClick={() => patch(sel.id, { turn: ((sel.turn + 90 + 180) % 360) - 180 })}>
                      Turn 90°
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Size, paper and the sheet preview */}
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
            <label className="block">
              <span className={labelClass}>Photo size</span>
              <select className={cx(inputClass, 'h-8 py-0')} value={sizeId} onChange={(e) => setSizeId(e.target.value as typeof sizeId)}>
                {SIZES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {sizeId === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                {(['w', 'h'] as const).map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-xs text-ink-muted">
                    {k === 'w' ? 'Width' : 'Height'}
                    <input
                      type="number"
                      min={10}
                      max={200}
                      value={custom[k]}
                      onChange={(e) => setCustom((c) => ({ ...c, [k]: Math.max(5, Number(e.target.value) || 0) }))}
                      className={cx(inputClass, 'h-8 px-1.5')}
                    />
                    mm
                  </label>
                ))}
              </div>
            )}
            <label className="block">
              <span className={labelClass}>Paper</span>
              <select className={cx(inputClass, 'h-8 py-0')} value={paperId} onChange={(e) => setPaperId(e.target.value as typeof paperId)}>
                {PAPERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs text-ink-muted">
                Margin (mm)
                <input type="number" min={0} max={30} value={margin} onChange={(e) => setMargin(Math.max(0, Number(e.target.value) || 0))} className={cx(inputClass, 'mt-1 h-8 px-1.5')} />
              </label>
              <label className="block text-xs text-ink-muted">
                Gap (mm)
                <input type="number" min={0} max={20} value={gap} onChange={(e) => setGap(Math.max(0, Number(e.target.value) || 0))} className={cx(inputClass, 'mt-1 h-8 px-1.5')} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-[13px] text-ink">
              <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={cutLines} onChange={(e) => setCutLines(e.target.checked)} />
              Thin cutting lines
            </label>
            <label className="flex items-center gap-2 text-[13px] text-ink">
              <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={gray} onChange={(e) => setGray(e.target.checked)} />
              Black &amp; white
            </label>

            <div>
              <span className={labelClass}>Page 1{sheets > 1 ? ` of ${sheets}` : ''}</span>
              <SheetPreview paper={paper} size={size} gap={gap} grid={grid} photos={preview} cutLines={cutLines} />
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
