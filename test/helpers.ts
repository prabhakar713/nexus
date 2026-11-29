import { existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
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

/** A git identity outside the repository, so NEXUS commits do not trust `.git/config` (SEC-001). */
export function ensureCommitIdentity(): void {
  if (process.env.GIT_CONFIG_GLOBAL) return;
  const file = path.join(tmpdir(), `nexus-test-gitconfig-${process.pid}`);
  if (!existsSync(file)) writeFileSync(file, '[user]\n\tname = Nexus Test\n\temail = nexus@example.test\n[core]\n\tautocrlf = false\n');
  process.env.GIT_CONFIG_GLOBAL = file;
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
}

/** Temp directory that is a git repository with everything committed. */
export function makeRepo(files: Record<string, string>): string {
  ensureCommitIdentity();
  const d = makeDir(files);
  git(d, 'init', '-q');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'init');
  return d;
}
