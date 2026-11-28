// T46: `nexus selftest`. THIS is the one file of the selftest feature allowed to import node:child_process (C-07 allow-list, SPEC 6.4 rule 3):
// it starts `git --version` and `git config --get user.name|user.email`, each prefixed with the SEC-001 lock flags, shell false, no output captured. Nothing else is started.
import { spawn } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommandResult } from '../core/cmd.js';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { gitChildEnv, gitLockArgs } from '../core/git-lock.js';
import { SafeOutError } from '../core/safe-out.js';
import { resolveSelftestOut } from '../selftest/outpath.js';
import { renderText, findLeak } from '../selftest/render.js';
import { DEFAULT_TIMEOUT_MS, runSelftest } from '../selftest/run.js';
import { exitCodeFor } from '../selftest/verdict.js';
import type { GitResult, GitRunner, SelftestDeps, ShellName } from '../selftest/types.js';

const GIT_TIMEOUT_MS = 8000;

/** `git <args>` with shell false. Output is ignored (never captured), so no identity value can reach memory, let alone the document. */
export const spawnGit: GitRunner = (args) =>
  new Promise<GitResult>((resolve) => {
    let settled = false;
    const done = (r: GitResult): void => { if (!settled) { settled = true; resolve(r); } };
    try {
      const child = spawn('git', [...gitLockArgs(process.cwd()), ...args], { shell: false, stdio: 'ignore', windowsHide: true, env: gitChildEnv() });
      const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } done({ started: true, status: null, timedOut: true }); }, GIT_TIMEOUT_MS);
      child.once('error', () => { clearTimeout(timer); done({ started: false, status: null }); });
      child.once('close', (code) => { clearTimeout(timer); done({ started: true, status: code }); });
    } catch {
      done({ started: false, status: null });
    }
  });

const KNOWN_SHELLS = new Set<string>(['bash', 'zsh', 'sh', 'fish', 'dash', 'ksh', 'powershell', 'pwsh', 'cmd']);

/** The shell NAME from a closed list (never a path, never a value): from SHELL, else on Windows PowerShell versus cmd. */
export function shellName(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): ShellName {
  const fromShell = path.basename((env.SHELL ?? '').replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();
  if (KNOWN_SHELLS.has(fromShell)) return fromShell as ShellName;
  if (platform === 'win32') return env.PSModulePath !== undefined && env.PROMPT === undefined ? 'powershell' : 'cmd';
  return 'unknown';
}

function moduleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

/** The real machine. src/commands/selftest.ts and dist/commands/selftest.js are both two levels below the package root. */
export function defaultDeps(): SelftestDeps {
  const packageRoot = path.resolve(moduleDir(), '..', '..');
  return {
    nodeVersion: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    shell: shellName(),
    now: () => new Date(),
    tmpdir,
    fs: nodeFs,
    git: spawnGit,
    bundleRoot: packageRoot,
    fixtureDir: path.join(packageRoot, 'data', 'selftest'),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    forbidden: () => {
      const paths = [packageRoot, process.cwd(), homedir(), tmpdir()];
      const names: string[] = [];
      try { names.push(userInfo().username); } catch { /* ignore */ }
      try { names.push(hostname()); } catch { /* ignore */ }
      return { paths, names };
    },
  };
}

export interface SelftestArgs {
  out?: string;
  format?: string;
  keep?: boolean;
  now?: string;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** Pure of Commander and of process.exit (SPEC 0.4). `overrides` is the test seam: any dependency can be replaced. */
export async function runSelftestCommand(args: SelftestArgs, overrides: Partial<SelftestDeps> = {}): Promise<CommandResult> {
  const deps: SelftestDeps = { ...defaultDeps(), ...overrides };
  const format = args.format ?? 'json';
  if (format !== 'json' && format !== 'text') return refuse('--format must be json or text');
  let runAt: string;
  if (args.now !== undefined) {
    if (!ISO_INSTANT.test(args.now) || Number.isNaN(Date.parse(args.now))) return refuse('--now must be an ISO-8601 instant such as 2026-11-28T09:15:00Z');
    runAt = new Date(args.now).toISOString();
  } else {
    runAt = deps.now().toISOString();
  }
  let outFile: string | undefined;
  if (args.out !== undefined) {
    try { outFile = resolveSelftestOut(args.out); } catch (e) {
      if (e instanceof SafeOutError) return refuse(e.message);
      throw e;
    }
  }

  const run = await runSelftest(deps, { runAt, keep: args.keep === true });
  const doc = run.document;

  const hit = egressCheck(doc, { mode: 'standard' });
  if (!hit.ok) return refuse(egressRefusal(hit));
  const leak = findLeak(doc, deps.forbidden());
  if (leak !== null) return refuse(`refusing to write output (the document would contain a ${leak} of this machine)`);

  const json = JSON.stringify(doc, null, 2) + '\n';
  if (outFile !== undefined) {
    try {
      nodeFs.writeFileSync(outFile, json, { encoding: 'utf8', flag: 'wx' });
    } catch {
      return refuse('could not write --out (the file may have appeared meanwhile); nothing was overwritten');
    }
  }
  const stderr: string[] = [];
  if (run.keptPath !== null) stderr.push(`kept ${run.keptPath}`);
  if (run.cleanupFailed) stderr.push('the temporary folder could not be removed; delete the folder named "nexus selftest ..." in the temp directory');
  const exitCode = exitCodeFor(doc.verdict);
  const result: CommandResult = { exitCode, ...(format === 'json' ? { stdout: doc } : { stdoutText: renderText(doc) }), ...(stderr.length ? { stderr } : {}) };
  return result;
}

function refuse(message: string): CommandResult {
  return { exitCode: 2, stderr: [message] };
}
