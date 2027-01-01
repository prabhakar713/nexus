import { describe, expect, it } from 'vitest';
import { main } from '../src/cli/index.js';
import { capture } from './helpers.js';

describe('nexus review plan CLI', () => {
  it('plans only explicitly provided metadata', async () => {
    const result = await capture(() => main(['node', 'nexus', 'review', 'plan', '--file', 'src/payments/transfer.ts', '--file', 'package.json']));
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({ status: 'planned', reviewableCount: 2, requiresHumanApproval: true, canWriteFiles: false, reviewExecuted: false });
    expect(result.out).not.toContain('transfer.ts');
  });
  it('reports incomplete scopes without echoing protected paths', async () => {
    const result = await capture(() => main(['node', 'nexus', 'review', 'plan', '--file', 'private/.env.production']));
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toMatchObject({ status: 'incomplete', skippedCount: 1 });
    expect(result.out).not.toContain('.env');
  });
  it('does not treat an empty selection as a review', async () => {
    const result = await capture(() => main(['node', 'nexus', 'review', 'plan']));
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toMatchObject({ status: 'nothing-to-review' });
  });
});

describe('nexus review pr CLI', () => {
  it('plans committed PR changes against the unique merge base, not the dirty workspace or base-only changes', async () => {
    const { makeRepo, git } = await import('./helpers.js');
    const { writeFileSync, rmSync, mkdirSync } = await import('node:fs');
    const path = await import('node:path');
    const repo = makeRepo({ 'old.ts': 'export {};\n', 'src/base.ts': 'export {};\n' });
    try {
      const common = git(repo, 'rev-parse', 'HEAD').trim();
      git(repo, 'branch', 'review-base');
      git(repo, 'checkout', '-qb', 'review-feature');
      mkdirSync(path.join(repo, 'src', 'payments'), { recursive: true });
      writeFileSync(path.join(repo, 'src', 'payments', 'transfer.ts'), 'export {};\n');
      git(repo, 'rm', 'old.ts');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-qm', 'feature change');
      const head = git(repo, 'rev-parse', 'HEAD').trim();
      git(repo, 'checkout', '-q', 'review-base');
      writeFileSync(path.join(repo, 'src/base.ts'), 'export const base = 1;\n');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-qm', 'base-only change');
      const base = git(repo, 'rev-parse', 'HEAD').trim();
      writeFileSync(path.join(repo, 'uncommitted.ts'), 'export {};\n');
      const before = git(repo, 'status', '--porcelain');
      const result = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', 'review-base', '--head', 'review-feature']));
      expect(result.code).toBe(0);
      expect(JSON.parse(result.out)).toMatchObject({ status: 'planned', reviewableCount: 2, reviewExecuted: false, canWriteFiles: false, requiresHumanApproval: true, scope: { base, head, mergeBase: common, counts: { total: 2, added: 1, modified: 0, deleted: 1, typeChanged: 0 } } });
      expect(result.out).not.toContain('transfer.ts');
      expect(result.out).not.toContain('uncommitted.ts');
      expect(git(repo, 'status', '--porcelain')).toBe(before);
      expect(git(repo, 'rev-parse', 'HEAD').trim()).toBe(base);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('NEGATIVE: name-only output excludes protected paths and gitlink/symlink modes', async () => {
    const { makeRepo, git } = await import('./helpers.js');
    const { writeFileSync, rmSync } = await import('node:fs');
    const path = await import('node:path');
    const repo = makeRepo({ 'app.ts': 'export {};\n' });
    try {
      const base = git(repo, 'rev-parse', 'HEAD').trim();
      writeFileSync(path.join(repo, '.env.example'), '');
      git(repo, 'add', '--force', '.env.example');
      // Synthetic gitlink created from a local commit, no network or target checkout.
      git(repo, 'update-index', '--add', '--cacheinfo', '160000,' + base + ',module.ts');
      git(repo, 'commit', '-qm', 'excluded paths');
      const result = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', base, '--head', 'HEAD']));
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out)).toMatchObject({ status: 'incomplete', skippedCount: 2, reviewableCount: 0, scope: { counts: { total: 2, excludedModes: 1 } } });
      expect(result.out).not.toContain('.env');
      expect(result.out).not.toContain('module.ts');
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });

  it('NEGATIVE: invalid refs fail closed without disclosing the supplied value', async () => {
    const { makeRepo } = await import('./helpers.js');
    const { rmSync } = await import('node:fs');
    const repo = makeRepo({ 'app.ts': 'export {};\n' });
    try {
      const bad = 'HEAD~1:PRIVATE_MARKER';
      const result = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', bad, '--head', 'HEAD']));
      expect(result.code).toBe(2);
      expect(result.out + result.err).not.toContain('PRIVATE_MARKER');
      const missing = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', 'nonexistent-private-ref', '--head', 'HEAD']));
      expect(missing.code).toBe(2);
      expect(missing.out + missing.err).not.toContain('nonexistent-private-ref');
      const empty = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', 'HEAD', '--head', 'HEAD']));
      expect(empty.code).toBe(1);
      expect(JSON.parse(empty.out)).toMatchObject({ status: 'nothing-to-review', reviewExecuted: false, scope: { counts: { total: 0 } } });
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });
});

describe('review audit boundary', () => {
  it('NEGATIVE: audit logs never echo raw review arguments or write into the reviewed repo', async () => {
    const { makeRepo, makeDir } = await import('./helpers.js');
    const { readFileSync, existsSync, rmSync } = await import('node:fs');
    const path = await import('node:path');
    const repo = makeRepo({ 'app.ts': 'export {};\n' });
    const evidence = makeDir({});
    try {
      const log = path.join(evidence, 'review.log');
      const plan = await capture(() => main(['node', 'nexus', 'review', 'plan', '--file', 'private/.env.PRIVATE_REVIEW_MARKER', '--audit-log', log]));
      expect(plan.code).toBe(1);
      expect(readFileSync(log, 'utf8')).not.toContain('PRIVATE_REVIEW_MARKER');
      const inside = path.join(repo, 'review.log');
      const pr = await capture(() => main(['node', 'nexus', 'review', 'pr', repo, '--base', 'HEAD', '--head', 'HEAD', '--audit-log', inside]));
      expect(pr.code).toBe(2);
      expect(existsSync(inside)).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(evidence, { recursive: true, force: true });
    }
  });
});
