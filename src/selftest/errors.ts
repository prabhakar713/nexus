import type { SelftestCode } from './types.js';

/** Thrown inside a check to end it with a specific code. The message is never used (SPEC 6.4: no free text in the document). */
export class CheckError extends Error {
  constructor(readonly code: SelftestCode, message: string = code) {
    super(message);
    this.name = 'CheckError';
  }
}

export class TimeoutError extends Error {
  constructor() {
    super('TIMEOUT');
    this.name = 'TimeoutError';
  }
}

const WRITE_ERRORS = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EBUSY', 'EMFILE', 'ENFILE', 'EDQUOT']);

/** Maps an OS error to a code from the fixed list. The OS error text is dropped, never copied. */
export function codeOf(e: unknown): SelftestCode {
  if (e instanceof CheckError) return e.code;
  if (e instanceof TimeoutError) return 'TIMEOUT';
  const c = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  if (c === 'ENAMETOOLONG') return 'ENAMETOOLONG';
  if (typeof c === 'string' && WRITE_ERRORS.has(c)) return 'NOT_WRITABLE';
  return 'UNEXPECTED_RESULT';
}
