import { useEffect, useMemo, useState } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { newId, parsePageSelection, type ImageFit } from '@dreampdf/engine';
import { applyImageFit, imagesToPdf } from '../actions';
import { fileAccess, type PickedFile } from '../lib/fileAccess';
import { totalRotation, viewport } from '../lib/geometry';
import { stripExtension } from '../lib/sources';
import { getPageInfo } from '../lib/thumbnails';
import { savePagesAsImages, toolPages } from '../pageTools';
import { useActiveDoc, useStore } from '../store';
import { ImageDownIcon, ImageIcon, PlusIcon, XIcon } from './icons';
import { Thumb } from './PageCard';
import { Button, Dialog, IconButton, MarginPicker, Segmented, cx, inputClass, labelClass } from './ui';

type Scope = 'current' | 'selected' | 'all' | 'custom';

const DPIS = [
  { value: '96', label: 'Screen' },
  { value: '150', label: '150 DPI' },
  { value: '300', label: '300 DPI' },
  { value: '600', label: '600 DPI' },
] as const;

/** Save pages as PNG/JPG images. */
export function PdfToImagesDialog() {
  const doc = useActiveDoc();
  const sources = useStore((s) => s.sources);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);
  const pages = useMemo(() => doc?.pages ?? [], [doc]);
  const start = useMemo(() => toolPages(doc), [doc]);
  const selectedCount = useStore((s) => s.selected.size);
  const startIndex = Math.max(0, pages.indexOf(start[0]!));

  const [scope, setScope] = useState<Scope>(selectedCount > 1 ? 'selected' : 'current');
  const [ranges, setRanges] = useState('');
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [dpi, setDpi] = useState('150');
  const [quality, setQuality] = useState(90);
  const [base, setBase] = useState(() => (doc ? stripExtension(doc.name) : 'page'));
  const [pixels, setPixels] = useState<string | null>(null);

  const { indices, error } = useMemo((): { indices: number[]; error: string | null } => {
    if (scope === 'current') return { indices: [startIndex], error: null };
    if (scope === 'all') return { indices: pages.map((_, i) => i), error: null };
    if (scope === 'selected') {
      const sel = useStore.getState().selected;
      return { indices: pages.flatMap((p, i) => (sel.has(p.id) ? [i] : [])), error: null };
    }
    if (!ranges.trim()) return { indices: [], error: null };
    try {
      return { indices: parsePageSelection(ranges, pages.length), error: null };
    } catch (e) {
      return { indices: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [scope, ranges, pages, startIndex]);

  const first = pages[indices[0] ?? startIndex];
  const firstSource = first ? sources.get(first.sourceId) : undefined;
  useEffect(() => {
    if (!first || !firstSource) return;
    let alive = true;
    getPageInfo(firstSource, first.pageIndex).then((info) => {
      const vp = viewport(info, totalRotation(info, first.rotation), Number(dpi) / 72);
      if (alive) setPixels(`${Math.ceil(vp.width)} × ${Math.ceil(vp.height)} px`);
    });
    return () => {
      alive = false;
    };
  }, [first, firstSource, dpi]);

  if (!doc) return null;
  const n = indices.length;

  return (
    <Dialog
      title="Save pages as images"
      width="max-w-5xl"
      onClose={close}
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={n === 0}
            onClick={async () => {
              const ok = await savePagesAsImages(doc, {
                indices,
                format,
                dpi: Number(dpi),
                quality: quality / 100,
                baseName: base.trim().replace(/[\\/:*?"<>|]/g, '') || 'page',
              });
              if (ok) close();
            }}
          >
            <ImageDownIcon width={15} height={15} /> {n === 1 ? 'Save image…' : `Save ${n || ''} images…`}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_150px] gap-5">
        <div className="min-w-0 space-y-4">
          <div>
            <span className={labelClass}>Pages</span>
            <div className="space-y-1">
              {(
                [
                  ['current', `Page ${startIndex + 1}`],
                  ...(selectedCount > 1 ? ([['selected', `Selected pages (${selectedCount})`]] as const) : []),
                  ['all', `All pages (${pages.length})`],
                  ['custom', 'Pages…'],
                ] as [Scope, string][]
              ).map(([v, label]) => (
                <label key={v} className="flex h-7 cursor-pointer items-center gap-2 text-[13px] text-ink">
                  <input type="radio" name="img-scope" className="h-4 w-4 accent-accent-600" checked={scope === v} onChange={() => setScope(v)} />
                  {label}
                  {v === 'custom' && scope === 'custom' && (
                    <input
                      autoFocus
                      className={cx(inputClass, 'ml-1 h-7 flex-1')}
                      placeholder="e.g. 1-3, 7"
                      value={ranges}
                      onChange={(e) => setRanges(e.target.value)}
                    />
                  )}
                </label>
              ))}
            </div>
            {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
          </div>

          <div>
            <span className={labelClass}>Format</span>
            <Segmented
              value={format}
              onChange={setFormat}
              options={[
                { value: 'png', label: 'PNG · sharpest' },
                { value: 'jpg', label: 'JPG · smaller' },
              ]}
            />
            {format === 'jpg' && (
              <label className="mt-2 flex items-center gap-3 text-xs text-ink-muted">
                Quality
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="flex-1 accent-accent-600"
                />
                <span className="w-9 text-right tabular-nums">{quality}%</span>
              </label>
            )}
          </div>

          <div>
            <span className={labelClass}>Resolution</span>
            <Segmented value={dpi} onChange={setDpi} options={DPIS.map((d) => ({ value: d.value, label: d.label }))} />
            <p className="mt-1.5 text-xs text-ink-faint">
              {pixels ? `Page ${(indices[0] ?? startIndex) + 1}: ${pixels}` : ' '}
              {Number(dpi) >= 300 ? ' · good for printing' : ''}
            </p>
          </div>

          <div>
            <label className={labelClass} htmlFor="img-base">
              File name
            </label>
            <input id="img-base" className={inputClass} value={base} onChange={(e) => setBase(e.target.value)} />
            <p className="mt-1.5 truncate text-xs text-ink-faint">
              {n > 0 ? `${base || 'page'}_p${(indices[0] ?? 0) + 1}.${format}${n > 1 ? ` … (${n} files, into a folder you choose)` : ''}` : ' '}
            </p>
          </div>
        </div>

        <div className="flex flex-col items-center gap-2 pt-5">
          {first && <Thumb source={firstSource} page={first} size={150} numbers={doc.numbers && { opts: doc.numbers, index: indices[0] ?? startIndex, count: pages.length }} className="rounded-lg bg-sunken" />}
          <span className="text-xs text-ink-faint">{n > 1 ? `First of ${n}` : `Page ${(indices[0] ?? startIndex) + 1}`}</span>
        </div>
      </div>
    </Dialog>
  );
}

interface PickedImage extends PickedFile {
  id: string;
  url: string;
}

function ImageTile({ img, index, onRemove }: { img: PickedImage; index: number; onRemove(): void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: img.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('group relative rounded-lg bg-tile p-1.5', isDragging && 'z-10 shadow-xl ring-2 ring-accent-500')}
    >
      <div className="grid h-28 cursor-grab touch-none place-items-center overflow-hidden rounded active:cursor-grabbing" {...attributes} {...listeners}>
        <img src={img.url} alt="" draggable={false} className="max-h-full max-w-full object-contain shadow-sm" />
      </div>
      <div className="mt-1 flex items-center gap-1 text-xs">
        <span className="font-medium text-ink-muted tabular-nums">{index + 1}</span>
        <span className="min-w-0 flex-1 truncate text-ink-faint" title={img.name}>
          {img.name}
        </span>
      </div>
      <IconButton
        label={`Remove ${img.name}`}
        className="absolute top-2 right-2 h-6 w-6 bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-black/80 focus-visible:opacity-100"
        onClick={onRemove}
      >
        <XIcon width={13} height={13} />
      </IconButton>
    </li>
  );
}

/** Pick images, put them in order, and make a PDF with one page each. */
export function ImagesToPdfDialog() {
  const setDialog = useStore((s) => s.setDialog);
  const imageFit = useStore((s) => s.imageFit);
  const savedMargin = useStore((s) => s.imageMargin);
  const close = () => setDialog(null);
  const [margin, setMargin] = useState(savedMargin);
  const [images, setImages] = useState<PickedImage[]>([]);
  const [fit, setFit] = useState<ImageFit>(imageFit);
  useEffect(() => () => images.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    const files = await fileAccess.pickFiles({ imagesOnly: true }).catch(() => []);
    setImages((cur) => [
      ...cur,
      ...files.map((f, i) => ({
        ...f,
        // Android's photo picker hides real names ("1000155426.png"): number them in picking order.
        name: /^\d{5,}\.\w+$/.test(f.name) ? `Photo ${cur.length + i + 1}${f.name.slice(f.name.lastIndexOf('.'))}` : f.name,
        id: newId('img'),
        url: URL.createObjectURL(new Blob([f.bytes as BlobPart])),
      })),
    ]);
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setImages((cur) => arrayMove(cur, cur.findIndex((i) => i.id === e.active.id), cur.findIndex((i) => i.id === e.over!.id)));
  };
  const sortByName = () => setImages((cur) => [...cur].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));

  return (
    <Dialog
      title="Images to PDF"
      width="max-w-6xl"
      onClose={close}
      footer={
        <>
          <Button variant="outline" className="mr-auto" onClick={add}>
            <PlusIcon width={15} height={15} /> Add images…
          </Button>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={images.length === 0}
            onClick={async () => {
              const s = useStore.getState();
              if (fit !== s.imageFit || margin !== s.imageMargin) await applyImageFit(fit, margin);
              if (await imagesToPdf(images)) close();
            }}
          >
            <ImageIcon width={15} height={15} /> Create PDF ({images.length} page{images.length === 1 ? '' : 's'})
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-xs font-medium text-ink-muted">Page size</span>
        <Segmented
          value={fit}
          onChange={setFit}
          options={[
            { value: 'a4', label: 'Fit on A4' },
            { value: 'original', label: 'Same size as image' },
          ]}
        />
        <span className="flex-1" />
        {images.length > 1 && !images.every((i) => /^Photo \d+\./.test(i.name)) && (
          <Button className="text-xs text-ink-muted" onClick={sortByName}>
            Sort by name
          </Button>
        )}
      </div>
      <div className="mb-3">
        <MarginPicker value={margin} disabled={fit !== 'a4'} onChange={setMargin} />
      </div>
      {images.length === 0 ? (
        <button
          type="button"
          onClick={add}
          className="grid w-full place-items-center gap-2 rounded-xl border-2 border-dashed border-line-strong px-6 py-14 text-center hover:border-accent-500 hover:bg-accent-500/5"
        >
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-pink-500/12 text-pink-500">
            <ImageIcon width={22} height={22} />
          </span>
          <span className="text-[14px] font-medium text-ink">Choose images</span>
          <span className="text-xs text-ink-faint">PNG, JPG, WebP, GIF or BMP. Each image becomes one page.</span>
        </button>
      ) : (
        <>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={images.map((i) => i.id)} strategy={rectSortingStrategy}>
              <ul className="grid max-h-[62vh] grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2 overflow-y-auto p-0.5">
                {images.map((img, i) => (
                  <ImageTile
                    key={img.id}
                    img={img}
                    index={i}
                    onRemove={() => {
                      URL.revokeObjectURL(img.url);
                      setImages((cur) => cur.filter((x) => x.id !== img.id));
                    }}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <p className="mt-2 text-xs text-ink-faint">Drag images to change the page order. The PDF opens as a new tab; save it from there.</p>
        </>
      )}
    </Dialog>
  );
}
