export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

/** A PDF needs a password to open. `wrong` = a password was given and didn't work. */
export class PasswordError extends ExportError {
  constructor(
    readonly fileName: string,
    readonly wrong: boolean,
  ) {
    super(wrong ? `Wrong password for "${fileName}".` : `"${fileName}" is password-protected.`);
    this.name = 'PasswordError';
  }
}
