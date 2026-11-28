import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { registerSelftest } from '../src/cli/register-selftest.js';
import type { SelftestDocument } from '../src/selftest/types.js';
import { runCli } from './cli-harness.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { createFsSpy, tempDir } from './phase3-helpers.js';

/**
 * T46 `nexus selftest` through the CLI seam (registerSelftest, SPEC 0.4): cross-cutting C-01..C-10 where they apply, F6-A14 (redaction),
 * F6-A15 (--out refusals), F6-A16 (--keep). The command takes no service directory, so C-03, C-04, C-09 and C-10 are skipped with a reason
 * (C-04's equivalent for selftest is F6-A15: the output must stay out of a git work tree).
 */
const NOW = '2026-11-28T09:15:00Z';

describeCrossCutting({
  name: 'selftest',
  command: ['selftest'],
  register: registerSelftest,
  takesDir: false,
  args: () => ['--now', NOW],
  out: { flag: '--out', kind: 'file' },
  sourceFiles: ['src/selftest', 'src/commands/selftest.ts', 'src/cli/register-selftest.ts'],
  networkAllow: ['src/commands/selftest.ts'],
  skip: {
    'C-03': 'selftest takes no directory argument',
    'C-04': 'selftest checks no service; the equivalent is F6-A15 (--out inside a git work tree)',
    'C-09': 'selftest reads no service directory',
    'C-10': 'selftest reads no service directory (its own temp folder always contains a space: ST-17)',
  },
});

function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return fn().finally(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
const snapshot = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string): void => { for (const n of readdirSync(d).sort()) { const p = path.join(d, n); out.push(p + (statSync(p).isDirectory() ? '/' : ':' + readFileSync(p).toString('base64'))); if (statSync(p).isDirectory()) walk(p); } };
  walk(dir);
  return out;
};

describe('selftest command wiring (T46)', () => {
  it('prints the document as JSON on stdout (two-space indent) and the same bytes go to --out', async () => {
    const work = tempDir('nx-st-cli-');
    const file = path.join(work, 'selftest.json');
    const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', file]);
    expect([0, 1]).toContain(r.exitCode);
    expect(r.stdout).toBe(readFileSync(file, 'utf8'));
    const doc = JSON.parse(r.stdout) as SelftestDocument;
    expect(doc).toMatchObject({ kind: 'nexus-selftest', schema: 1, task: 'T14', runAt: '2026-11-28T09:15:00.000Z' });
    expect(doc.checks.map((c) => c.id)[0]).toBe('ST-01');
    expect(r.summary).toEqual({}); // the closed audit summary has nothing for this command
  });

  it('--format text prints the table on stdout and not JSON', async () => {
    const r = await runCli(registerSelftest, ['selftest', '--format', 'text', '--now', NOW]);
    expect(r.stdout).toMatch(/^nexus selftest: (PASS|PASS_WITH_WARNINGS|FAIL|INCOMPLETE)\n/);
    expect(r.stdout).toMatch(/ST-24 +audit-log-writable/);
    expect(() => JSON.parse(r.stdout)).toThrow();
  });

  it('bad --format and bad --now are usage errors: exit 2, "nexus: " on stderr, nothing on stdout', async () => {
    for (const args of [['--format', 'yaml'], ['--now', 'tomorrow']]) {
      const r = await runCli(registerSelftest, ['selftest', ...args]);
      expect(r.exitCode, args.join(' ')).toBe(2);
      expect(r.stderr.startsWith('nexus: ')).toBe(true);
      expect(r.stdout).toBe('');
    }
  });

  it('an extra positional argument is a usage error (exit 2)', async () => {
    const r = await runCli(registerSelftest, ['selftest', 'some-dir']);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
  });
});

describe('F6-A14 NEGATIVE: redaction (T46)', () => {
  it('HOME and USERPROFILE named SYN_HOME_MARKER_7C1E, GIT_AUTHOR_NAME and NPM_TOKEN set: no marker, no temp folder name and no repo path in stdout, stderr or the file; the audit log holds none of the markers', async () => {
    const home = tempDir('nx-st-redact-', 'SYN_HOME_MARKER_7C1E');
    const work = tempDir('nx-st-redact-out-');
    const out = path.join(work, 'selftest.json');
    const auditFile = path.join(work, 'audit.jsonl');
    const env = {
      HOME: home, USERPROFILE: home, GIT_AUTHOR_NAME: 'SYN_GIT_NAME_MARKER', GIT_COMMITTER_NAME: 'SYN_GIT_NAME_MARKER',
      NPM_TOKEN: 'FAKE_TOKEN_DO_NOT_READ', TMPDIR: tempDir('nx-st-redact-tmp-'),
    };
    await withEnv(env, async () => {
      const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', out, '--audit-log', auditFile]);
      expect([0, 1]).toContain(r.exitCode);
      const file = readFileSync(out, 'utf8');
      const user = userInfo().username;
      const repo = path.resolve(import.meta.dirname, '..');
      for (const [label, text] of Object.entries({ stdout: r.stdout, stderr: r.stderr, file })) {
        for (const marker of ['SYN_HOME_MARKER_7C1E', 'SYN_GIT_NAME_MARKER', 'FAKE_TOKEN_DO_NOT_READ', 'nexus selftest', 'nx-st-redact', repo, home, env.TMPDIR]) {
          expect(text, `${label} contains ${marker}`).not.toContain(marker);
        }
        if (user.length >= 4) expect(text.toLowerCase(), `${label} contains the user name`).not.toContain(user.toLowerCase());
        expect(text, label).not.toMatch(/[A-Za-z]:\\|\\\\|\/Users\/|\/home\//);
      }
      const audit = readFileSync(auditFile, 'utf8');
      for (const marker of ['SYN_HOME_MARKER_7C1E', 'SYN_GIT_NAME_MARKER', 'FAKE_TOKEN_DO_NOT_READ', 'nexus selftest ']) expect(audit, marker).not.toContain(marker);
      // The existing audit line (src/core/audit.ts, not part of this task) carries `user` and `cwd` by design: F6-A14 as worded in the SPEC cannot
      // hold for the audit log without changing audit.ts. HANDOFF records it. The selftest document and its stdout/stderr are clean.
    });
  });

  it('the document values are never taken from the environment: changing it changes nothing but the fact values', async () => {
    const a = await runCli(registerSelftest, ['selftest', '--now', NOW]);
    const b = await withEnv({ NEXUS_X: 'SYN_ENV_MARKER_9B2D', SHELL: '/opt/SYN_ENV_MARKER_9B2D/sh', USERNAME: 'SYN_ENV_MARKER_9B2D', USER: 'SYN_ENV_MARKER_9B2D' }, () => runCli(registerSelftest, ['selftest', '--now', NOW]));
    expect(b.stdout).not.toContain('SYN_ENV_MARKER_9B2D');
    expect(JSON.parse(b.stdout).checks).toEqual(JSON.parse(a.stdout).checks);
  });
});

describe('F6-A15 NEGATIVE: --out refusals write nothing and run nothing (T46)', () => {
  it('inside a git work tree -> exit 2, the work tree is byte-identical afterwards', async () => {
    const repo = tempDir('nx-st-repo-', 'work tree');
    mkdirSync(path.join(repo, '.git'));
    mkdirSync(path.join(repo, 'evidence'));
    const before = snapshot(repo);
    for (const target of [path.join(repo, 'selftest.json'), path.join(repo, 'evidence', 'selftest.json')]) {
      const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', target]);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toMatch(/^nexus: refusing --out inside a git work tree/);
      expect(r.stdout).toBe('');
    }
    expect(snapshot(repo)).toEqual(before);
  });

  it('a .git FILE (a worktree or submodule checkout) counts as a git work tree too', async () => {
    const repo = tempDir('nx-st-repo2-');
    writeFileSync(path.join(repo, '.git'), 'gitdir: ../elsewhere\n');
    const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', path.join(repo, 'selftest.json')]);
    expect(r.exitCode).toBe(2);
    expect(existsSync(path.join(repo, 'selftest.json'))).toBe(false);
  });

  it('an existing file is never overwritten', async () => {
    const work = tempDir('nx-st-exists-');
    const file = path.join(work, 'selftest.json');
    writeFileSync(file, 'keep me\n');
    const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', file]);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/already exists/);
    expect(readFileSync(file, 'utf8')).toBe('keep me\n');
    expect(r.stdout).toBe('');
  });

  it('a missing parent folder is refused and nothing is created', async () => {
    const work = tempDir('nx-st-parent-');
    const file = path.join(work, 'no', 'such', 'selftest.json');
    const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', file]);
    expect(r.exitCode).toBe(2);
    expect(existsSync(path.join(work, 'no'))).toBe(false);
  });

  it('a directory as --out is refused', async () => {
    const work = tempDir('nx-st-dir-');
    const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', work]);
    expect(r.exitCode).toBe(2);
  });

  it('a refusal happens before any check runs: no temp folder is created and nothing reads the fixture', async () => {
    const repo = tempDir('nx-st-repo3-');
    mkdirSync(path.join(repo, '.git'));
    const spy = createFsSpy();
    try {
      await runCli(registerSelftest, ['selftest', '--now', NOW, '--out', path.join(repo, 'x.json')]);
    } finally {
      spy.restore();
    }
    expect(spy.calls.some((c) => c.path.includes(`${path.sep}data${path.sep}selftest`))).toBe(false);
  });
});

describe('F6-A16 --keep (T46)', () => {
  it('prints "nexus: kept <path>" on stderr only; the path exists, has a space in its name and is in neither stdout nor the file', async () => {
    const work = tempDir('nx-st-keep-out-');
    const out = path.join(work, 'selftest.json');
    const tmp = tempDir('nx-st-keep-tmp-');
    await withEnv({ TMPDIR: tmp, TEMP: tmp, TMP: tmp }, async () => {
      const r = await runCli(registerSelftest, ['selftest', '--now', NOW, '--keep', '--out', out]);
      const m = /^nexus: kept (.+)$/m.exec(r.stderr);
      expect(m, r.stderr).not.toBeNull();
      const kept = m![1]!;
      expect(existsSync(kept)).toBe(true);
      expect(path.basename(kept)).toContain(' ');
      expect(r.stdout).not.toContain(kept);
      expect(r.stdout).not.toContain(path.basename(kept));
      expect(readFileSync(out, 'utf8')).not.toContain(path.basename(kept));
      expect(readdirSync(tmp)).toEqual([path.basename(kept)]);
    });
  });

  it('without --keep nothing is printed on stderr (on a PASS) and the temp folder is gone', async () => {
    const tmp = tempDir('nx-st-nokeep-tmp-');
    await withEnv({ TMPDIR: tmp, TEMP: tmp, TMP: tmp }, async () => {
      const r = await runCli(registerSelftest, ['selftest', '--now', NOW]);
      expect(r.stderr).not.toMatch(/kept/);
      expect(readdirSync(tmp)).toEqual([]);
    });
  });
});
