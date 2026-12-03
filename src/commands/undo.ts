import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { redactSecrets } from '../core/egress.js';
import {
  assertSafeToWrite,
  commitFiles,
  git,
  gitIdentity,
  headSha,
  isAncestor,
  isGitRepo,
} from '../core/git.js';
import { gitChildEnv, gitLockArgs } from '../core/git-lock.js';
import { assertProjectDir } from '../core/project-dir.js';
import { resolveOut } from '../core/safe-out.js';
import { writeOutputAtomic } from '../core/safe-write.js';

export interface UndoOptions {
  commit?: string;
  patchOut?: string;
  write?: boolean;
  force?: boolean;
}

export interface UndoReport {
  dir: string;
  mode: 'dry-run' | 'write';
  targetCommit: string;
  parentCommit: string;
  subject: string;
  filesChanged: string[];
  canApplyCleanly: boolean;
  patch: string;
  patchOut?: string;
  revertedCommit?: string;
  error?: string;
}

function gitWithInput(dir: string, args: string[], input: string): string {
  return execFileSync('git', [...gitLockArgs(dir), '-C', dir, ...args], {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: gitChildEnv(),
    windowsHide: true,
    shell: false,
  });
}

function findTargetCommit(dir: string, requested?: string): string {
  if (requested) {
    let resolved: string;
    try {
      resolved = git(dir, ['rev-parse', '--verify', `${requested}^{commit}`]).trim();
    } catch {
      throw new Error(`Commit not found: ${requested}`);
    }
    if (!isAncestor(dir, resolved, 'HEAD')) {
      throw new Error(`Commit ${resolved} is not an ancestor of HEAD`);
    }
    return resolved;
  }

  const found = git(dir, ['log', '-n', '1', '--grep=^nexus: ', '--format=%H', 'HEAD']).trim();
  if (!found) {
    throw new Error('No NEXUS commit (subject starting with "nexus: ") found in HEAD history');
  }
  return found;
}

export function runUndoCommand(dirArg: string, opts: UndoOptions = {}): CommandResult {
  let dir: string;
  try {
    assertProjectDir(dirArg);
    dir = path.resolve(dirArg);
  } catch (err) {
    return { exitCode: 2, stderr: [err instanceof Error ? err.message : String(err)] };
  }

  if (!isGitRepo(dir)) {
    return { exitCode: 2, stderr: ['Refusing to undo: not a git repository.'] };
  }

  let targetCommit: string;
  let parentCommit: string;
  let subject: string;
  let filesChanged: string[];
  let rawPatch: string;
  try {
    targetCommit = findTargetCommit(dir, opts.commit);
    try {
      parentCommit = git(dir, ['rev-parse', '--verify', `${targetCommit}^`]).trim();
    } catch {
      return { exitCode: 2, stderr: [`Commit ${targetCommit} has no parent commit and cannot be reverted.`] };
    }
    subject = git(dir, ['log', '-n', '1', '--format=%s', targetCommit]).trim();
    filesChanged = git(dir, ['diff-tree', '--no-commit-id', '--name-only', '-r', targetCommit])
      .trim()
      .split(/\r?\n/)
      .filter((s) => s.length > 0);
    rawPatch = git(dir, ['diff', '--no-ext-diff', '--no-textconv', targetCommit, parentCommit]);
  } catch (err) {
    return { exitCode: 2, stderr: [err instanceof Error ? err.message : String(err)] };
  }

  let canApplyCleanly = false;
  try {
    gitWithInput(dir, ['apply', '--check', '-'], rawPatch);
    canApplyCleanly = true;
  } catch {
    canApplyCleanly = false;
  }

  const safePatch = redactSecrets(rawPatch);
  let resolvedPatchOut: string | undefined;

  if (opts.patchOut) {
    try {
      resolvedPatchOut = resolveOut(opts.patchOut, {
        projectDirs: [dir],
        kind: 'file',
        allowMissingParent: true,
      });
      mkdirSync(path.dirname(resolvedPatchOut), { recursive: true });
      writeOutputAtomic(resolvedPatchOut, safePatch);
    } catch (err) {
      return { exitCode: 2, stderr: [err instanceof Error ? err.message : String(err)] };
    }
  }

  const report: UndoReport = {
    dir,
    mode: opts.write ? 'write' : 'dry-run',
    targetCommit,
    parentCommit,
    subject,
    filesChanged,
    canApplyCleanly,
    patch: safePatch,
    ...(resolvedPatchOut ? { patchOut: resolvedPatchOut } : {}),
  };

  if (opts.write) {
    try {
      assertSafeToWrite(dir, Boolean(opts.force));
      const id = gitIdentity(dir);
      if (!id) {
        return { exitCode: 2, stderr: ['git user.name and user.email are not configured'] };
      }
    } catch (err) {
      return { exitCode: 2, stderr: [err instanceof Error ? err.message : String(err)] };
    }

    if (!canApplyCleanly) {
      return {
        exitCode: 1,
        stdout: {
          ...report,
          error: 'Reverse patch does not apply cleanly against HEAD',
        },
      };
    }

    try {
      gitWithInput(dir, ['apply', '-'], rawPatch);
      commitFiles(dir, filesChanged, `revert ${subject}`);
      report.revertedCommit = headSha(dir);
    } catch (err) {
      return { exitCode: 2, stderr: [err instanceof Error ? err.message : String(err)] };
    }
  }

  return {
    exitCode: canApplyCleanly ? 0 : 1,
    stdout: report,
  };
}
