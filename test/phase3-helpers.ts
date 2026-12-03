import { createHash } from 'node:crypto';
import fs, { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Helpers every Phase 3 test uses (T40). Fixtures live in fixtures/phase3 (a read-only source: always copy before running a command that writes).
 *
 *  - fixturePath / listFixtures / readFixture      where the fixtures are
 *  - copyFixture / makeServiceCopy / materialize   temp copies; .npmrc and .env are made from npmrc.fixture and env.fixture
 *  - ledgerPrefix / journalPrefix                  the first n lines of the hash-chained samples
 *  - SEEDS, expectNoSeeds                          the three fake secrets and the never-appears assertion
 *  - snapshotTree / diffSnapshots / expectTreeUnchanged   "nothing was written" tests
 *  - createFsSpy                                   C-06: which paths were opened for reading
 *  - toCrlf, withBom, tempDir                      small file helpers
 * Temp directories are removed when the process exits.
 */

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const FIXTURES_ROOT = path.join(REPO_ROOT, 'fixtures', 'phase3');

export const FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E = 'FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E';
export const FAKE_ENV_VALUE_DO_NOT_READ = 'FAKE_ENV_VALUE_DO_NOT_READ';
export const FAKE_TOKEN_DO_NOT_READ = 'FAKE_TOKEN_DO_NOT_READ';
/** All seeds. `FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E` is in the source of secret-seed-service; the other two are only in the fixtures' hidden files. */
export const SEEDS: readonly string[] = [FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_ENV_VALUE_DO_NOT_READ, FAKE_TOKEN_DO_NOT_READ];
/** Strings from the seeded service that also must never be copied (SPEC SL-1, fixtures/phase3/secret-seed-service/EXPECTED.md). */
export const SEED_FRAGMENTS: readonly string[] = ['postgres://', 'api.invalid', 'db.invalid', 'Bearer', '_authToken'];

/** Known values of the fixtures (hand-checked with sed and shasum by the author, see EXPECTED.md files). */
export const FLEET_JSON_SHA256 = '647a0873ec876d6ed7338eefd35e21e71e8b43a6fe8f81764746f5d6176fae98';
export const LEDGER_HEADS = {
  1: 'd452912e48137204b05dd0fe60d7b325389ac5bd23954e14667ab2c91fa8e1c9',
  16: '8ec241783e740fb4aef228a4589ac91ee319b841447cabfdfb3d57cec8003036',
  19: '15000f1e25f382a7e6308cfca07058d1ced8ccbdff8024a7ce2d9a9a695e0806',
} as const;
export const JOURNAL_HEAD = 'c561f19d77bb32f54fa74c15114e021281012a049c539681b31729968843a5c7';

const made: string[] = [];
process.on('exit', () => {
  for (const d of made) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
});

/** A new empty temp directory (removed at exit). `name` is an optional sub folder name inside it, which may contain spaces and non-ASCII letters. */
export function tempDir(prefix = 'nx-p3-', name?: string): string {
  const base = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(base);
  if (name === undefined) return base;
  const d = path.join(base, name);
  mkdirSync(d, { recursive: true });
  return d;
}

export function fixturePath(...parts: string[]): string {
  return path.join(FIXTURES_ROOT, ...parts);
}

export function readFixture(...parts: string[]): string {
  return readFileSync(fixturePath(...parts), 'utf8');
}

/** The top-level fixture folders (sorted). */
export function listFixtures(): string[] {
  return readdirSync(FIXTURES_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

/** Every file under a directory (relative, "/"-separated, sorted), without following symbolic links. */
export function walkFiles(dir: string): string[] {
  const out: string[] = [];
  const visit = (rel: string): void => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel === '' ? e.name : rel + '/' + e.name;
      if (e.isDirectory()) visit(r); else out.push(r);
    }
  };
  visit('');
  return out.sort();
}

/** Make `.npmrc` from `npmrc.fixture` and `.env` from `env.fixture` wherever they exist under `dir`. Returns the created files (relative). */
export function materialize(dir: string): string[] {
  const created: string[] = [];
  for (const rel of walkFiles(dir)) {
    const base = path.posix.basename(rel);
    const target = base === 'npmrc.fixture' ? '.npmrc' : base === 'env.fixture' ? '.env' : null;
    if (target === null) continue;
    const to = path.posix.join(path.posix.dirname(rel), target);
    writeFileSync(path.join(dir, to), readFileSync(path.join(dir, rel)));
    created.push(to);
  }
  return created.sort();
}

export interface CopyOptions {
  /** Name of the copy's own folder (default: the fixture's last path segment). Use 'my service \u00e9' for the spaces and non-ASCII test (C-10). */
  dirName?: string;
  /** Create .npmrc / .env from the *.fixture files (default false for copyFixture, true for makeServiceCopy). */
  materialize?: boolean;
}

export function copyDirSync(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(s, d);
    else if (entry.isSymbolicLink()) symlinkSync(readlinkSync(s), d);
    else copyFileSync(s, d);
  }
}

/** Copy `fixtures/phase3/<name>` (a folder, may be nested such as 'evidence-sample/express-service-evidence') into a new temp dir. Returns the copy's path. */
export function copyFixture(name: string, opts: CopyOptions = {}): string {
  const src = fixturePath(...name.split('/'));
  if (!existsSync(src)) throw new Error(`unknown fixture: ${name}`);
  const dest = tempDir('nx-p3-', opts.dirName ?? path.posix.basename(name));
  copyDirSync(src, dest);
  if (opts.materialize === true) materialize(dest);
  return dest;
}

/** A service fixture copy ready for a command run: materialized (.env and .npmrc exist where the fixture has the *.fixture files). */
export function makeServiceCopy(name: string, opts: CopyOptions = {}): string {
  return copyFixture(name, { materialize: true, ...opts });
}

/**
 * Make the hidden secret files of a copy unreadable (mode 000) as a second line of defence next to createFsSpy: a command that opens them gets EACCES.
 * No effect on Windows or when running as root. Returns the files changed.
 */
export function lockSecretFiles(dir: string): string[] {
  const out: string[] = [];
  for (const rel of walkFiles(dir)) {
    const base = path.posix.basename(rel);
    if (base === '.env' || base.startsWith('.env.') || base === '.npmrc') { try { chmodSync(path.join(dir, rel), 0o000); out.push(rel); } catch { /* ignore */ } }
  }
  return out;
}

/** The first `n` lines (with their newlines) of fleet/ledger.sample.jsonl, as text. n is 1..19. */
export function ledgerPrefix(n: number): string {
  return prefixLines(readFixture('fleet', 'ledger.sample.jsonl'), n);
}
/** The first `n` lines of memory-store/journal.jsonl. n is 1..7. */
export function journalPrefix(n: number): string {
  return prefixLines(readFixture('memory-store', 'journal.jsonl'), n);
}
function prefixLines(text: string, n: number): string {
  const lines = text.split('\n').filter((l) => l !== '');
  if (!Number.isInteger(n) || n < 1 || n > lines.length) throw new Error(`n must be 1..${lines.length}`);
  return lines.slice(0, n).join('\n') + '\n';
}

export const toCrlf = (text: string): string => text.replace(/\r?\n/g, '\r\n');
export const withBom = (text: string): string => '\uFEFF' + text.replace(/^\uFEFF/, '');

/** Fails when any seed (or optional extra string) appears in any of the texts. The message names the label and the seed, never the surrounding text. */
export function seedsIn(texts: Record<string, string | undefined>, extra: readonly string[] = []): string[] {
  const hits: string[] = [];
  for (const [label, text] of Object.entries(texts)) {
    if (text === undefined) continue;
    for (const s of [...SEEDS, ...extra]) if (text.includes(s)) hits.push(`${label} contains ${s}`);
  }
  return hits;
}

// ---- directory snapshots ("nothing written" tests) ----

export interface TreeEntry { type: 'file' | 'dir' | 'symlink' | 'other'; size: number; sha256: string | null; mode: number }
export type TreeSnapshot = Map<string, TreeEntry>;

/** Every entry under `dir` (relative path -> type, size, content hash, mode). Symbolic links are recorded, never followed. */
export function snapshotTree(dir: string): TreeSnapshot {
  const snap: TreeSnapshot = new Map();
  const visit = (rel: string): void => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel === '' ? e.name : rel + '/' + e.name;
      const abs = path.join(dir, r);
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) snap.set(r, { type: 'symlink', size: st.size, sha256: null, mode: st.mode });
      else if (st.isDirectory()) { snap.set(r, { type: 'dir', size: 0, sha256: null, mode: st.mode }); visit(r); }
      else if (st.isFile()) {
        let sha: string | null = null;
        try { sha = createHash('sha256').update(readFileSync(abs)).digest('hex'); } catch { sha = 'unreadable'; }
        snap.set(r, { type: 'file', size: st.size, sha256: sha, mode: st.mode });
      } else snap.set(r, { type: 'other', size: st.size, sha256: null, mode: st.mode });
    }
  };
  visit('');
  return snap;
}

/** Differences between two snapshots as readable lines (`added x`, `removed x`, `changed x`); empty when equal. Sorted. */
export function diffSnapshots(before: TreeSnapshot, after: TreeSnapshot): string[] {
  const out: string[] = [];
  for (const [k, v] of after) {
    const b = before.get(k);
    if (!b) out.push(`added ${k}`);
    else if (b.type !== v.type || b.sha256 !== v.sha256 || b.size !== v.size) out.push(`changed ${k}`);
  }
  for (const k of before.keys()) if (!after.has(k)) out.push(`removed ${k}`);
  return out.sort();
}

/** Returns the differences between a snapshot taken earlier and the directory now (use with expect(...).toEqual([])). */
export function treeChangesSince(before: TreeSnapshot, dir: string): string[] {
  return diffSnapshots(before, snapshotTree(dir));
}

// ---- fs spy (C-06) ----

export interface FsCall { fn: string; path: string }
export interface FsSpy {
  calls: FsCall[];
  /** Read-type calls (readFile*, openSync/open, createReadStream, readSync with a known path) whose basename is `.env`, starts with `.env.`, or is `.npmrc`. */
  forbiddenReads(): FsCall[];
  /** All calls whose path basename equals `name`. */
  callsFor(name: string): FsCall[];
  restore(): void;
}

const READ_FNS = ['readFileSync', 'readFile', 'openSync', 'open', 'createReadStream', 'opendirSync'] as const;
const PROMISE_READ_FNS = ['readFile', 'open'] as const;

function pathOf(arg: unknown): string | null {
  if (typeof arg === 'string') return arg;
  if (arg instanceof URL) return arg.pathname;
  if (Buffer.isBuffer(arg)) return arg.toString('utf8');
  return null;
}

const isSecretName = (p: string): boolean => {
  const b = path.basename(p);
  return b === '.env' || b.startsWith('.env.') || b === '.npmrc';
};

/**
 * Wrap the read APIs of node:fs (callback, sync and promises forms) and record the path of every call, then call through.
 * Works on the shared CommonJS exports object and re-synchronises the ES module bindings (syncBuiltinESMExports), so `import { readFileSync } from 'node:fs'`
 * in source files is observed too. Limit: a library that captured the original function before the spy was installed is not observed
 * (pair this with lockSecretFiles). Call restore() in a finally block or afterEach.
 *   Node's own readFileSync (without an encoding) and writeFileSync call fs.openSync internally, so one logical read can be recorded twice, and
 *   a write to a secret-named file also shows up (as openSync): that is wanted, no NEXUS command may touch those files.
 *   existsSync, lstatSync and statSync are NOT recorded as reads: presence checks are allowed (SPEC 0.1 rule 5).
 */
export function createFsSpy(): FsSpy {
  const calls: FsCall[] = [];
  const restores: Array<() => void> = [];
  const patch = (obj: Record<string, unknown>, name: string, label: string): void => {
    const original = obj[name];
    if (typeof original !== 'function') return;
    obj[name] = function spied(this: unknown, ...args: unknown[]): unknown {
      const p = pathOf(args[0]);
      calls.push({ fn: label, path: p ?? '<fd>' });
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
    restores.push(() => { obj[name] = original; });
  };
  for (const n of READ_FNS) patch(fs as unknown as Record<string, unknown>, n, n);
  for (const n of PROMISE_READ_FNS) patch(fs.promises as unknown as Record<string, unknown>, n, 'promises.' + n);
  syncBuiltinESMExports();
  return {
    calls,
    forbiddenReads: () => calls.filter((c) => c.path !== '<fd>' && isSecretName(c.path)),
    callsFor: (name) => calls.filter((c) => path.basename(c.path) === name),
    restore: () => { while (restores.length) restores.pop()!(); syncBuiltinESMExports(); },
  };
}
