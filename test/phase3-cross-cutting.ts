import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runCli, type CliRun, type RegisterFn, type RegisterFnProgramCtx } from './cli-harness.js';
import {
  createFsSpy, makeServiceCopy, seedsIn, snapshotTree, tempDir, toCrlf, treeChangesSince, walkFiles, REPO_ROOT,
} from './phase3-helpers.js';

/**
 * The generic cross-cutting acceptance tests C-01 to C-10 of the Phase 3 SPEC (section 0.9), reusable by every command (T40).
 *
 *   describeCrossCutting({
 *     name: 'inventory',
 *     command: ['inventory'],
 *     register: registerInventory,
 *     args: (dir) => [dir],            // arguments (after the command words) of a VALID run on a service directory
 *     out: { flag: '--out', kind: 'file' },
 *     sourceFiles: ['src/inventory', 'src/commands/inventory.ts', 'src/cli/register-inventory.ts'],
 *   });
 *
 * What each test does (all on temp copies; the fixtures are never written):
 *  C-01 `<command> --help` exits 0 and prints usage that names the command
 *  C-02 an unknown flag exits 2 and stderr starts with "nexus: "
 *  C-03 no directory argument: exits 2 and stdout is empty                         (needs takesDir)
 *  C-04 `--out` inside the service directory: exits 2 and the directory is byte-identical afterwards      (needs out)
 *  C-05 seeded secrets: run on secret-seed-service and node14-lockfile-v1 with --audit-log and --out; no seed in stdout, stderr, the out file or the audit file
 *  C-06 fs spy: no read call receives .env, .env.* or .npmrc (and the files are mode 000 where possible)
 *  C-07 network guard: the listed source files import none of http, https, net, dns, tls, dgram, child_process (source-level; dist is not needed)
 *  C-08 determinism: two runs give the same stdout and exit code
 *  C-09 CRLF and BOM: a copy of the service with CRLF text files and a BOM on package.json gives the same exit code and stdout
 *  C-10 a service directory with spaces and non-ASCII letters (`my service é`) gives the same exit code and stdout (directory names normalised)
 * A test that does not apply is passed in `skip` with the reason; it is then reported as skipped, never silently dropped.
 */
export type CrossCuttingId = 'C-01' | 'C-02' | 'C-03' | 'C-04' | 'C-05' | 'C-06' | 'C-07' | 'C-08' | 'C-09' | 'C-10';

export interface CrossCuttingOptions {
  /** Label for the describe block. */
  name: string;
  /** Command words, for example ['inventory'] or ['fleet', 'status']. */
  command: string[];
  register: RegisterFn | RegisterFnProgramCtx;
  registerStyle?: 'ctx' | 'program-ctx';
  /** Arguments after the command words of a valid run on `dir` (a service copy). Include required flags such as `--now`. */
  args: (dir: string) => string[];
  /** True (default) when the first positional argument is a directory (C-03 applies). */
  takesDir?: boolean;
  /** The output flag, when the command has one (C-04, C-05). */
  out?: { flag: string; kind: 'file' | 'dir' };
  /** Fixture used for C-08 to C-10 (default 'express-service'). */
  fixture?: string;
  /** Exit codes accepted as "the command ran" in C-05 and C-08 to C-10 (default [0, 1]). */
  okExits?: number[];
  /** Source files or directories (relative to the repository root) checked by C-07. */
  sourceFiles?: string[];
  /** Source files allowed to import a forbidden module (selftest spawns git). */
  networkAllow?: string[];
  /** C-09 and C-10 compare stdout after replacing the directory path with <dir>; give a function when more is needed (for example hashes of file bytes). */
  normalize?: (stdout: string, dir: string) => string;
  /** Environment variables set around the run (restored afterwards). */
  env?: Record<string, string>;
  /** Tests that do not apply, with the reason. */
  skip?: Partial<Record<CrossCuttingId, string>>;
}

const FORBIDDEN_MODULES = ['http', 'https', 'http2', 'net', 'dns', 'dns/promises', 'tls', 'dgram', 'child_process'];

/** Forbidden module specifiers imported (import, export-from, require, dynamic import) by a source text. Exported for tests. */
export function findNetworkImports(text: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g;
  for (const m of text.matchAll(re)) {
    const spec = m[2]!.replace(/^node:/, '');
    if (FORBIDDEN_MODULES.includes(spec)) out.push(m[2]!);
  }
  return out;
}

function listSource(rel: string): string[] {
  const abs = path.join(REPO_ROOT, rel);
  if (!existsSync(abs)) return [];
  if (!readdirSafe(abs)) return [rel];
  return walkFiles(abs).filter((f) => /\.(ts|js|mjs|cjs)$/.test(f)).map((f) => rel.replace(/\/$/, '') + '/' + f);
}
function readdirSafe(p: string): boolean { try { readdirSync(p); return true; } catch { return false; } }

function withEnv<T>(env: Record<string, string> | undefined, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env ?? {})) { saved[k] = process.env[k]; process.env[k] = v; }
  return fn().finally(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

export function describeCrossCutting(o: CrossCuttingOptions): void {
  const okExits = o.okExits ?? [0, 1];
  const takesDir = o.takesDir ?? true;
  const fixture = o.fixture ?? 'express-service';
  const run = (args: string[]): Promise<CliRun> => withEnv(o.env, () => runCli(o.register, [...o.command, ...args], { style: o.registerStyle ?? 'ctx' }));
  const test = (id: CrossCuttingId, title: string, fn: () => Promise<void> | void): void => {
    const reason = o.skip?.[id] ?? (id === 'C-03' && !takesDir ? 'the command takes no directory argument' : id === 'C-04' && !o.out ? 'the command has no output flag' : undefined);
    if (reason !== undefined) it.skip(`${id} ${title} [skipped: ${reason}]`, () => undefined);
    else it(`${id} ${title}`, fn);
  };
  const norm = (s: string, dir: string): string => (o.normalize ? o.normalize(s, dir) : s).split(dir).join('<dir>');
  const outArgs = (file: string): string[] => (o.out ? [o.out.flag, file] : []);

  describe(`cross-cutting C-01..C-10: ${o.name}`, () => {
    test('C-01', '--help exits 0 and prints usage', async () => {
      const r = await run(['--help']);
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toMatch(/Usage:/);
      expect(r.stdout).toContain(o.command[o.command.length - 1]!);
    });

    test('C-02', 'an unknown flag exits 2 and stderr starts with "nexus: "', async () => {
      const dir = makeServiceCopy(fixture);
      const r = await run([...o.args(dir), '--definitely-not-a-flag']);
      expect(r.exitCode).toBe(2);
      expect(r.stderr.startsWith('nexus: ')).toBe(true);
      expect(r.stdout).toBe('');
    });

    test('C-03', 'a missing directory argument exits 2 with an empty stdout', async () => {
      const r = await run([]);
      expect(r.exitCode).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.startsWith('nexus: ')).toBe(true);
    });

    test('C-04', '--out inside the service directory exits 2 and writes nothing', async () => {
      const dir = makeServiceCopy(fixture);
      const before = snapshotTree(dir);
      const target = o.out!.kind === 'dir' ? path.join(dir, 'nexus-out') : path.join(dir, 'nexus-out.json');
      const r = await run([...o.args(dir), ...outArgs(target)]);
      expect(r.exitCode).toBe(2);
      expect(r.stderr.startsWith('nexus: ')).toBe(true);
      expect(treeChangesSince(before, dir)).toEqual([]);
    });

    test('C-05', 'seeded secrets never appear in stdout, stderr, the out file or the audit log', async () => {
      for (const name of ['secret-seed-service', 'node14-lockfile-v1']) {
        const dir = makeServiceCopy(name);
        const work = tempDir('nx-p3-out-');
        const auditFile = path.join(work, 'audit.jsonl');
        const outFile = o.out ? path.join(work, o.out.kind === 'dir' ? 'out-dir' : 'out.json') : undefined;
        const r = await run([...o.args(dir), ...(outFile ? outArgs(outFile) : []), '--audit-log', auditFile]);
        expect(okExits, `${name}: the command refused or failed (exit ${r.exitCode}); stderr: ${r.stderr.slice(0, 300)}`).toContain(r.exitCode);
        const texts: Record<string, string | undefined> = { stdout: r.stdout, stderr: r.stderr };
        texts.audit = existsSync(auditFile) ? readFileSync(auditFile, 'utf8') : undefined;
        if (outFile && existsSync(outFile)) {
          for (const f of readdirSafe(outFile) ? walkFiles(outFile) : ['']) texts[`out:${f}`] = readFileSync(f === '' ? outFile : path.join(outFile, f), 'utf8');
        }
        expect(seedsIn(texts), name).toEqual([]);
        expect(seedsIn(texts, ['postgres://', 'db.invalid', '_authToken']), name).toEqual([]);
      }
    });

    test('C-06', 'no read call receives .env, .env.* or .npmrc', async () => {
      for (const name of ['secret-seed-service', 'node14-lockfile-v1']) {
        const dir = makeServiceCopy(name);
        const spy = createFsSpy();
        try {
          const r = await run(o.args(dir));
          expect(okExits, `${name}: exit ${r.exitCode}; stderr: ${r.stderr.slice(0, 300)}`).toContain(r.exitCode);
        } finally {
          spy.restore();
        }
        expect(spy.calls.length, 'the spy saw no fs read at all: it is not wired').toBeGreaterThan(0);
        expect(spy.forbiddenReads(), name).toEqual([]);
      }
    });

    test('C-07', 'no network or process module is imported by the command sources', () => {
      const files = (o.sourceFiles ?? []).flatMap(listSource);
      expect(files.length, 'give sourceFiles (the command, its register file and its library folder)').toBeGreaterThan(0);
      const bad: string[] = [];
      for (const f of files) {
        if ((o.networkAllow ?? []).includes(f)) continue;
        for (const spec of findNetworkImports(readFileSync(path.join(REPO_ROOT, f), 'utf8'))) bad.push(`${f} imports ${spec}`);
      }
      expect(bad).toEqual([]);
    });

    test('C-08', 'two runs on the same input give byte-identical stdout', async () => {
      const dir = makeServiceCopy(fixture);
      const a = await run(o.args(dir));
      const b = await run(o.args(dir));
      expect(okExits).toContain(a.exitCode);
      expect(b.exitCode).toBe(a.exitCode);
      expect(b.stdout).toBe(a.stdout);
      expect(b.stderr).toBe(a.stderr);
    });

    test('C-09', 'CRLF text files and a BOM on package.json give the same result', async () => {
      const lf = makeServiceCopy(fixture, { dirName: 'svc' });
      const crlf = makeServiceCopy(fixture, { dirName: 'svc' });
      for (const rel of walkFiles(crlf)) {
        if (!/\.(js|cjs|mjs|ts|json|ya?ml|md)$/.test(rel)) continue;
        const abs = path.join(crlf, rel);
        let text = toCrlf(readFileSync(abs, 'utf8'));
        if (rel === 'package.json') text = '\uFEFF' + text;
        writeFileSync(abs, text);
      }
      const a = await run(o.args(lf));
      const b = await run(o.args(crlf));
      expect(okExits).toContain(a.exitCode);
      expect(b.exitCode).toBe(a.exitCode);
      expect(norm(b.stdout, crlf)).toBe(norm(a.stdout, lf));
    });

    test('C-10', 'a directory name with spaces and non-ASCII letters works', async () => {
      const plain = makeServiceCopy(fixture, { dirName: 'svc' });
      const odd = makeServiceCopy(fixture, { dirName: 'my service \u00e9' });
      mkdirSync(odd, { recursive: true });
      const a = await run(o.args(plain));
      const b = await run(o.args(odd));
      expect(okExits).toContain(a.exitCode);
      expect(b.exitCode).toBe(a.exitCode);
      expect(norm(b.stdout, odd)).toBe(norm(a.stdout, plain));
    });
  });
}
