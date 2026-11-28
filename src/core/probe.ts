/**
 * The probe port of `nexus doctor` (T50, UX design 02-doctor.md section 8). This is the ONLY file of the doctor that starts another program
 * (child_process) or reads the environment. Everything else asks a Probe, so tests use a fake and `--no-probes` makes no call at all.
 *
 * Safety rules, enforced here and not left to callers:
 * - `run` starts a program with a fixed argument list, never through a shell, with a timeout, and returns at most 64 KB of text.
 * - `env(name)` returns only whether a variable is set. `envPath(name)` returns the value of ONE of a short list of variables that hold a
 *   folder or file path used to find something (never a secret). Any other name is refused.
 * - `readText` reads only package.json, package-lock.json and .npmrc (an .npmrc is parsed in memory by the caller and never echoed).
 *   It never reads a .env file, anything else, or a symbolic link.
 * This file is outside src/recipes and src/detect (the recipe sandbox): nothing there imports it.
 */
import { spawnSync } from 'node:child_process';
import { gitChildEnv, gitLockArgs, repoDirFromGitArgs } from './git-lock.js';
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { readConfigText } from './config-read.js';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RunResult { status: number | null; stdout: string; stderr: string }

export interface RenameProbeResult {
  /** How many replace-by-rename attempts were made. */
  attempts: number;
  /** How many failed. */
  failures: number;
  /** Distinct error codes seen (EPERM, EBUSY, EACCES), never paths. */
  codes: string[];
}

export interface Probe {
  /** `win32`, `linux`, `darwin`, ... */
  platform(): string;
  /** Major of the Node that runs NEXUS. */
  nodeMajor(): number;
  /** True when stdout is a terminal. */
  isTTY(): boolean;
  /** Is the variable set (even empty)? Never returns the value. */
  env(name: string): boolean;
  /** Is the variable set and equal to this exact text? For TERM=dumb style questions. */
  envIs(name: string, value: string): boolean;
  /** Names (never values) of the set variables that start with the prefix (case-insensitive). */
  envNames(prefix: string): string[];
  /** The value of a path-holding variable from ENV_PATH_NAMES, or null. Any other name throws. */
  envPath(name: string): string | null;
  /** Start `cmd` with fixed args, no shell. Null when the program cannot be started or times out. */
  run(cmd: string, args: string[]): RunResult | null;
  exists(p: string): boolean;
  isDir(p: string): boolean;
  /** Names in a folder, or null. */
  listDir(p: string): string[] | null;
  /** The text of an allowed file, or null. */
  readText(p: string): string | null;
  /** Free bytes on the volume that holds the path, or null when unknown. */
  fsFree(p: string): number | null;
  /** Replace-by-rename in a fresh folder inside `dir` (removed afterwards). Null when the folder cannot be written. */
  renameProbe(dir: string): RenameProbeResult | null;
  /** The temp folder NEXUS would use. */
  tmpdir(): string;
  /** The user's home folder. */
  homedir(): string;
  /** The folder NEXUS is installed in. */
  nexusRoot(): string;
}

/** The only variables envPath answers. Each holds a folder or file path, never a credential. */
export const ENV_PATH_NAMES = ['NVM_HOME', 'FNM_DIR', 'VOLTA_HOME', 'NPM_CONFIG_USERCONFIG'] as const;

/** The only file names readText answers. */
export const READABLE_BASENAMES = ['package.json', 'package-lock.json', '.npmrc'] as const;

const MAX_OUT = 64 * 1024;
const TIMEOUT_MS = 5000;

export function realProbe(env: NodeJS.ProcessEnv = process.env): Probe {
  const lower = (n: string) => n.toLowerCase();
  return {
    platform: () => process.platform,
    nodeMajor: () => Number(process.versions.node.split('.')[0]),
    isTTY: () => process.stdout.isTTY === true,
    env: (name) => env[name] !== undefined,
    envIs: (name, value) => env[name] === value,
    envNames: (prefix) => Object.keys(env).filter((k) => lower(k).startsWith(lower(prefix))).sort(),
    envPath: (name) => {
      if (!(ENV_PATH_NAMES as readonly string[]).includes(name)) throw new Error(`envPath does not answer for ${name}`);
      const v = env[name];
      return v === undefined || v === '' ? null : v;
    },
    run: (cmd, args) => {
      try {
        const argv = cmd === 'git' ? [...gitLockArgs(repoDirFromGitArgs(args) ?? process.cwd()), ...args] : args;
        const env = cmd === 'git' ? gitChildEnv() : process.env;
        const r = spawnSync(cmd, argv, { encoding: 'utf8', shell: false, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_OUT, stdio: ['ignore', 'pipe', 'pipe'], env });
        if (r.error) return null;
        return { status: r.status, stdout: (r.stdout ?? '').slice(0, MAX_OUT), stderr: (r.stderr ?? '').slice(0, MAX_OUT) };
      } catch { return null; }
    },
    exists: (p) => existsSync(p),
    isDir: (p) => { try { return statSync(p).isDirectory(); } catch { return false; } },
    listDir: (p) => { try { return readdirSync(p); } catch { return null; } },
    readText: (p) => {
      const base = path.basename(p);
      if (!(READABLE_BASENAMES as readonly string[]).includes(base)) return null;
      const r = readConfigText(p);
      return r.status === 'ok' ? r.text : null;
    },
    fsFree: (p) => { try { const f = statfsSync(p); return Number(f.bavail) * Number(f.bsize); } catch { return null; } },
    renameProbe: (dir) => renameProbeIn(dir),
    tmpdir: () => os.tmpdir(),
    homedir: () => os.homedir(),
    nexusRoot: () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
  };
}

/** 40 replace-by-rename attempts in a fresh folder inside `dir`. Anything it creates is removed. */
function renameProbeIn(dir: string): RenameProbeResult | null {
  let work: string;
  try { work = mkdtempSync(path.join(dir, 'nexus-probe-')); } catch { return null; }
  const attempts = 40;
  let failures = 0;
  const codes = new Set<string>();
  try {
    const target = path.join(work, 'target');
    writeFileSync(target, 'a');
    for (let i = 0; i < attempts; i++) {
      const tmp = path.join(work, `t${i}`);
      try {
        writeFileSync(tmp, String(i));
        renameSync(tmp, target);
      } catch (e) {
        failures++;
        const code = (e as NodeJS.ErrnoException).code;
        if (typeof code === 'string' && /^[A-Z]{3,10}$/.test(code)) codes.add(code);
      }
    }
  } catch (e) {
    failures++;
    const code = (e as NodeJS.ErrnoException).code;
    if (typeof code === 'string' && /^[A-Z]{3,10}$/.test(code)) codes.add(code);
  }
  try { rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ }
  return { attempts, failures, codes: [...codes].sort() };
}
