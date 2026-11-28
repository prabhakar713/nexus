import { execFileSync } from 'node:child_process';

function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function isGitRepo(dir: string): boolean {
  try { return git(dir, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { return false; }
}

/** True when the working tree has no staged, unstaged or untracked changes. */
export function isClean(dir: string): boolean {
  return git(dir, ['status', '--porcelain']).trim() === '';
}

/** Throws unless dir is a git work tree with no uncommitted changes. NEXUS never overwrites uncommitted work. */
export function assertSafeToWrite(dir: string, force: boolean): void {
  if (force) return;
  if (!isGitRepo(dir)) throw new Error('Refusing to write: not a git repository. Re-run with --force only if you have a backup.');
  if (!isClean(dir)) throw new Error('Refusing to write: the git working tree has uncommitted changes. Commit or stash them first.');
}

/** The commit the working tree is based on. Throws when there is no commit yet. */
export function headSha(dir: string): string {
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

export function currentBranch(dir: string): string {
  return git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
}

export function branchExists(dir: string, name: string): boolean {
  try {
    git(dir, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
    return true;
  } catch {
    return false;
  }
}

/** Local user.name and user.email. NEXUS does not invent an identity. */
export function gitIdentity(dir: string): { name: string; email: string } | null {
  try {
    const name = git(dir, ['config', '--get', 'user.name']).trim();
    const email = git(dir, ['config', '--get', 'user.email']).trim();
    if (!name || !email) return null;
    return { name, email };
  } catch {
    return null;
  }
}

export function createBranch(dir: string, name: string): void {
  if (branchExists(dir, name)) throw new Error(`Refusing to create branch: ${name} already exists`);
  git(dir, ['checkout', '-q', '-b', name]);
}

/**
 * True when `ancestor` is an ancestor of `descendant` or the same commit (T52, `git merge-base --is-ancestor`).
 * Read-only. False on any git error (an unknown commit is not an ancestor).
 */
export function isAncestor(dir: string, ancestor: string, descendant: string): boolean {
  try {
    git(dir, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

/** True when the git config key is set (local, global or system) to a non-empty value. Never returns the value. */
export function gitConfigIsSet(dir: string, key: string): boolean {
  try {
    return git(dir, ['config', '--get', key]).trim() !== '';
  } catch {
    return false;
  }
}

/** Commit only the named files. Never pushes. Does nothing when files is empty. */
export function commitFiles(dir: string, files: string[], message: string): void {
  if (!gitIdentity(dir)) throw new Error('git user.name and user.email are not configured');
  if (files.length === 0) return;
  git(dir, ['add', '--', ...files]);
  git(dir, ['commit', '-m', message, '--', ...files]);
}
