import { EncryptedPDFError, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFStream } from '@cantoo/pdf-lib';
import { ExportError, PasswordError } from './errors';

export interface LockOptions {
  /** Needed to open the file. */
  password: string;
  /** What someone who opens it with `password` may do (default: everything). */
  allowPrinting?: boolean;
  allowCopying?: boolean;
  allowEditing?: boolean;
  /** Unlocks the restrictions; random when not given (nobody can lift them then). */
  ownerPassword?: string;
}

function randomPassword(): string {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** A copy of `bytes` that needs `password` to open (AES-256). */
export async function encryptPdf(bytes: Uint8Array, opts: LockOptions): Promise<Uint8Array> {
  if (!opts.password) throw new ExportError('Enter a password.');
  const doc = await PDFDocument.load(bytes);
  const restricted = opts.allowPrinting === false || opts.allowCopying === false || opts.allowEditing === false;
  const edit = opts.allowEditing !== false;
  doc.encrypt({
    userPassword: opts.password,
    // Without restrictions the owner password doesn't matter; with them it must differ.
    ownerPassword: opts.ownerPassword || (restricted ? randomPassword() : opts.password),
    permissions: {
      printing: opts.allowPrinting === false ? false : 'highResolution',
      copying: opts.allowCopying !== false,
      contentAccessibility: true,
      modifying: edit,
      annotating: edit,
      fillingForms: edit,
      documentAssembly: edit,
    },
  });
  return doc.save();
}

/**
 * pdf-lib decrypts every object on load but keeps the old security dictionary and the
 * original cross-reference/object streams around. Saved as they are, the old xref stream
 * still points at /Encrypt and readers think the file is locked. Drop them.
 */
function dropEncryptionLeftovers(doc: PDFDocument): void {
  const ctx = doc.context;
  const N = (s: string) => PDFName.of(s);
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : undefined;
    const type = dict?.lookup(N('Type'));
    const security = !!dict && dict.has(N('O')) && dict.has(N('U')) && dict.has(N('Filter')) && !(obj instanceof PDFStream);
    let junk = type === N('XRef') || type === N('ObjStm') || security;
    if (obj instanceof PDFInvalidObject) {
      const data = (obj as unknown as { data?: Uint8Array }).data;
      const text = data ? new TextDecoder('latin1').decode(data) : '';
      junk ||= /\/(XRef|Encrypt)\b/.test(text);
    }
    if (junk) ctx.delete(ref);
  }
}

/**
 * The permissions an encrypted PDF grants to people who open it with the user password
 * (from its /P flags), so they can be kept when it's saved again.
 */
export async function readPermissions(bytes: Uint8Array): Promise<Pick<LockOptions, 'allowPrinting' | 'allowCopying' | 'allowEditing'>> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const enc = doc.context.lookup(doc.context.trailerInfo.Encrypt);
    const p = enc instanceof PDFDict ? enc.lookup(PDFName.of('P')) : undefined;
    if (!(p instanceof PDFNumber)) return {};
    const bits = p.asNumber() | 0;
    return {
      allowPrinting: (bits & 4) !== 0,
      allowCopying: (bits & 16) !== 0,
      allowEditing: (bits & 8) !== 0,
    };
  } catch {
    return {};
  }
}

/** Whether a PDF is encrypted (needs a password, or has an owner-only password). */
export async function isEncryptedPdf(bytes: Uint8Array): Promise<boolean> {
  try {
    await PDFDocument.load(bytes, { parseSpeed: Infinity });
    return false;
  } catch (e) {
    return e instanceof EncryptedPDFError;
  }
}

/**
 * The same PDF without encryption. Tries an empty password first (files that only
 * restrict printing/copying open without one). Throws PasswordError if `password`
 * is missing or wrong.
 */
export async function decryptPdf(bytes: Uint8Array, password = '', name = 'file'): Promise<Uint8Array> {
  try {
    const doc = await PDFDocument.load(bytes, { password });
    dropEncryptionLeftovers(doc);
    return await doc.save();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof EncryptedPDFError || /password/i.test(msg)) throw new PasswordError(name, !!password);
    throw new ExportError(`"${name}" could not be unlocked (${msg}).`);
  }
}
