import { newId, textBoxHeightFor, type Annotation, type TextContent } from '@dreampdf/engine';
import { insertFiles, openFiles } from '../actions';
import { boxPoints } from '../components/MarkEditor';
import { readerApi } from '../components/ReadView';
import { getActiveDoc, useStore, type Doc } from '../store';
import { totalRotation, viewport, type Viewport } from './geometry';
import { markerOf, pastePages, whatToPaste } from './pageClipboard';
import { reencodeAsPng } from './sources';
import { textFontsReady } from './textFonts';
import { getPageInfo } from './thumbnails';

/** Pasted pictures start at their real size, but no bigger than this share of the page. */
const IMAGE_MAX_SHARE = 0.6;
const CSS_PX_TO_PT = 0.75;
/** Pasted text starts about this size, in a box of this width. */
const TEXT_SIZE = 12;
const TEXT_WIDTH = 360;
const TEXT_MAX_WIDTH_SHARE = 0.7;
const TEXT_MAX_HEIGHT_SHARE = 0.8;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The page being read, how it's shown, and the middle of what's visible of it. */
async function readerTarget(doc: Doc) {
  const page = doc.pages[doc.readIndex];
  const source = page && useStore.getState().sources.get(page.sourceId);
  if (!page || !source) return null;
  const info = await getPageInfo(source, page.pageIndex);
  const vp = viewport(info, totalRotation(info, page.rotation));
  const [cx, cy] = readerApi.viewCenter?.(doc.readIndex) ?? [vp.width / 2, vp.height / 2];
  return { page, vp, cx, cy };
}

/** Add a mark to a page and select it, ready to move. */
function place(pageId: string, mark: Annotation) {
  const s = useStore.getState();
  s.setAnnotations(pageId, (list) => [...list, mark]);
  s.selectMark({ pageId, id: mark.id, editing: false, session: newId('s') });
  if (s.tool !== 'text') s.setTool('pointer');
}

/** Box centred on (cx, cy), kept on the page. */
function centred(vp: Viewport, cx: number, cy: number, w: number, h: number) {
  const x = Math.max(0, Math.min(vp.width - w, cx - w / 2));
  const y = Math.max(0, Math.min(vp.height - h, cy - h / 2));
  return boxPoints(vp, x, y, w, h);
}

async function pasteText(doc: Doc, text: string) {
  const target = await readerTarget(doc);
  if (!target) return;
  await textFontsReady;
  const { page, vp, cx, cy } = target;
  const { font, align, color } = useStore.getState().textStyle;
  const content: TextContent = { text, font, align, size: TEXT_SIZE, bg: null, bgOpacity: 0 };
  const width = Math.min(TEXT_WIDTH, vp.width * TEXT_MAX_WIDTH_SHARE);
  // Beyond the tallest allowed it stays that tall and the text shrinks to fit.
  const height = Math.min(textBoxHeightFor(content, width), vp.height * TEXT_MAX_HEIGHT_SHARE);
  place(page.id, { id: newId('a'), kind: 'text', color, width: 0, points: centred(vp, cx, cy, width, height), text: content });
}

async function imageBytes(file: File): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.type === 'image/png' || file.type === 'image/jpeg') return { bytes, mime: file.type };
  return { bytes: await reencodeAsPng(bytes), mime: 'image/png' };
}

async function pasteImage(doc: Doc, file: File) {
  const target = await readerTarget(doc);
  if (!target) return;
  const { page, vp, cx, cy } = target;
  const { bytes, mime } = await imageBytes(file);
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  const { width, height } = bitmap;
  bitmap.close();
  const k = Math.min(CSS_PX_TO_PT, (vp.width * IMAGE_MAX_SHARE) / width, (vp.height * IMAGE_MAX_SHARE) / height);
  place(page.id, {
    id: newId('a'),
    kind: 'image',
    color: '#000000',
    width: 0,
    points: centred(vp, cx, cy, width * k, height * k),
    image: { bytes, mime, width, height, crop: { left: 0, top: 0, right: 0, bottom: 0 }, radius: 0, feather: 0, opacity: 1 },
  });
}

/** Pasted images become pages after the selection, else at the end (or a new tab). */
async function pasteImagePage(doc: Doc | undefined, file: File) {
  const picked = { name: 'Pasted image.png', bytes: new Uint8Array(await file.arrayBuffer()) };
  if (!doc) return openFiles([picked]);
  const { selected } = useStore.getState();
  const last = doc.pages.reduce((n, p, i) => (selected.has(p.id) ? i : n), -1);
  await insertFiles([picked], last >= 0 ? last + 1 : doc.pages.length);
}

/** Act on what's on the clipboard (see whatToPaste); true if it was used. */
export function pasteClipboard(data: DataTransfer): boolean {
  const doc = getActiveDoc();
  const file = [...data.files].find((f) => f.type.startsWith('image/'));
  const text = data.getData('text/plain').replace(/\s+$/, '');
  const s = useStore.getState();
  const what = whatToPaste({ marker: markerOf(data), held: s.pageClipboard?.id, text: !!text.trim(), image: !!file, reading: doc?.view === 'read' });
  const report = (work: Promise<unknown>) => void work.catch((e) => useStore.getState().toast('error', errorText(e)));

  if (what === 'pages') pastePages();
  else if (what === 'gone') s.toast('info', 'Those pages were copied before DreamPDF was last closed. Copy them again.');
  else if (what === 'text') report(pasteText(doc!, text));
  else if (what === 'image') report(doc?.view === 'read' ? pasteImage(doc, file!) : pasteImagePage(doc, file!));
  return what !== null;
}
