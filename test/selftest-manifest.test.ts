import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MANIFEST_NAME, buildManifest, parseManifest, verifyManifest } from '../src/selftest/manifest.js';
import { tempDir } from './phase3-helpers.js';

/**
 * T46 MANIFEST.sha256: buildManifest / verifyManifest (SPEC 6.3 ST-03, 8.3, risk R-09). The integrator's scripts/make-portable.mjs calls
 * buildManifest(out).text; these tests are the contract of that function.
 */
const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

function makeBundle(): string {
  const dir = tempDir('nx-manifest-', 'bundle');
  const put = (rel: string, data: string | Buffer): void => {
    const abs = path.join(dir, ...rel.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, data);
  };
  put('dist/cli/index.js', 'console.log(1);\n');
  put('dist/selftest/manifest.js', 'export {};\n');
  put('data/knowledge-base.json', '{"a":1}\r\n');
  put('data/with space/\u00e9.json', '{"b":2}');
  put('node_modules/pkg/index.js', 'module.exports = 1;\n');
  put('ops/README.md', '# ops\n');
  put('package.json', '{"name":"x"}\n');
  put('nexus.cmd', '@echo off\r\n');
  return dir;
}
const seal = (dir: string): void => writeFileSync(path.join(dir, MANIFEST_NAME), buildManifest(dir).text);

describe('buildManifest (T46)', () => {
  it('lists every regular file as "<sha256>  <posix path>", sorted by UTF-16 code unit, LF, final newline, without itself', () => {
    const dir = makeBundle();
    writeFileSync(path.join(dir, MANIFEST_NAME), 'old manifest that must not be listed\n');
    const m = buildManifest(dir);
    expect(m.entries.map((e) => e.path)).toEqual([
      'data/knowledge-base.json', 'data/with space/\u00e9.json', 'dist/cli/index.js', 'dist/selftest/manifest.js', 'nexus.cmd', 'node_modules/pkg/index.js', 'ops/README.md', 'package.json',
    ]);
    expect(m.text.endsWith('\n')).toBe(true);
    expect(m.text).not.toContain('\r');
    for (const line of m.text.trimEnd().split('\n')) expect(line).toMatch(/^[0-9a-f]{64} {2}\S/);
    const e = m.entries.find((x) => x.path === 'data/knowledge-base.json')!;
    expect(e.sha256).toBe(sha('{"a":1}\r\n')); // hashes bytes: CRLF is not normalised
    expect(m.text).toContain(`${e.sha256}  data/knowledge-base.json\n`);
    expect(m.text).not.toContain(MANIFEST_NAME);
  });

  it('is deterministic and does not write anything', () => {
    const dir = makeBundle();
    const a = buildManifest(dir).text;
    expect(buildManifest(dir).text).toBe(a);
    expect(() => readFileSync(path.join(dir, MANIFEST_NAME))).toThrow(); // building never creates the file
  });

  it.skipIf(process.platform === 'win32')('does not follow or list symbolic links', () => {
    const dir = makeBundle();
    symlinkSync(path.join(dir, 'package.json'), path.join(dir, 'node_modules', 'link.json'));
    symlinkSync(path.join(dir, 'dist'), path.join(dir, 'dist-link'));
    expect(buildManifest(dir).entries.some((e) => e.path.includes('link'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('refuses a file name with a line break (it would corrupt the format)', () => {
    const dir = makeBundle();
    writeFileSync(path.join(dir, 'bad\nname.txt'), 'x');
    expect(() => buildManifest(dir)).toThrow(/line break/);
  });

  it('an empty folder gives an empty manifest', () => {
    expect(buildManifest(tempDir('nx-manifest-empty-')).text).toBe('');
  });
});

describe('verifyManifest (T46)', () => {
  it('a freshly built manifest verifies: ok, present, valid, every file checked', () => {
    const dir = makeBundle();
    seal(dir);
    const v = verifyManifest(dir);
    expect(v).toMatchObject({ ok: true, present: true, valid: true, checked: 8, missing: [], changed: [], extra: [], problems: [] });
  });

  it('a folder without MANIFEST.sha256 is "not a bundle": present false, ok false, nothing thrown', () => {
    expect(verifyManifest(makeBundle())).toMatchObject({ ok: false, present: false, valid: false });
  });

  it('NEGATIVE: one changed byte is reported as changed', () => {
    const dir = makeBundle();
    seal(dir);
    writeFileSync(path.join(dir, 'dist', 'cli', 'index.js'), 'console.log(2);\n');
    const v = verifyManifest(dir);
    expect(v.ok).toBe(false);
    expect(v.changed).toEqual(['dist/cli/index.js']);
  });

  it('NEGATIVE: a removed file is reported as missing', () => {
    const dir = makeBundle();
    seal(dir);
    rmSync(path.join(dir, 'data', 'with space', '\u00e9.json'));
    const v = verifyManifest(dir);
    expect(v.ok).toBe(false);
    expect(v.missing).toEqual(['data/with space/\u00e9.json']);
  });

  it('NEGATIVE: an unlisted file inside dist, data, node_modules or ops is a mismatch (an injected module)', () => {
    for (const rel of ['dist/evil.js', 'data/extra.json', 'node_modules/pkg/postinstall.js', 'ops/hooks/extra.mjs']) {
      const dir = makeBundle();
      seal(dir);
      const abs = path.join(dir, ...rel.split('/'));
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, 'x');
      const v = verifyManifest(dir);
      expect(v.ok, rel).toBe(false);
      expect(v.extra, rel).toEqual([rel]);
    }
  });

  it('a file or folder the operator drops next to the bundle, and OS litter, does not fail the bundle', () => {
    const dir = makeBundle();
    seal(dir);
    writeFileSync(path.join(dir, 'selftest.json'), '{}');
    mkdirSync(path.join(dir, 'evidence'), { recursive: true });
    writeFileSync(path.join(dir, 'evidence', 'notes.txt'), 'x');
    writeFileSync(path.join(dir, 'dist', 'Thumbs.db'), 'x');
    writeFileSync(path.join(dir, 'data', 'desktop.ini'), 'x');
    expect(verifyManifest(dir)).toMatchObject({ ok: true, extra: [] });
  });

  it('tolerates a BOM, CRLF line ends and the "*" binary marker of sha256sum -b', () => {
    const dir = makeBundle();
    const text = buildManifest(dir).text;
    writeFileSync(path.join(dir, MANIFEST_NAME), '\uFEFF' + text.split('\n').join('\r\n'));
    expect(verifyManifest(dir).ok).toBe(true);
    writeFileSync(path.join(dir, MANIFEST_NAME), text.replace(/^([0-9a-f]{64}) {2}/gm, '$1 *'));
    expect(verifyManifest(dir).ok).toBe(true);
  });

  it('NEGATIVE: an invalid manifest is "present, not valid" with problems, never a crash', () => {
    const h = 'a'.repeat(64);
    const cases: Array<[string, string]> = [
      ['garbage', 'this is not a manifest\n'],
      ['empty', ''],
      ['short hash', `${'a'.repeat(63)}  package.json\n`],
      ['one space', `${h} package.json\n`],
      ['duplicate', `${h}  package.json\n${h}  package.json\n`],
      ['parent path', `${h}  ../outside.txt\n`],
      ['absolute path', `${h}  /etc/passwd\n`],
      ['drive path', `${h}  C:/Windows/x\n`],
      ['backslash', `${h}  dist\\cli\\index.js\n`],
      ['dot segment', `${h}  ./package.json\n`],
    ];
    for (const [label, body] of cases) {
      const dir = makeBundle();
      writeFileSync(path.join(dir, MANIFEST_NAME), body);
      const v = verifyManifest(dir);
      expect(v, label).toMatchObject({ ok: false, present: true, valid: false });
      expect(v.problems.length, label).toBeGreaterThan(0);
    }
  });

  it('parseManifest accepts upper-case hex and stores it lower-case', () => {
    const p = parseManifest(`${'AB'.repeat(32)}  a.txt\n`);
    expect(p.problems).toEqual([]);
    expect(p.entries).toEqual([{ path: 'a.txt', sha256: 'ab'.repeat(32) }]);
  });

  it('is compatible with the layout `sha256sum -c` reads: the hash of each listed file recomputed independently matches', () => {
    const dir = makeBundle();
    for (const e of buildManifest(dir).entries) expect(e.sha256).toBe(sha(readFileSync(path.join(dir, ...e.path.split('/')))));
  });
});
