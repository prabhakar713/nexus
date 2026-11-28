// SYNTHETIC FIXTURE. ES module service. Not real code.
import limits from './limits.json' assert { type: 'json' };
import { createCipher } from 'node:crypto';
import { SlowBuffer } from 'node:buffer';
import util from 'node:util';
import url from 'node:url';

const PASSPHRASE = 'synthetic-passphrase-not-real';

export function encrypt(text) {
  const c = createCipher('aes-256-cbc', PASSPHRASE);
  return c.update(text, 'utf8', 'hex') + c.final('hex');
}

export function describe(u) {
  const parsed = url.parse(u);
  return util._extend({ max: limits.maxItems }, { host: parsed.host });
}

export function pad(n) {
  return new SlowBuffer(n);
}
