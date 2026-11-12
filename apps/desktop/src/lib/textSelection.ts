/**
 * Smooth text selection over pdf.js text layers, the way pdf.js's own viewer does it.
 *
 * A text layer is absolutely placed spans with gaps between them. Dragging a selection
 * handle (or the mouse) over a gap makes Chrome jump the selection to odd places. Each
 * layer gets an invisible "end of content" block that, while the layer has a selection,
 * covers the whole page and is moved right next to the end being dragged, so the gaps
 * resolve to that spot instead.
 */

const layers = new Map<HTMLElement, HTMLElement>();
let prevRange: Range | null = null;
let listening = false;

function reset(end: HTMLElement, layer: HTMLElement) {
  layer.append(end);
  end.style.width = '';
  end.style.height = '';
  layer.classList.remove('selecting');
}

function onSelectionChange() {
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0) {
    layers.forEach(reset);
    prevRange = null;
    return;
  }
  const active = new Set<HTMLElement>();
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i);
    for (const layer of layers.keys()) if (!active.has(layer) && range.intersectsNode(layer)) active.add(layer);
  }
  for (const [layer, end] of layers) {
    if (active.has(layer)) layer.classList.add('selecting');
    else reset(end, layer);
  }

  const range = sel.getRangeAt(0);
  // Which end moved: if the end stayed put, it's the start being dragged.
  const modifyStart =
    !!prevRange &&
    (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
  let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
  if (anchor?.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
  const el = anchor instanceof HTMLElement ? anchor : null;
  const layer = el?.parentElement?.closest<HTMLElement>('.textLayer') ?? null;
  const end = layer ? layers.get(layer) : undefined;
  if (el && layer && end && el.parentElement) {
    end.style.width = layer.style.width;
    end.style.height = layer.style.height;
    el.parentElement.insertBefore(end, modifyStart ? el : el.nextSibling);
  }
  prevRange = range.cloneRange();
}

/** Give a freshly rendered text layer its end-of-content block. Returns the clean-up. */
export function registerTextLayer(layer: HTMLElement): () => void {
  if (!listening) {
    listening = true;
    document.addEventListener('selectionchange', onSelectionChange);
  }
  const end = document.createElement('div');
  end.className = 'endOfContent';
  layer.append(end);
  layers.set(layer, end);
  return () => {
    layers.delete(layer);
  };
}

/** The selected text inside the reader's text layers, or null. */
export function readerSelection(): { text: string; range: Range } | null {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  // Inside one text layer, or spanning pages of the reader.
  if (!el?.closest('.textLayer') && !el?.querySelector('.textLayer')) return null;
  const text = sel.toString();
  return text.trim() ? { text, range } : null;
}
