import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Capture stdout, stderr and the exit code set by a CLI main() call. Restores process.exitCode. */
export async function capture(fn: () => Promise<void>): Promise<{ out: string; err: string; code: number | undefined }> {
  let out = '';
  let err = '';
  const log = console.log;
  const error = console.error;
  console.log = (...a: unknown[]) => { out += a.map((x) => String(x)).join(' ') + '\n'; };
  console.error = (...a: unknown[]) => { err += a.map((x) => String(x)).join(' ') + '\n'; };
  const prev = process.exitCode;
  process.exitCode = 0;
  try {
    await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
  const code = process.exitCode;
  process.exitCode = prev;
  return { out, err, code };
}

/** Create a temp directory with the given files (keys may contain subdirectories). */
export function makeDir(files: Record<string, string>): string {
  const d = mkdtempSync(path.join(tmpdir(), 'nx-'));
  for (const [k, v] of Object.entries(files)) {
    const p = path.join(d, k);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, v);
  }
  return d;
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
}

/** Temp directory that is a git repository with everything committed. */
export function makeRepo(files: Record<string, string>): string {
  const d = makeDir(files);
  git(d, 'init', '-q');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'init');
  return d;
}
