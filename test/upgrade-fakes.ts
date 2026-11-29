import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StageResult, ValidateReport } from '../src/commands/validate.js';
import type { GitPort, ProviderKind, ProviderPort, PromptPort, UpgradePorts } from '../src/upgrade/ports.js';
import { realGit } from '../src/upgrade/default-ports.js';
import { ensureCommitIdentity } from './helpers.js';

export const FIXTURES = path.resolve(__dirname, 'fixtures-services');

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
}

const made: string[] = [];
export function tmp(prefix = 'nxu-'): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(d);
  return d;
}
export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** A fixture service copied to a scratch folder, made a git repository with one commit and a git identity. */
export function fixtureRepo(name: string, edit?: (dir: string) => void): string {
  ensureCommitIdentity();
  const parent = tmp('nxu-ws-');
  const d = path.join(parent, name);
  cpSync(path.join(FIXTURES, name), d, { recursive: true });
  edit?.(d);
  git(d, 'init', '-q');
  git(d, 'config', 'user.name', 'Nexus Test');
  git(d, 'config', 'user.email', 'nexus@example.test');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'fixture');
  return d;
}

export function write(dir: string, rel: string, text: string): void {
  const f = path.join(dir, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, text);
}
export const read = (dir: string, rel: string): string => readFileSync(path.join(dir, rel), 'utf8');

/** Clock that moves one second per call from a fixed instant, with a fixed run-id token. */
export function fakeClock(start = '2026-11-28T10:00:00.000Z', token = 'a1b2'): UpgradePorts['clock'] & { advance(ms: number): void } {
  let t = Date.parse(start);
  return {
    now: () => { t += 1000; return new Date(t); },
    token: () => token,
    advance(ms: number) { t += ms; },
  };
}

export function fakeProvider(map: Record<number, ProviderKind>, seen: Array<{ major: number; provider: string; probes: boolean }> = []): ProviderPort & { seen: typeof seen } {
  return {
    seen,
    resolve(major, o) {
      seen.push({ major, provider: o.provider, probes: o.probes });
      const kind = map[major] ?? 'none';
      return kind === 'path' ? { kind, nodeBin: `/fake/node${major}/bin/node` } : { kind };
    },
  };
}

export type StageScript = Partial<Record<StageResult['stage'], 'passed' | 'failed' | 'not-run'>> & {
  /** Optional log body for a stage. The default is one line that names the stage and the status. */
  log?: Partial<Record<StageResult['stage'], string>>;
};
export interface ValidateCall { node: number; provider: string; execute: boolean; isolate: boolean | undefined; out: string | undefined; allowScripts: boolean | undefined }

/**
 * A validate port that runs nothing. `script(node, callIndex)` gives the stage results. A log file is written for every stage that ran,
 * like the real function does, so the evidence tracking can be tested. No Docker, no network, no child process.
 */
export function fakeValidate(script: (node: number, call: number) => StageScript, calls: ValidateCall[] = []): UpgradePorts['validate'] & { calls: ValidateCall[] } {
  const fn = ((dir, opts) => {
    const idx = calls.length;
    calls.push({ node: opts.node, provider: opts.provider, execute: opts.execute, isolate: opts.isolate, out: opts.out, allowScripts: opts.allowScripts });
    const s = script(opts.node, idx);
    const stages: StageResult[] = (['install', 'lint', 'test', 'build'] as const).map((stage) => {
      const status = s[stage] ?? (stage === 'install' || stage === 'test' ? 'passed' : 'not-run');
      if (status === 'not-run') return { stage, status, reason: stage === 'lint' || stage === 'build' ? `no ${stage} script` : 'not run' };
      let logFile: string | undefined;
      if (opts.out) {
        mkdirSync(opts.out, { recursive: true });
        logFile = path.join(opts.out, `${stage}.log`);
        writeFileSync(logFile, s.log?.[stage] ?? `fake ${stage} on node ${opts.node}: ${status}\n`);
      }
      return { stage, status, exitCode: status === 'passed' ? 0 : 1, durationMs: 1200, ...(logFile ? { logFile } : {}), command: `npm ${stage}` };
    });
    const report: ValidateReport = { dir, node: opts.node, provider: opts.provider, execute: opts.execute, warning: 'w', stages };
    return report;
  }) as UpgradePorts['validate'] & { calls: ValidateCall[] };
  fn.calls = calls;
  return fn;
}

export function fakePrompt(answers: boolean[] | 'tty-none'): PromptPort & { asked: string[] } {
  const asked: string[] = [];
  const queue = Array.isArray(answers) ? [...answers] : [];
  return {
    asked,
    interactive: Array.isArray(answers),
    async confirm(q) { asked.push(q); return queue.shift() ?? false; },
  };
}

/** The real git port, with a record of every call; there is no push, pull, fetch or merge to record. */
export function recordingGit(): GitPort & { calls: string[] } {
  const calls: string[] = [];
  const wrap = <K extends keyof GitPort>(k: K): GitPort[K] => ((...a: unknown[]) => { calls.push(k); return (realGit[k] as (...x: unknown[]) => unknown)(...a); }) as GitPort[K];
  return {
    calls,
    isRepo: wrap('isRepo'), head: wrap('head'), branch: wrap('branch'), dirty: wrap('dirty'), hasIdentity: wrap('hasIdentity'),
    isAncestor: wrap('isAncestor'), commit: wrap('commit'),
  };
}

/** Keep the screen comparable between runs: scratch paths, hashes and run ids become fixed words. */
export function normalise(text: string, dirs: Record<string, string> = {}): string {
  let t = text;
  for (const [name, d] of Object.entries(dirs)) {
    t = t.split(d).join(`<${name}>`);
    const posix = d.replace(/\\/g, '/');
    if (posix !== d) t = t.split(posix).join(`<${name}>`);
  }
  return t
    .replace(/\b[0-9a-f]{7}\b/g, '<sha>')
    .replace(/\d{8}T\d{6}Z-[0-9a-f]{4}/g, '<run-id>')
    .replace(/\b\d+ s\b/g, '<n> s');
}

/** A tiny service with nothing to fix: the only thing that can keep a run from GREEN is what the test sets up. */
export function cleanRepo(major = 22, extra: Record<string, string> = {}): string {
  ensureCommitIdentity();
  const parent = tmp('nxu-ws-');
  const d = path.join(parent, 'clean-service');
  const pkg = { name: 'clean-service', version: '1.0.0', private: true, engines: { node: `>=${major}` }, scripts: { test: 'node test/smoke.mjs' } };
  write(d, 'package.json', JSON.stringify(pkg, null, 2) + '\n');
  write(d, 'package-lock.json', JSON.stringify({ name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0', engines: pkg.engines } } }, null, 2) + '\n');
  write(d, '.nvmrc', `${major}\n`);
  write(d, 'src/index.js', "'use strict';\nexports.add = (a, b) => a + b;\n");
  write(d, 'test/smoke.mjs', "import { add } from '../src/index.js';\nif (add(1, 2) !== 3) process.exit(1);\n");
  for (const [k, v] of Object.entries(extra)) write(d, k, v);
  git(d, 'init', '-q');
  git(d, 'config', 'user.name', 'Nexus Test');
  git(d, 'config', 'user.email', 'nexus@example.test');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'fixture');
  return d;
}

/** A scratch folder with a package.json and no git repository. */
export function makeNoGit(): string {
  const d = tmp('nxu-ng-');
  write(d, 'package.json', JSON.stringify({ name: 'x', version: '1.0.0', engines: { node: '>=22' } }) + '\n');
  return d;
}

/** path -> sha256 of every file under a folder, without .git. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join('/')] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

/** Every file under a folder (posix, relative). */
export const listFiles = (dir: string): string[] => Object.keys(snapshot(dir)).sort();
