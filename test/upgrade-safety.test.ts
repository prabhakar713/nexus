import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { realGit } from '../src/upgrade/default-ports.js';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, git, listFiles, recordingGit, snapshot, tmp } from './upgrade-fakes.js';
import type { UpgradePorts } from '../src/upgrade/ports.js';

afterEach(cleanup);

const docker = fakeProvider({ 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });
const full = { apply: true, execute: true, commit: true, yes: true } as const;

function spies(): { ports: Partial<UpgradePorts>; log: string[] } {
  const log: string[] = [];
  return {
    log,
    ports: {
      provider: docker,
      validate: fakeValidate(() => ({})),
      applyPlan: async (dir, plan) => { log.push('applyPlan'); return (await (await import('../src/upgrade/default-ports.js')).defaultPorts().applyPlan(dir, plan)); },
      bumpRuntime: async (dir, o) => { log.push(o.write ? 'bumpRuntime:write' : 'bumpRuntime:preview'); return (await (await import('../src/upgrade/default-ports.js')).defaultPorts().bumpRuntime(dir, o)); },
    },
  };
}

describe('safety: nothing is written into the project except through applyPlan and bumpRuntime', () => {
  const unchanged = async (name: string, args: Record<string, unknown>, expectedLog: string[] = [], prompt = fakePrompt('tty-none')) => {
    const dir = fixtureRepo(name);
    const before = snapshot(dir);
    const head = git(dir, 'rev-parse', 'HEAD');
    const s = spies();
    await upgrade({ project: dir, out: tmp('nxu-ev-'), from: name === 'service-node22' ? 22 : 18, ...args } as never, { ...s.ports, prompt });
    expect(snapshot(dir)).toEqual(before);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(dir, 'status', '--short')).toBe('');
    expect(s.log.filter((l) => l !== 'bumpRuntime:preview')).toEqual(expectedLog);
  };

  it('dry run (the default)', () => unchanged('service-node18', {}));
  it('dry run with --execute', () => unchanged('service-node18', { execute: true }));
  it('--apply that is paused for lack of a terminal', () => unchanged('service-node22', { apply: true, commit: true }));
  it('--apply that is declined', () => unchanged('service-node22', { apply: true, commit: true }, [], fakePrompt([false])));
  it('--until stops before apply', () => unchanged('service-node22', { apply: true, commit: true, yes: true, until: 'dry-run' }));
  it('--check', () => unchanged('service-node22', { check: true }));

  it('a red dependency gate writes nothing', async () => {
    const lock = JSON.stringify({ name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0' }, 'node_modules/some-old-lib': { version: '1.0.0', engines: { node: '<=20' } } } }) + '\n';
    const dir = cleanRepo(22, { 'package-lock.json': lock });
    const before = snapshot(dir);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...full, json: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(r.exit).toBe(1);
    expect(snapshot(dir)).toEqual(before);
  });

  it('a real hop changes only the files the plan names (and the runtime files), each through the library function', async () => {
    const dir = fixtureRepo('service-node22');
    const before = snapshot(dir);
    const s = spies();
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), from: 22, ...full, bumpRuntime: true, json: true }, s.ports);
    const after = snapshot(dir);
    const changed = Object.keys({ ...before, ...after }).filter((f) => before[f] !== after[f]).sort();
    const named = new Set([...r.env.changes.files.map((f) => f.file), '.nvmrc', 'Dockerfile', 'package.json', '.github/workflows/ci.yml']);
    for (const f of changed) expect(named.has(f), f).toBe(true);
    expect(changed.length).toBeGreaterThan(0);
    expect(s.log).toContain('applyPlan');
    expect(s.log).toContain('bumpRuntime:write');
    expect(git(dir, 'status', '--short')).toBe('');
  });

  it('every file the run created is outside the project; no folder of NEXUS appears inside it', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    await upgrade({ project: dir, out, from: 18, execute: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(listFiles(out).length).toBeGreaterThan(5);
    expect(path.relative(dir, out).startsWith('..')).toBe(true);
    expect(readdirSync(dir).filter((n) => /nexus|evidence/i.test(n))).toEqual([]);
  });

  it('refusals that happen before the run starts write no evidence at all', async () => {
    const out = path.join(tmp('nxu-parent-'), 'evidence-never');
    await upgrade({ project: '/nonexistent/x', out });
    await upgrade({ project: cleanRepo(22), out, commit: true });
    await upgrade({ project: cleanRepo(22), out, from: 99 as never });
    expect(existsSync(out)).toBe(false);
  });
});

describe('safety: git', () => {
  it('the git port has no push, pull, fetch, merge, checkout, reset or branch-creating function', () => {
    const names = Object.keys(realGit).sort();
    expect(names).toEqual(['branch', 'commit', 'dirty', 'hasIdentity', 'head', 'isAncestor', 'isRepo']);
    expect(names.some((n) => /push|pull|fetch|merge|checkout|reset|rebase|stash/i.test(n))).toBe(false);
  });
  it('a complete run leaves no remote, no new branch and no stash', async () => {
    const dir = fixtureRepo('service-node18');
    const branches = git(dir, 'branch', '--list');
    await upgrade({ project: dir, out: tmp('nxu-ev-'), from: 18, ...full, hops: 'all' }, { git: recordingGit(), provider: docker, validate: fakeValidate(() => ({})) });
    expect(git(dir, 'remote')).toBe('');
    expect(git(dir, 'branch', '--list')).toBe(branches);
    expect(git(dir, 'stash', 'list')).toBe('');
  });
  it('a commit contains exactly the changed files', async () => {
    const dir = fixtureRepo('service-node22');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), from: 22, ...full, json: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    const files = git(dir, 'show', '--name-only', '--pretty=format:', 'HEAD').trim().split('\n').sort();
    expect(files).toEqual(r.env.changes.files.map((f) => f.file).sort());
  });
});

describe('safety: evidence content', () => {
  it('carries no source text, no URL and no secret from the environment', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const secret = 'sk-live-9f8e7d6c5b4a39281706';
    await upgrade({ project: dir, out, from: 18, execute: true, apply: true, commit: true, yes: true, hops: 'all' }, { env: { HOME: '/nobody', NPM_TOKEN: secret }, provider: docker, validate: fakeValidate(() => ({})) });
    const sources: string[] = [];
    for (const f of ['src/server.js', 'src/crypto-util.js', 'src/fsutil.js', 'src/config.mjs']) {
      sources.push(...readFileSync(path.join(dir, f), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length > 30));
    }
    expect(sources.length).toBeGreaterThan(3);
    for (const rel of listFiles(out)) {
      if (rel.endsWith('.log')) continue; // test output of the service itself
      const text = readFileSync(path.join(out, rel), 'utf8');
      expect(text.includes(secret), rel).toBe(false);
      expect(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"']+/i.test(text), `${rel} has a URL`).toBe(false);
      for (const line of sources) expect(text.includes(line), `${rel}: ${line}`).toBe(false);
    }
  });
  it('the user name is not written (Q6): startedBy is omitted in state and envelope', async () => {
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: cleanRepo(22), out, json: true }, { env: { HOME: '/nobody', USER: 'alice.example', USERNAME: 'alice.example' } });
    expect(r.env.run.startedBy).toBe('omitted');
    const all = listFiles(out).map((f) => readFileSync(path.join(out, f), 'utf8')).join('\n');
    expect(all).not.toContain('alice.example');
  });
  it('an evidence file is written whole or not at all (no temporary file is left behind)', async () => {
    const out = tmp('nxu-ev-');
    await upgrade({ project: fixtureRepo('service-node18'), out, from: 18, execute: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(listFiles(out).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  it('commands.csv uses the ops-kit header and CRLF line ends', async () => {
    const out = tmp('nxu-ev-');
    await upgrade({ project: fixtureRepo('service-node18'), out, from: 18, execute: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    const text = readFileSync(path.join(out, 'commands.csv'), 'utf8');
    expect(text.startsWith('utc_time,working_dir,command,exit_code,log_file,run_by,notes\r\n')).toBe(true);
    expect(text.split('\r\n').length).toBeGreaterThan(2);
  });
  it('the manifest lists every evidence file with its hash, and not the files that would make it circular', async () => {
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: fixtureRepo('service-node18'), out, from: 18, execute: true, json: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    const manifest = JSON.parse(readFileSync(path.join(out, 'upgrade', 'manifest.json'), 'utf8')) as { files: Array<{ path: string; sha256: string }> };
    const paths = manifest.files.map((f) => f.path);
    for (const never of ['upgrade/state.json', 'upgrade/manifest.json', 'upgrade/summary.json', 'upgrade/run.lock']) expect(paths).not.toContain(never);
    expect(paths).toContain('01-discovery/scan.json');
    const { createHash } = await import('node:crypto');
    for (const f of manifest.files) expect(createHash('sha256').update(readFileSync(path.join(out, f.path))).digest('hex'), f.path).toBe(f.sha256);
    expect(r.env.evidence.files.length).toBe(manifest.files.length);
    expect(statSync(path.join(out, 'upgrade', 'manifest.json')).size).toBeGreaterThan(10);
  });
});

describe('safety: overrides and the AI deny rule (NX-E120)', () => {
  it.each([[{ yes: true }], [{ acceptDep: ['x-lib'] }], [{ acceptBaselineFailure: 'known broken tests here' }], [{ restart: true }]])('NEXUS_FORBID_OVERRIDES=1 refuses %j with exit 2 and writes nothing', async (extra) => {
    const dir = cleanRepo(22);
    const out = path.join(tmp('nxu-parent-'), 'ev');
    const before = snapshot(dir);
    const r = await upgrade({ project: dir, out, json: true, ...extra } as never, { env: { HOME: '/nobody', NEXUS_FORBID_OVERRIDES: '1' } });
    expect(r.exit).toBe(2);
    expect(r.env.errors[0]!.code).toBe('NX-E120');
    expect(existsSync(out)).toBe(false);
    expect(snapshot(dir)).toEqual(before);
  });
});
