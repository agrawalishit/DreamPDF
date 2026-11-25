import { IS_PHONE } from '../lib/phone';
import { useEffect, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { openFiles, startMerge } from '../actions';
import { fileAccess } from '../lib/fileAccess';
import { useStore, type Doc } from '../store';
import { FileIcon, FolderIcon, GripIcon, MergeIcon } from './icons';
import { EASE_OUT, SPEED } from './parts/motion';
import { DialogButtons } from './parts/DialogButtons';
import { Dialog, cx } from './ui';

interface Row {
  docId: string;
  checked: boolean;
}

function MergeRow({ row, index, doc, onToggle }: { row: Row; index: number; doc: Doc; onToggle(checked: boolean): void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.docId,
    transition: { duration: SPEED.mid, easing: EASE_OUT },
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx(
        'relative flex items-center gap-3 border-b border-line bg-elevated px-2 py-2 last:border-b-0',
        isDragging && 'z-10 rounded-lg shadow-xl shadow-black/25 ring-1 ring-accent-500',
        !row.checked && !isDragging && 'opacity-55',
      )}
    >
      <button
        type="button"
        aria-label={`Drag to reorder ${doc.name}`}
        className="grid h-8 w-6 cursor-grab touch-none place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripIcon width={16} height={16} />
      </button>
      <input
        type="checkbox"
        className="h-4 w-4 accent-accent-600"
        checked={row.checked}
        aria-label={`Include ${doc.name}`}
        onChange={(e) => onToggle(e.target.checked)}
      />
      <span className="w-5 text-right text-xs text-ink-faint tabular-nums">{index + 1}</span>
      <span className="text-ink-muted">
        {doc.kind === 'merge' ? <MergeIcon width={16} height={16} /> : <FileIcon width={16} height={16} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-ink">{doc.name}</span>
        <span className="block text-xs text-ink-faint">
          {doc.pages.length} page{doc.pages.length === 1 ? '' : 's'}
        </span>
      </span>
    </li>
  );
}

/** Step 1 of merging: choose open files (and/or files from disk) and drag them into order. */
export function MergeDialog() {
  const docs = useStore((s) => s.docs);
  const setDialog = useStore((s) => s.setDialog);
  const close = () => setDialog(null);

  // Open files start checked (earlier merges unchecked); newly opened files get appended checked.
  const [rows, setRows] = useState<Row[]>(() => docs.map((d) => ({ docId: d.id, checked: d.kind === 'file' })));
  useEffect(() => {
    setRows((cur) => {
      const known = new Set(cur.map((r) => r.docId));
      const live = new Set(docs.map((d) => d.id));
      const added = docs.filter((d) => !known.has(d.id)).map((d) => ({ docId: d.id, checked: true }));
      return [...cur.filter((r) => live.has(r.docId)), ...added];
    });
  }, [docs]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setRows((cur) => {
      const from = cur.findIndex((r) => r.docId === e.active.id);
      const to = cur.findIndex((r) => r.docId === e.over!.id);
      return arrayMove(cur, from, to);
    });
  };

  const chosen = rows.filter((r) => r.checked);
  const pageTotal = chosen.reduce((n, r) => n + (docs.find((d) => d.id === r.docId)?.pages.length ?? 0), 0);

  return (
    <Dialog
      title="Merge PDFs"
      onClose={close}
      footer={
        <DialogButtons
          start={{
            label: IS_PHONE ? 'Add from phone…' : 'Add from computer…',
            icon: <FolderIcon className="size-icon-md" />,
            onClick: async () => openFiles(await fileAccess.pickFiles()),
          }}
          onCancel={close}
          main={{
            label: `Merge ${chosen.length || ''} file${chosen.length === 1 ? '' : 's'}`,
            icon: <MergeIcon className="size-icon-md" />,
            disabled: chosen.length === 0,
            onClick: () => {
              startMerge(chosen.map((r) => r.docId));
              close();
            },
          }}
        />
      }
    >
      <p className="mb-3 text-[13px] text-ink-muted">
        Drag files into order and untick any you don't want. You can still reorder, delete and insert pages afterwards.
      </p>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-[13px] text-ink-muted">
          No files are open yet. Use <strong className="font-medium text-ink">{IS_PHONE ? 'Add from phone' : 'Add from computer'}</strong> to choose some.
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={rows.map((r) => r.docId)} strategy={verticalListSortingStrategy}>
            <ul className="rounded-lg border border-line">
              {rows.map((r, i) => {
                const d = docs.find((x) => x.id === r.docId);
                return d ? (
                  <MergeRow
                    key={r.docId}
                    row={r}
                    index={i}
                    doc={d}
                    onToggle={(checked) => setRows((cur) => cur.map((x) => (x.docId === r.docId ? { ...x, checked } : x)))}
                  />
                ) : null;
              })}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {chosen.length > 0 && (
        <p className="mt-2 text-xs text-ink-faint">
          Result: {pageTotal} page{pageTotal === 1 ? '' : 's'} in a new "Merged" document.
        </p>
      )}
    </Dialog>
  );
}
