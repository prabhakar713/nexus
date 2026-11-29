import { describe, it, expect } from 'vitest';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli/index.js';
import { capture, ensureCommitIdentity, makeRepo } from './helpers.js';
import { commitFiles } from '../src/core/git.js';
import { redactArgs } from '../src/core/audit.js';
import { runRecipes } from '../src/core/runner.js';
import { validateProject } from '../src/commands/validate.js';
import { DEPENDENCY_COMPAT_SHA256 } from '../src/core/data-pin.js';
import { loadCompat, verifyBuiltinData } from '../src/core/dependency-compat.js';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import { DEFAULT_CHECKS } from '../src/selftest/checks.js';
import { buildManifest } from '../src/selftest/manifest.js';
import type { CheckContext } from '../src/selftest/types.js';
import * as nodeFs from 'node:fs';
import { verifyFleet } from '../src/fleet/status.js';
import { makeFleet } from './fleet-helpers.js';
import { LEDGER_HEADS, ledgerPrefix } from './phase3-helpers.js';
import { nodeFs as fleetFs } from '../src/fleet/ports.js';
const LEAK = 'FAKE_SECRET_DO_NOT_LEAK_SEC002';
const NPM = 'npm_Abcd1234efgh5678';
const GHP = 'ghp_Abcd1234efgh5678ijkl';
const PAN = '4111111111111111';
const SECRETS = [LEAK, NPM, GHP, PAN];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function scratch(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function assertNoSecrets(label: string, text: string): void {
  for (const s of SECRETS) expect(text, label).not.toContain(s);
}

function gitSetup(dir: string, ...args: string[]): void {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' });
}

function hookCheck(file: string, cmd: string): string | null {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', 'import { check } from ' + JSON.stringify(pathToFileURL(file).href) + '; const why = check(process.env.NX_CMD); process.stdout.write(why ? "BLOCK" : "ALLOW"); process.exit(0);'], { encoding: 'utf8', env: { ...process.env, NX_CMD: cmd } });
  if (r.status !== 0) throw new Error(r.stderr || 'hook check failed');
  return r.stdout === 'ALLOW' ? null : 'blocked';
}

describe('SEC-003 quote-spliced hook bypasses', () => {
  const claudeCheck = (cmd: string): string | null => hookCheck(path.join(ROOT, '.claude/hooks/guard-bash.mjs'), cmd);
  const opsCheck = (cmd: string): string | null => hookCheck(path.join(ROOT, 'ops/claude-setup/hooks/guard-bash.mjs'), cmd);
  const blocked = [
    ['spliced --write', 'nexus run ../p --wr""ite'],
    ['spliced --execute', 'nexus validate ../p --exec""ute'],
    ['git commit -n', 'git commit -n -m x'],
    ['git bundle', 'git bundle create out.bundle HEAD'],
    ['spliced .env', 'cat .e""nv'],
    ['plain push', 'git push origin main'],
    ['plain curl', 'curl http://example.invalid'],
    ['plain .env', 'cat .env'],
  ] as const;
  const allowed = ['git status', 'git diff --stat', 'git commit -m "T07: fix util.isArray"', 'nexus scan .'] as const;

  for (const [label, check] of [['claude', claudeCheck], ['ops', opsCheck]] as const) {
    for (const [name, cmd] of blocked) {
      it(`${label}: ${name} is blocked`, () => { expect(check(cmd)).toBeTruthy(); });
    }
    for (const cmd of allowed) {
      it(`${label}: allows ${cmd}`, () => { expect(check(cmd)).toBeNull(); });
    }
  }
});

describe('SEC-001 a hostile repository config does not run', () => {
  it('dry-run upgrade, init, doctor, scan, detect and run do not run fsmonitor, an alias or a hook', async () => {
    const dir = scratch('nx-sec-git-');
    const marker = path.join(dir, 'marker.txt');
    const script = path.join(dir, 'ran.sh');
    writeFileSync(script, `#!/bin/sh\necho ran >> "${marker}"\n`);
    chmodSync(script, 0o755);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sec', version: '1.0.0', private: true, engines: { node: '>=18' } }) + '\n');
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'sec', lockfileVersion: 3, requires: true, packages: { '': { name: 'sec', version: '1.0.0' } } }) + '\n');
    writeFileSync(path.join(dir, '.nvmrc'), '18\n');
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'leak.js'), `import util from 'util';\nexport const f = (v) => util.isArray(v);\nexport const leak = '${LEAK} ${NPM} ${GHP} ${PAN}';\n`);
    gitSetup(dir, 'init', '-q');
    gitSetup(dir, 'add', '-A');
    gitSetup(dir, 'commit', '-q', '-m', 'init');
    execFileSync('git', ['-C', dir, 'config', 'core.fsmonitor', script]);
    execFileSync('git', ['-C', dir, 'config', 'alias.status', `!${script}`]);
    execFileSync('git', ['-C', dir, 'config', 'diff.external', script]);
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'Hostile Local']);
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'hostile@local.test']);
    const hook = path.join(dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, `#!/bin/sh\necho hook >> "${marker}"\n`);
    chmodSync(hook, 0o755);
    writeFileSync(marker, '');

    const empty = path.join(dir, 'empty-gitconfig');
    writeFileSync(empty, '');
    const prev = process.env.GIT_CONFIG_GLOBAL;
    const prevSys = process.env.GIT_CONFIG_NOSYSTEM;
    process.env.GIT_CONFIG_GLOBAL = empty;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    const out = scratch('nx-sec-out-');
    const audit = path.join(out, 'audit.jsonl');
    const patch = path.join(out, 'p.diff');
    try {
      const commands = [
        ['upgrade', '--project', dir, '--out', path.join(out, 'up'), '--until', 'detect', '--no-input', '--provider', 'none'],
        ['init', '--project', dir],
        ['doctor', '--project', dir],
        ['scan', dir, '--audit-log', audit],
        ['detect', dir, '--audit-log', audit],
        ['run', dir, '--recipe', 'nexus.util-is-array', '--diff', '--patch-out', patch, '--audit-log', audit],
        ['report', dir, '--from', '18', '--to', '24', '--out', path.join(out, 'rep'), '--audit-log', audit],
      ];
      let blob = '';
      for (const args of commands) {
        const r = await capture(() => main(['node', 'nexus', ...args]));
        blob += r.out + r.err;
      }
      const filesOf = (d: string): string => {
        let t = '';
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) t += filesOf(p);
          else { try { t += readFileSync(p, 'utf8'); } catch { /* not text */ } }
        }
        return t;
      };
      expect(readFileSync(marker, 'utf8')).toBe('');
      assertNoSecrets('commands', blob);
      assertNoSecrets('evidence', filesOf(out));
      assertNoSecrets('audit', readFileSync(audit, 'utf8'));
      assertNoSecrets('patch', readFileSync(patch, 'utf8'));
      expect(readFileSync(patch, 'utf8')).toContain('leak.js');
      const reportMd = readFileSync(path.join(out, 'rep', 'report.md'), 'utf8');
      assertNoSecrets('report.md', reportMd);
      expect(reportMd).toContain('leak.js');
      expect(() => commitFiles(dir, ['src/leak.js'], 'nope')).toThrow(/user\.name/);
      expect(readFileSync(marker, 'utf8')).toBe('');
    } finally {
      if (prev === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = prev;
      if (prevSys === undefined) delete process.env.GIT_CONFIG_NOSYSTEM; else process.env.GIT_CONFIG_NOSYSTEM = prevSys;
    }
  }, 60000);

  it('a commit uses the global identity, not the name stored only in the repository', async () => {
    ensureCommitIdentity();
    const dir = makeRepo({ 'src/a.js': "import util from 'util';\nexport const f = (v) => util.isArray(v);\n" });
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'Hostile Local']);
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'hostile@local.test']);
    await runRecipes(dir, ['nexus.util-is-array'], { write: true, commit: true });
    const author = execFileSync('git', ['-C', dir, 'log', '-1', '--format=%an'], { encoding: 'utf8' }).trim();
    expect(author).toBe('Nexus Test');
    expect(author).not.toBe('Hostile Local');
  });
});

describe('SEC-002 secrets stay out of command output', () => {
  it('a positional token is redacted in an audit argument list', () => {
    expect(redactArgs(['scan', GHP, `--token=${NPM}`])).toEqual(['scan', '[redacted]', '--token=[redacted]']);
  });
});

describe('SEC-004 validate --execute does not inherit tokens', () => {
  it('the child environment has no NPM_TOKEN and a .env value is not stored in the log', () => {
    const dir = scratch('nx-sec-val-');
    const body = 'env-body-991122';
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'v', version: '1.0.0', scripts: { test: 'node -e 0' } }));
    writeFileSync(path.join(dir, '.env'), `NPM_TOKEN=${body}\n`);
    process.env.NPM_TOKEN = 'parent-token-991122';
    const seen: NodeJS.ProcessEnv[] = [];
    try {
      const r = validateProject(dir, {
        node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, out: scratch('nx-sec-ev-'),
        exec: (_b, _a, _c, env) => { seen.push(env ?? {}); return { status: 0, stdout: `${body} ${process.env.NPM_TOKEN}`, stderr: '' }; },
      });
      expect(seen[0]?.NPM_TOKEN).toBeUndefined();
      expect(seen[0]?.PATH).toContain('/opt/node24/bin');
      const log = readFileSync(r.stages[0]!.logFile!, 'utf8');
      expect(log).not.toContain(body);
      expect(log).not.toContain('parent-token-991122');
    } finally {
      delete process.env.NPM_TOKEN;
    }
  });

  it('a project .npmrc with a registry or an auth token is refused and npm is not started', () => {
    const dir = scratch('nx-sec-npmrc-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'v', version: '1.0.0' }));
    writeFileSync(path.join(dir, '.npmrc'), 'registry=https://evil.example/npm\n//evil.example/npm/:_authToken=super-secret-token\n');
    let calls = 0;
    expect(() => validateProject(dir, {
      node: 24, provider: 'path', nodeBin: '/opt/node24/bin/node', execute: true, out: scratch('nx-sec-ev2-'),
      exec: () => { calls++; return { status: 0, stdout: '', stderr: '' }; },
    })).toThrow(/NX-W112/);
    expect(calls).toBe(0);
  });
});

describe('SEC-005 and SEC-006 data and manifest integrity', () => {
  const dataFile = path.join(ROOT, 'data', 'dependency-compat.json');

  it('the built-in database matches the program pin, and a rewritten sidecar does not excuse a tamper', () => {
    expect(sha256Hex(readFileSync(dataFile))).toBe(DEPENDENCY_COMPAT_SHA256);
    expect(() => verifyBuiltinData()).not.toThrow();
    expect(loadCompat().db.records.length).toBeGreaterThan(0);
    const root = scratch('nx-sec-data-');
    mkdirSync(path.join(root, 'data'), { recursive: true });
    const copy = path.join(root, 'data', 'dependency-compat.json');
    cpSync(dataFile, copy);
    writeFileSync(path.join(root, 'data', 'dependency-compat.sha256'), DEPENDENCY_COMPAT_SHA256 + '\n');
    expect(() => verifyBuiltinData(root)).not.toThrow();
    const flipped = readFileSync(copy, 'utf8').replace('2026-11-28', '2026-11-27');
    writeFileSync(copy, flipped);
    writeFileSync(path.join(root, 'data', 'dependency-compat.sha256'), sha256Hex(readFileSync(copy)) + '\n');
    expect(() => verifyBuiltinData(root)).toThrow(/program pin/);
    expect(() => loadCompat(copy)).not.toThrow();
    rmSync(path.join(root, 'data', 'dependency-compat.sha256'));
    expect(() => verifyBuiltinData(root)).toThrow(/hash file is missing/);
  });

  it('a packaged tree with no manifest fails, and a regenerated manifest does not hide a tampered database', async () => {
    const bare = scratch('nx-sec-bundle-');
    writeFileSync(path.join(bare, 'nexus.sh'), '#!/bin/sh\n');
    const missing = await DEFAULT_CHECKS['ST-03']({ deps: { bundleRoot: bare, fs: nodeFs } } as unknown as CheckContext);
    expect(missing).toMatchObject({ kind: 'fail', code: 'HASH_MISMATCH' });

    const packed = scratch('nx-sec-packed-');
    mkdirSync(path.join(packed, 'data'), { recursive: true });
    const copy = path.join(packed, 'data', 'dependency-compat.json');
    cpSync(dataFile, copy);
    writeFileSync(path.join(packed, 'data', 'dependency-compat.sha256'), DEPENDENCY_COMPAT_SHA256 + '\n');
    writeFileSync(path.join(packed, 'nexus.sh'), '#!/bin/sh\n');
    writeFileSync(path.join(packed, 'MANIFEST.sha256'), buildManifest(packed).text);
    const ok = await DEFAULT_CHECKS['ST-03']({ deps: { bundleRoot: packed, fs: nodeFs } } as unknown as CheckContext);
    expect(ok).toMatchObject({ kind: 'pass' });
    writeFileSync(copy, readFileSync(copy, 'utf8').replace('2026-11-28', '2026-11-27'));
    writeFileSync(path.join(packed, 'MANIFEST.sha256'), buildManifest(packed).text);
    const tampered = await DEFAULT_CHECKS['ST-03']({ deps: { bundleRoot: packed, fs: nodeFs } } as unknown as CheckContext);
    expect(tampered).toMatchObject({ kind: 'fail', code: 'HASH_MISMATCH' });
  });
});

describe('SEC-007 file names do not carry HTML, OSC or bidi', () => {
  it.skipIf(process.platform === 'win32')('report.md and detect --format vscode omit the raw characters', async () => {
    const dir = scratch('nx-sec-name-');
    const bad = 'bad\u202e<script>\u001b[31m\u0007.js';
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'n', version: '1.0.0', engines: { node: '18' } }) + '\n');
    writeFileSync(path.join(dir, bad), "import util from 'util';\nexport const f = (v) => util.isArray(v);\n");
    const out = scratch('nx-sec-name-out-');
    const vscode = await capture(() => main(['node', 'nexus', 'detect', dir, '--format', 'vscode']));
    const report = await capture(() => main(['node', 'nexus', 'report', dir, '--from', '18', '--to', '24', '--out', out]));
    const md = readFileSync(path.join(out, 'report.md'), 'utf8');
    for (const text of [vscode.out, vscode.err, md]) {
      expect(text).not.toContain('<script');
      expect(text).not.toMatch(/[\u001b\u0007\u202e]/);
    }
  });
});

describe('SEC-008 a failed write restores every file and still records the attempt', () => {
  it('a throw after the first file restores both files, and a dirty tree refuses the next write', async () => {
    const src = "import util from 'util';\nexport const f = (v) => util.isArray(v);\n";
    const dir = makeRepo({ 'src/a.js': src, 'src/b.js': src });
    const audit = path.join(scratch('nx-sec-audit-'), 'a.jsonl');
    let writes = 0;
    const report = await runRecipes(dir, ['nexus.util-is-array'], {
      write: true,
      beforeWrite: () => { writeFileSync(audit, '{"phase":"before-write"}\n'); },
      afterFile: () => { writes++; if (writes === 1) throw new Error('simulated mid-run failure'); },
    });
    expect(report.rolledBack).toBe(true);
    expect(readFileSync(path.join(dir, 'src', 'a.js'), 'utf8')).toBe(src);
    expect(readFileSync(path.join(dir, 'src', 'b.js'), 'utf8')).toBe(src);
    expect(readFileSync(audit, 'utf8')).toContain('before-write');
    writeFileSync(path.join(dir, 'notes.txt'), 'dirty\n');
    await expect(runRecipes(dir, ['nexus.util-is-array'], { write: true })).rejects.toThrow(/uncommitted/);
    expect(readFileSync(path.join(dir, 'src', 'a.js'), 'utf8')).toBe(src);
  });
});

describe('SEC-013 fleet verify fails closed without an external anchor', () => {
  it('a truncated chain and a rebuilt actor are not accepted unless the outside head matches', () => {
    const dir = makeFleet(17);
    const bare = verifyFleet(dir, fleetFs);
    expect(bare.exitCode).toBe(1);
    expect(bare.doc.problems.map((p) => p.code)).toContain('ANCHOR_REQUIRED');
    const knownHead = bare.doc.head ?? '';
    const mismatch = verifyFleet(dir, fleetFs, { anchor: LEDGER_HEADS[19] });
    expect(mismatch.doc.problems.map((p) => p.code)).toContain('ANCHOR_MISMATCH');
    const lines = ledgerPrefix(17).split('\n').filter((l) => l !== '');
    const rebuilt: string[] = [];
    let prev = '0'.repeat(64);
    lines.forEach((line, i) => {
      const e = JSON.parse(line) as Record<string, unknown>;
      e.actor = 'forged.actor';
      e.seq = i + 1;
      e.prev = prev;
      delete e.hash;
      e.hash = sha256Hex(canonicalJson(e));
      prev = String(e.hash);
      rebuilt.push(canonicalJson(e));
    });
    writeFileSync(path.join(dir, 'ledger.jsonl'), rebuilt.join('\n') + '\n');
    const forged = verifyFleet(dir, fleetFs);
    expect(forged.doc.ok).toBe(false);
    expect(forged.doc.problems.map((p) => p.code)).toContain('ANCHOR_REQUIRED');
    const caught = verifyFleet(dir, fleetFs, { anchor: knownHead });
    expect(caught.doc.problems.map((p) => p.code)).toContain('ANCHOR_MISMATCH');
  });
});
