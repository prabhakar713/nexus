import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitChildEnv, gitLockArgs } from './git-lock.js';

function gitPath(prefix: string, rel: string): string {
  const p = prefix + rel.replace(/\\/g, '/');
  return /[\s"]/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p;
}

/** Unified diff for one file. Headers use repo-relative paths so `git apply` works. */
export function unifiedDiff(rel: string, before: string, after: string): string {
  if (before === after) return '';
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-diff-'));
  const oldPath = path.join(dir, 'old');
  const newPath = path.join(dir, 'new');
  try {
    writeFileSync(oldPath, before);
    writeFileSync(newPath, after);
    const r = spawnSync('git', [
      ...gitLockArgs(),
      '-c', 'core.autocrlf=false',
      '-c', 'core.safecrlf=false',
      '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', '--no-index', '--no-color', '--', oldPath, newPath,
    ], { encoding: 'utf8', env: gitChildEnv(), windowsHide: true });
    if (r.status !== 0 && r.status !== 1) throw new Error(`git diff failed: ${(r.stderr || '').trim() || String(r.status)}`);
    return rewriteHeaders(rel, r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function rewriteHeaders(rel: string, diff: string): string {
  const lines = diff.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (line.startsWith('diff --git ')) out.push(`diff --git ${gitPath('a/', rel)} ${gitPath('b/', rel)}`);
    else if (line.startsWith('index ')) continue;
    else if (line.startsWith('--- ')) out.push(`--- ${gitPath('a/', rel)}`);
    else if (line.startsWith('+++ ')) out.push(`+++ ${gitPath('b/', rel)}`);
    else out.push(line);
  }
  const text = out.join('\n');
  if (text === '' || text === '\n') return '';
  return text.endsWith('\n') ? text : text + '\n';
}

export function buildPatch(files: Array<{ file: string; before: string; after: string }>): string {
  return files.map((f) => unifiedDiff(f.file, f.before, f.after)).filter((s) => s.length > 0).join('');
}

/**
 * T37: unified diff that creates a new file (`--- /dev/null`), for a proposal that adds a file.
 * Empty text gives an empty diff. Headers use the repo-relative path so `git apply` works.
 */
export function unifiedDiffNewFile(rel: string, text: string): string {
  const d = unifiedDiff(rel, '', text);
  if (d === '') return '';
  const out: string[] = [];
  for (const line of d.split('\n')) {
    if (line.startsWith('diff --git ')) { out.push(line); out.push('new file mode 100644'); }
    else if (line.startsWith('--- ')) out.push('--- /dev/null');
    else out.push(line);
  }
  return out.join('\n');
}
