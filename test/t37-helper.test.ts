import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { ts } from 'ts-morph';
import { helperFunction, VERIFIED_ALGORITHMS } from '../src/recipes/suggest/createcipher-evp-helper.js';

/**
 * T37 evidence by execution for the generated legacyKeyIv helper (nexus.suggest.createcipher-evp-helper).
 *  - the key derivation is MD5 EVP_BytesToKey with no salt and one round (checked against the definition and a published value);
 *  - on a Node that still has crypto.createCipher (Node 20 and older) the helper path is byte-identical to createCipher for the 7 verified algorithms
 *    and decrypts what createCipher produced (this was also run on Node 16.20.2: 168 of 168, see HANDOFF);
 *  - the TypeScript form behaves the same as the JavaScript form.
 */
type Fn = (password: string | Buffer, keyLen: number, ivLen: number) => { key: Buffer; iv: Buffer };
const build = (typed: boolean): Fn => {
  const src = helperFunction('crypto', typed);
  const js = typed ? ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText : src;
  return new Function('crypto', `${js}\nreturn legacyKeyIv;`)(crypto) as Fn;
};
const md5 = (b: Buffer): Buffer => crypto.createHash('md5').update(b).digest();

describe('generated legacyKeyIv', () => {
  for (const typed of [false, true]) {
    const legacyKeyIv = build(typed);
    describe(typed ? 'TypeScript form' : 'JavaScript form', () => {
      it('is EVP_BytesToKey(md5, no salt, 1 round): D1 = MD5(pw), D2 = MD5(D1 + pw), ...', () => {
        const pw = Buffer.from('p@ss wörd', 'utf8');
        const d1 = md5(pw);
        const d2 = md5(Buffer.concat([d1, pw]));
        const d3 = md5(Buffer.concat([d2, pw]));
        const all = Buffer.concat([d1, d2, d3]);
        const { key, iv } = legacyKeyIv('p@ss wörd', 32, 16);
        expect(key.equals(all.subarray(0, 32))).toBe(true);
        expect(iv.equals(all.subarray(32, 48))).toBe(true);
      });
      it('first block of the key for "password" is the well known MD5 of "password"', () => {
        expect(legacyKeyIv('password', 16, 0).key.toString('hex')).toBe('5f4dcc3b5aa765d61d8327deb882cf99');
        expect(legacyKeyIv('password', 16, 0).iv).toHaveLength(0);
      });
      it('a Buffer password is used as is', () => {
        const bytes = Buffer.from([0, 255, 7, 8]);
        const a = legacyKeyIv(bytes, 24, 8);
        const d1 = md5(bytes);
        expect(a.key.subarray(0, 16).equals(d1)).toBe(true);
      });
      const hasOld = typeof (crypto as unknown as { createCipher?: unknown }).createCipher === 'function';
      it.skipIf(!hasOld)('byte-identical to crypto.createCipher and decrypts its output (only where createCipher still exists)', () => {
        const old = crypto as unknown as { createCipher(a: string, p: string | Buffer): crypto.Cipher; createDecipher(a: string, p: string | Buffer): crypto.Decipher };
        let n = 0;
        for (const [alg, [k, i]] of Object.entries(VERIFIED_ALGORITHMS)) {
          for (const pw of ['p@ss wörd', 'x', 'a'.repeat(200), Buffer.from([0, 255, 7, 8])]) {
            for (const pt of ['', 'hello bank', 'é'.repeat(100)]) {
              const c = old.createCipher(alg, pw);
              const a = Buffer.concat([c.update(pt, 'utf8'), c.final()]);
              const { key, iv } = legacyKeyIv(pw, k, i);
              const nw = crypto.createCipheriv(alg, key, i ? iv : null);
              const b = Buffer.concat([nw.update(pt, 'utf8'), nw.final()]);
              expect(b.equals(a), `${alg} ${String(pw).length} ${pt.length}`).toBe(true);
              const d = crypto.createDecipheriv(alg, key, i ? iv : null);
              expect(Buffer.concat([d.update(a), d.final()]).toString('utf8')).toBe(pt);
              n++;
            }
          }
        }
        expect(n).toBe(Object.keys(VERIFIED_ALGORITHMS).length * 12);
      });
      it('round-trips through createCipheriv and createDecipheriv for every verified algorithm', () => {
        for (const [alg, [k, i]] of Object.entries(VERIFIED_ALGORITHMS)) {
          const { key, iv } = legacyKeyIv('secret', k, i);
          const c = crypto.createCipheriv(alg, key, i ? iv : null);
          const ct = Buffer.concat([c.update('hello bank', 'utf8'), c.final()]);
          const d = crypto.createDecipheriv(alg, key, i ? iv : null);
          expect(Buffer.concat([d.update(ct), d.final()]).toString('utf8')).toBe('hello bank');
        }
      });
    });
  }
  it('both forms give the same bytes', () => {
    const a = build(false)('same', 32, 16);
    const b = build(true)('same', 32, 16);
    expect(a.key.equals(b.key) && a.iv.equals(b.iv)).toBe(true);
  });
});
