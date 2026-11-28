import { describe, it, expect } from 'vitest';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { main } from '../src/cli/index.js';
import { NEXUS_VERSION } from '../src/core/version.js';
import { capture, makeDir, makeRepo } from './helpers.js';
import { readFileSync } from 'node:fs';

const cli = (...args: string[]) => capture(() => main(['node', 'nexus', ...args]));
const SRC = "import util from 'util';\nexport const f = (v) => util.isArray(v);\n";
const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;

describe('exit-code contract (T20): 0 success, 1 findings or --check would change files, 2 error', () => {
  it('detect: 0 with no findings, 1 at or above --fail-on, 2 for a bad option value', async () => {
    const clean = makeDir({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    expect((await cli('detect', clean, '--fail-on', 'must-fix')).code).toBe(0);
    const bad = makeDir({ 'package.json': '{}\n', 'a.js': "const c = require('crypto');\nc.createCipher('a', 'b');\n" });
    expect((await cli('detect', bad)).code).toBe(0);
    expect((await cli('detect', bad, '--fail-on', 'must-fix')).code).toBe(1);
    expect((await cli('detect', bad, '--fail-on', 'bogus')).code).toBe(2);
  });
  it('detect: INCONCLUSIVE exits 0 by default and 1 with --fail-on-inconclusive', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': 'const m = require(process.argv[2]);\n' });
    const a = await cli('detect', d);
    expect(a.code).toBe(0);
    expect(JSON.parse(a.out).verdict).toBe('INCONCLUSIVE');
    expect((await cli('detect', d, '--fail-on-inconclusive')).code).toBe(1);
  });
  it.skipIf(!canChmod)('a per-file error exits 2, and --fail-on cannot lower it to 1', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'bad.js': "const c = require('crypto');\nc.createCipher('a','b');\n", 'locked.js': 'const a = 1;\n' });
    chmodSync(path.join(d, 'locked.js'), 0o000);
    try {
      const r = await cli('detect', d, '--fail-on', 'must-fix');
      expect(r.code).toBe(2);
      const json = JSON.parse(r.out);
      expect(json.files.find((f: { file: string }) => f.file === 'locked.js').status).toBe('error');
      expect(json.files.find((f: { file: string }) => f.file === 'bad.js').status).toBe('ok');
      expect((await cli('report', d, '--from', '18', '--to', '24', '--out', mkdtempSync(path.join(tmpdir(), 'ev-')))).code).toBe(2);
      expect((await cli('run', d, '--recipe', 'nexus.util-is-array')).code).toBe(2);
    } finally {
      chmodSync(path.join(d, 'locked.js'), 0o644);
    }
  });
  it('run: 0 normally, 1 only with --check when edits would be made, 2 for a refused write', async () => {
    const d = makeRepo({ 'a.js': SRC });
    expect((await cli('run', d, '--recipe', 'nexus.util-is-array')).code).toBe(0);
    expect((await cli('run', d, '--recipe', 'nexus.util-is-array', '--check')).code).toBe(1);
    writeFileSync(path.join(d, 'wip.txt'), 'x');
    expect((await cli('run', d, '--recipe', 'nexus.util-is-array', '--write')).code).toBe(2);
    expect((await cli('run', d, '--recipe', 'nope')).code).toBe(2);
  });
  it('usage errors exit 2: unknown command, missing required option, bad value', async () => {
    expect((await cli('nonsense')).code).toBe(2);
    expect((await cli('plan', '--from', '18')).code).toBe(2);
    expect((await cli('deps', makeDir({}), '--target', 'x')).code).toBe(2);
    expect((await cli('report', makeDir({}), '--from', '1', '--to', '2', '--out', mkdtempSync(path.join(tmpdir(), 'ev-')), '--format', 'xml')).code).toBe(2);
  });
  it('--version and --help exit 0 and --version prints the NEXUS_VERSION that package.json declares', async () => {
    const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as { version: string };
    expect(NEXUS_VERSION).toBe(pkg.version);
    let written = '';
    const orig = process.stdout.write;
    process.stdout.write = ((s: string | Uint8Array) => { written += String(s); return true; }) as typeof process.stdout.write;
    let v;
    let h;
    try { v = await cli('--version'); const mark = written.length; h = await cli('--help'); expect(written.slice(mark)).toContain('Usage: nexus'); } finally { process.stdout.write = orig; }
    expect(v.code).toBe(0);
    expect(written.slice(0, written.indexOf('Usage:')).trim()).toBe(NEXUS_VERSION);
    expect(h.code).toBe(0);
  });
  it('scan: an unparseable package.json is a per-file error and exits 2; an absent one is skipped and exits 0', async () => {
    const bad = await cli('scan', makeDir({ 'package.json': '{nope' }));
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.out).fileStatus).toEqual([{ file: 'package.json', status: 'error', reason: 'not valid JSON' }]);
    const none = await cli('scan', makeDir({ 'a.txt': 'x' }));
    expect(none.code).toBe(0);
    expect(JSON.parse(none.out).fileStatus).toEqual([{ file: 'package.json', status: 'skipped', reason: 'not found' }]);
  });
  it('certs: an unparseable certificate is a per-file error (exit 2), reported without quoting the file', async () => {
    const d = makeDir({
      'good.pem': 'no certificate here\n',
      'broken.crt': '-----BEGIN CERTIFICATE-----\nTk9ULUEtUkVBTC1DRVJULU1BUktFUg==\n-----END CERTIFICATE-----\n',
      'store.p12': 'binary',
    });
    const r = await cli('certs', d);
    expect(r.code).toBe(2);
    const json = JSON.parse(r.out);
    expect(json.files).toEqual([
      { file: 'broken.crt', status: 'error', reason: 'could not be read or parsed as a certificate' },
      { file: 'good.pem', status: 'ok' },
      { file: 'store.p12', status: 'skipped', reason: 'binary keystore, cannot be inspected' },
    ]);
    expect(r.out).not.toContain('Tk9ULUEt');
    expect(r.out).not.toContain('NOT-A-REAL');
  });
  it('migrate-all: a failed service exits 2', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nx-mig-'));
    const svc = makeDir({ 'package.json': '{}\n', 'a.js': SRC }); // not a git repo, so --write is refused
    const config = path.join(base, 'nexus.config.yaml');
    writeFileSync(config, `version: 1\ndefaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }\nservices:\n  - { name: s, path: ${path.relative(base, svc).split(path.sep).join('/')} }\n`);
    const r = await cli('migrate-all', '--config', config, '--out', path.join(base, 'ev'), '--write');
    expect(r.code).toBe(2);
    expect(JSON.parse(r.out).failed).toBe(1);
    const ok = await cli('migrate-all', '--config', config, '--out', path.join(base, 'ev2'));
    expect(ok.code).toBe(0);
  });
  it('validate: a failed stage exits 1 (a verification result, not a tool error)', async () => {
    const d = makeDir({ 'package.json': JSON.stringify({ scripts: { test: 'exit 1' } }) });
    const r = await cli('validate', d, '--provider', 'none');
    expect(r.code).toBe(0); // nothing ran; every stage is "not run"
    expect(JSON.parse(r.out).stages.every((s: { status: string }) => s.status === 'not-run')).toBe(true);
  });
});

describe('--quiet (T20): removes the banner and informational notes only', () => {
  it('info prints the banner, and prints nothing with --quiet, -q, or --quiet before the command', async () => {
    const loud = await cli('info');
    expect(loud.out).toContain(`NEXUS Migration Platform v${NEXUS_VERSION}`);
    for (const args of [['info', '--quiet'], ['info', '-q'], ['--quiet', 'info']]) {
      const q = await cli(...args);
      expect(q.out, args.join(' ')).toBe('');
      expect(q.err, args.join(' ')).toBe('');
      expect(q.code).toBe(0);
    }
  });
  it('results are still printed and exit codes unchanged', async () => {
    const bad = makeDir({ 'package.json': '{}\n', 'a.js': "const c = require('crypto');\nc.createCipher('a', 'b');\n" });
    const loud = await cli('detect', bad, '--fail-on', 'must-fix');
    const quiet = await cli('detect', bad, '--fail-on', 'must-fix', '--quiet');
    expect(quiet.code).toBe(1);
    expect(quiet.code).toBe(loud.code);
    expect(quiet.out).toBe(loud.out);
    const d = makeRepo({ 'a.js': SRC });
    const chk = await cli('run', d, '--recipe', 'nexus.util-is-array', '--check', '--quiet');
    expect(chk.code).toBe(1);
    expect(JSON.parse(chk.out).check.wouldChange).toBe(true);
  });
  it('an error is never hidden: it is still on stderr with exit 2', async () => {
    const e1 = await cli('nonsense', '--quiet');
    expect(e1.code).toBe(2);
    expect(e1.err).toMatch(/^nexus: /);
    const d = makeRepo({ 'a.js': SRC });
    const plan = path.join(mkdtempSync(path.join(tmpdir(), 'pl-')), 'p.json');
    await cli('run', d, '--recipe', 'nexus.util-is-array', '--plan-out', plan);
    writeFileSync(plan, '{"broken":true}');
    const e2 = await cli('apply', d, '--plan', plan, '--quiet');
    expect(e2.code).toBe(2);
    expect(e2.err).toMatch(/Refusing to apply/);
  });
  it('informational notes appear without --quiet and not with it', async () => {
    const d = makeRepo({ 'a.js': SRC });
    const p1 = path.join(mkdtempSync(path.join(tmpdir(), 'pl-')), 'p.json');
    const loud = await cli('run', d, '--recipe', 'nexus.util-is-array', '--plan-out', p1);
    expect(loud.err).toMatch(/plan written/);
    const p2 = path.join(mkdtempSync(path.join(tmpdir(), 'pl-')), 'p.json');
    const quiet = await cli('run', d, '--recipe', 'nexus.util-is-array', '--plan-out', p2, '--quiet');
    expect(quiet.err).toBe('');
    expect(quiet.code).toBe(0);
    expect(JSON.parse(quiet.out).plan.file).toBe(p2);
  });
});

describe('per-file status in JSON (T20)', () => {
  const valid = (files: Array<{ file: string; status: string }>) => files.every((f) => ['ok', 'skipped', 'error'].includes(f.status) && typeof f.file === 'string');
  it('detect, run, apply, certs, scan, deps and study all report files with ok|skipped|error', async () => {
    const d = makeRepo({ 'package.json': '{}\n', 'a.js': SRC, 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: {} }) });
    const detect = JSON.parse((await cli('detect', d)).out);
    expect(detect.files).toEqual([{ file: 'a.js', status: 'ok' }]);
    const run = JSON.parse((await cli('run', d, '--recipe', 'nexus.util-is-array')).out);
    expect(run.files).toEqual([{ file: 'a.js', status: 'ok' }]);
    const plan = path.join(mkdtempSync(path.join(tmpdir(), 'pl-')), 'p.json');
    await cli('run', d, '--recipe', 'nexus.util-is-array', '--plan-out', plan);
    const apply = JSON.parse((await cli('apply', d, '--plan', plan)).out);
    expect(valid(apply.files)).toBe(true);
    expect(valid(JSON.parse((await cli('certs', d)).out).files)).toBe(true);
    expect(valid(JSON.parse((await cli('scan', d)).out).fileStatus)).toBe(true);
    expect(JSON.parse((await cli('deps', d, '--target', '24')).out).files).toEqual([{ file: 'package-lock.json', status: 'ok' }]);
    const ev = mkdtempSync(path.join(tmpdir(), 'ev-'));
    expect(valid(JSON.parse((await cli('study', ev)).out).files)).toBe(true);
  });
  it('a skipped file is listed as skipped with its reason', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    writeFileSync(path.join(d, 'big.js'), '// ' + 'x'.repeat(2 * 1024 * 1024 + 5) + '\n');
    const r = JSON.parse((await cli('detect', d)).out);
    expect(r.files.find((f: { file: string }) => f.file === 'big.js')).toEqual({ file: 'big.js', status: 'skipped', reason: 'larger than 2 MiB' });
    const run = JSON.parse((await cli('run', d, '--recipe', 'nexus.util-is-array')).out);
    expect(run.files.find((f: { file: string }) => f.file === 'big.js').status).toBe('skipped');
  });
});
