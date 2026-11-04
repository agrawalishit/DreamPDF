import { PasswordError, countPdfPages, decryptPdf, imageToPdf, readPermissions, newId, type ImageFit, type LockOptions, type Source } from '@dreampdf/engine';
import type { PickedFile } from './fileAccess';

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

/**
 * Turn a picked/dropped file into an engine Source. Images are converted to a
 * one-page PDF right away, so every document (and annotation) works the same way.
 * Throws a readable Error if unsupported.
 */
export interface Loaded {
  source: Source;
  path?: string;
  /** Original image, when the source was made from one. */
  image?: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' };
  /** The file needed a password (the source holds the unlocked bytes). */
  protection?: LockOptions;
}

export async function loadSource(file: PickedFile, imageFit: ImageFit, imageMargin?: number): Promise<Loaded> {
  const { name, bytes } = file;
  const id = newId('src');

  // "%PDF" may be preceded by a little junk; the spec allows it within the first 1 KB.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (head.includes('%PDF')) {
    try {
      return { source: { id, kind: 'pdf', name, bytes, pageCount: await countPdfPages(bytes, name) }, path: file.path };
    } catch (e) {
      if (!(e instanceof PasswordError)) throw e;
      // Files that only restrict printing/copying open without a password (as in any viewer).
      // Ones that really need one throw PasswordError again, and the caller asks for it.
      const plain = await decryptPdf(bytes, '', name);
      return { source: { id, kind: 'pdf', name, bytes: plain, pageCount: await countPdfPages(plain, name) }, path: file.path };
    }
  }

  let image: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null = null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) image = { bytes, mime: 'image/png' };
  else if (startsWith(bytes, [0xff, 0xd8, 0xff])) image = { bytes, mime: 'image/jpeg' };
  else {
    // WebP, GIF, BMP, ...: let the browser decode it and re-encode as PNG.
    const png = await reencodeAsPng(bytes).catch(() => null);
    if (png) image = { bytes: png, mime: 'image/png' };
  }
  if (!image) throw new Error(`"${name}" is not a PDF or a supported image.`);

  const pdf = await imageToPdf(image.bytes, image.mime, imageFit, imageMargin);
  return { source: { id, kind: 'pdf', name, bytes: pdf, pageCount: 1 }, image };
}

export async function reencodeAsPng(bytes: Uint8Array): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('encode failed');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Open a password-protected PDF with its password (throws PasswordError if it's wrong). */
export async function loadLocked(file: PickedFile, password: string): Promise<Loaded> {
  const plain = await decryptPdf(file.bytes, password, file.name);
  return {
    source: { id: newId('src'), kind: 'pdf', name: file.name, bytes: plain, pageCount: await countPdfPages(plain, file.name) },
    path: file.path,
    // Keep its print/copy/edit restrictions too when it's saved again.
    protection: { password, ...(await readPermissions(file.bytes)) },
  };
}

/**
 * Load many files; returns the ones that worked, readable errors for the rest, and the
 * password-protected ones (the caller asks for their passwords).
 */
export async function loadSources(
  files: PickedFile[],
  imageFit: ImageFit,
  imageMargin?: number,
): Promise<{ loaded: Loaded[]; errors: string[]; locked: PickedFile[] }> {
  const results = await Promise.allSettled(files.map((f) => loadSource(f, imageFit, imageMargin)));
  const loaded: Loaded[] = [];
  const errors: string[] = [];
  const locked: PickedFile[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') loaded.push(r.value);
    else if (r.reason instanceof PasswordError) locked.push(files[i]!);
    else errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
  });
  return { loaded, errors, locked };
}

export const stripExtension = (name: string) => name.replace(/\.[^.]+$/, '');

export const isImageName = (name: string) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
