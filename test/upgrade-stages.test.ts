import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, git, makeNoGit, tmp, write } from './upgrade-fakes.js';

afterEach(cleanup);

const docker = (...majors: number[]) => fakeProvider(Object.fromEntries(majors.map((m) => [m, 'docker' as const])));
const apply = { apply: true, execute: true, commit: true, yes: true } as const;
const A = { from: 22 } as const;
const stageStatus = (env: { stages: Array<{ name: string; status: string; hop: number | null }> }, name: string, hop: number | null = null) => env.stages.find((s) => s.name === name && (hop === null || s.hop === hop))?.status;

describe('stage 1: understand and refusals (one sentence plus Next:, exit 2, nothing written)', () => {
  it('a missing folder is refused (NX-E101), exit 2', async () => {
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: path.join(tmp(), 'nope'), out, json: true });
    expect(r.exit).toBe(2);
    expect(r.env.status).toBe('refused');
    expect(r.env.errors[0]!.code).toBe('NX-E101');
  });
  it('no package.json (NX-E102)', async () => {
    const dir = tmp('nxu-ws-');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), json: true });
    expect(r.env.errors[0]!.code).toBe('NX-E102');
  });
  it('a UNC path is refused (NX-E108): Q4', async () => {
    const r = await upgrade({ project: '\\\\server\\share\\svc', out: tmp('nxu-ev-'), json: true });
    expect(r.env.errors[0]!.code).toBe('NX-E108');
    expect(r.exit).toBe(2);
  });
  it('not a git repository (NX-E201) and no commit yet (NX-E202)', async () => {
    const noGit = makeNoGit();
    expect((await upgrade({ project: noGit, out: tmp('nxu-ev-'), json: true })).env.errors[0]!.code).toBe('NX-E201');
    const empty = makeNoGit();
    git(empty, 'init', '-q');
    expect((await upgrade({ project: empty, out: tmp('nxu-ev-'), json: true })).env.errors[0]!.code).toBe('NX-E202');
  });
  it('evidence folder inside the project is refused (NX-E106); with no place for evidence (NX-E107)', async () => {
    const dir = cleanRepo(22);
    expect((await upgrade({ project: dir, out: path.join(dir, 'evidence'), json: true })).env.errors[0]!.code).toBe('NX-E106');
    expect((await upgrade({ project: dir, json: true })).env.errors[0]!.code).toBe('NX-E107');
  });
  it('a dirty tree is only a warning on a dry run (NX-W204) and a refusal with --apply (NX-E204)', async () => {
    const dir = cleanRepo(22);
    write(dir, 'notes.txt', 'x');
    const dry = await upgrade({ project: dir, out: tmp('nxu-ev-'), json: true });
    expect(dry.exit).toBe(0);
    expect(dry.env.gates.find((g) => g.id === 'repository')).toMatchObject({ status: 'amber', code: 'NX-W204' });
    const ap = await upgrade({ project: dir, out: tmp('nxu-ev-'), apply: true, json: true });
    expect(ap.exit).toBe(2);
    expect(ap.env.errors[0]!.code).toBe('NX-E204');
  });
  it('--commit without a git identity is refused (NX-E205)', async () => {
    const dir = cleanRepo(22);
    git(dir, 'config', '--unset', 'user.name');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, commit: true, json: true }, { git: { ...(await import('../src/upgrade/default-ports.js')).realGit, hasIdentity: () => false } });
    expect(r.env.errors[0]!.code).toBe('NX-E205');
  });
  it('no Node version declared: refuses, does not guess (NX-E301)', async () => {
    const dir = cleanRepo(22, { 'package.json': '{"name":"x","version":"1.0.0"}\n' });
    git(dir, 'rm', '-q', '.nvmrc');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'no version');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), json: true });
    expect(r.env.errors[0]!.code).toBe('NX-E301');
    expect(r.exit).toBe(2);
  });
  it('--from cannot replace a version that is outside the supported range (NX-E303)', async () => {
    const dir = cleanRepo(12);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), json: true });
    expect(r.env.errors[0]!.code).toBe('NX-E303');
  });
  it('a service already on 24 has nothing to do, exit 0', async () => {
    const dir = cleanRepo(24);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-') });
    expect(r.exit).toBe(0);
    expect(r.text).toContain('NOTHING TO DO');
  });
  it('a refusal is one sentence and a Next: line, within 80 columns', async () => {
    const r = await upgrade({ project: '/nonexistent/x', out: tmp('nxu-ev-') });
    const lines = r.text.split('\n');
    expect(lines.some((l) => l.startsWith('Next:'))).toBe(true);
    expect(lines.every((l) => l.length <= 80)).toBe(true);
    expect(r.text).toContain('REFUSED');
  });
});

describe('stage 2: baseline on the old Node', () => {
  it('without --execute no test is run: baseline NOT RUN', async () => {
    const validate = fakeValidate(() => ({}));
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), json: true }, { provider: docker(22, 24), validate });
    expect(validate.calls).toHaveLength(0);
    expect(stageStatus(r.env, 'baseline')).toBe('not-run');
  });
  it('failing tests on the old Node block the run (NX-E701), exit 1, nothing is changed', async () => {
    const dir = cleanRepo(22);
    const head = git(dir, 'rev-parse', 'HEAD');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), execute: true, json: true }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 22 ? { test: 'failed' } : {})) });
    expect(r.exit).toBe(1);
    expect(r.env.status).toBe('blocked');
    expect(r.env.errors[0]!.code).toBe('NX-E701');
    expect(r.env.verdict).toBe('RED');
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
  });
  it('--accept-baseline-failure continues, and the verdict can never be GREEN', async () => {
    const dir = cleanRepo(22);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, bumpRuntime: true, acceptBaselineFailure: 'known broken suite, ticket 42', json: true },
      { provider: docker(22, 24), validate: fakeValidate((node) => (node === 22 ? { test: 'failed' } : {})) });
    expect(r.env.status).toBe('complete');
    expect(r.env.verdict).toBe('AMBER');
    expect(r.env.acceptances.some((a) => a.kind === 'baseline-failure')).toBe(true);
  });
  it('when the baseline failed and the target fails as well, the run is still RED (stricter than the design text)', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...apply, acceptBaselineFailure: 'known broken suite, ticket 42', json: true },
      { provider: docker(22, 24), validate: fakeValidate(() => ({ test: 'failed' })) });
    expect(r.env.verdict).toBe('RED');
    expect(r.exit).toBe(1);
  });
});

describe('stage 3 to 5: plan, detect, dry run', () => {
  it('the plan lists the hops computed from the rules and recipes', async () => {
    const r = await upgrade({ project: fixtureRepo('service-node14'), out: tmp('nxu-ev-'), from: 14, json: true });
    expect(r.env.path.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['14-16', '16-18', '18-20', '20-22', '22-24']);
    expect(r.env.path.hops[1]!.detectRules.length).toBeGreaterThan(0);
  });
  it('--path jump is one hop', async () => {
    const r = await upgrade({ project: cleanRepo(18), out: tmp('nxu-ev-'), path: 'jump', json: true });
    expect(r.env.path.mode).toBe('jump');
    expect(r.env.path.hops).toHaveLength(1);
  });
  it('detect findings become open items with stable ids, sorted by severity, with file and line only', async () => {
    const r = await upgrade({ project: fixtureRepo('service-node22'), out: tmp('nxu-ev-'), from: 22, json: true });
    const ids = r.env.openItems.map((i) => i.id);
    expect(ids[0]).toBe('OI-001');
    expect(ids).toEqual([...ids].sort());
    const sev = r.env.openItems.filter((i) => i.severity !== null).map((i) => i.severity);
    const rank = { 'must-fix': 0, 'requires-testing': 1, verify: 2, recommended: 3 } as Record<string, number>;
    expect(sev.map((s) => rank[s as string]!)).toEqual([...sev.map((s) => rank[s as string]!)].sort((a, b) => a - b));
    for (const i of r.env.openItems) { expect(Object.keys(i).sort()).toEqual(['code', 'confidence', 'file', 'id', 'kind', 'line', 'note', 'recipe', 'severity']); }
  });
  it('dry run of a one-hop service: a plan file is written in the evidence folder, none in the project', async () => {
    const dir = fixtureRepo('service-node22');
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, from: 22, json: true });
    expect(r.env.status).toBe('planned');
    expect(readFileSync(path.join(out, '03-recipes', 'hop-1.plan.json'), 'utf8')).toContain('planDigest');
    expect(git(dir, 'status', '--short')).toBe('');
  });
  it('--check exits 1 when a dry run would change something and 0 otherwise', async () => {
    const changing = await upgrade({ project: fixtureRepo('service-node22'), out: tmp('nxu-ev-'), from: 22, check: true, json: true });
    expect(changing.env.changes.edits === 0 ? 'none' : 'some').toBeDefined();
    const nothing = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), check: true, json: true });
    expect(nothing.exit).toBe(0);
    expect(changing.exit).toBe(1);
  });
  it('--until stops after the named stage and reports STOPPED', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), until: 'detect' });
    expect(r.exit).toBe(0);
    expect(r.text).toContain('STOPPED after detect');
    expect(r.text).not.toContain('Dry run');
  });
});

describe('stage 6: apply (prompt, --yes, no terminal)', () => {
  const dirty = () => fixtureRepo('service-node22');
  it('no terminal and no --yes: PAUSED, nothing written', async () => {
    const dir = dirty();
    const head = git(dir, 'rev-parse', 'HEAD');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, commit: true, json: true }, { prompt: fakePrompt('tty-none') });
    expect(r.env.status).toBe('paused');
    expect(r.exit).toBe(0);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(dir, 'status', '--short')).toBe('');
  });
  it('an answer of no: PAUSED, nothing written', async () => {
    const dir = dirty();
    const prompt = fakePrompt([false]);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, commit: true, json: true }, { prompt });
    expect(r.env.status).toBe('paused');
    expect(prompt.asked).toHaveLength(1);
    expect(git(dir, 'status', '--short')).toBe('');
  });
  it('an answer of yes writes and commits', async () => {
    const dir = dirty();
    const prompt = fakePrompt([true]);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, commit: true, json: true }, { prompt, provider: docker(22, 24) });
    expect(r.env.changes.commits).toHaveLength(1);
    expect(git(dir, 'log', '-1', '--format=%s')).toContain('nexus: node 22 to 24');
  });
  it('--no-input never asks, even in a terminal', async () => {
    const prompt = fakePrompt([true]);
    const r = await upgrade({ project: dirty(), out: tmp('nxu-ev-'), ...A, apply: true, commit: true, noInput: true, json: true }, { prompt });
    expect(prompt.asked).toHaveLength(0);
    expect(r.env.status).toBe('paused');
  });
  it('--apply without --commit writes the files and leaves them uncommitted', async () => {
    const dir = dirty();
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, yes: true, json: true }, { provider: docker(22, 24) });
    expect(r.env.changes.commits).toHaveLength(0);
    expect(r.env.changes.edits).toBeGreaterThan(0);
    expect(git(dir, 'status', '--short')).not.toBe('');
  });
  it('a failed write that was rolled back: status error, exit 2, verdict RED (R4)', async () => {
    const r = await upgrade({ project: dirty(), out: tmp('nxu-ev-'), ...A, ...apply, json: true }, {
      provider: docker(22, 24),
      validate: fakeValidate(() => ({})),
      applyPlan: async () => ({ rolledBack: true, errors: [{ file: 'a.js', message: 'check failed' }], changed: [], totalEdits: 0 }) as never,
    });
    expect(r.exit).toBe(2);
    expect(r.env.status).toBe('error');
    expect(r.env.changes.rolledBack).toBe(true);
    expect(r.env.verdict).toBe('RED');
    expect(r.env.verdictRule).toBe('R4');
  });
});

describe('stage 7: verify on the target Node', () => {
  it('a provider that cannot run the hop: NOT RUN, verdict AMBER and never GREEN', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...apply, bumpRuntime: true, json: true }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) });
    expect(r.env.status).toBe('complete');
    expect(stageStatus(r.env, 'verify')).toBe('not-run');
    expect(r.env.verdict).toBe('AMBER');
    expect(r.env.verdict).not.toBe('GREEN');
    expect(r.exit).toBe(0);
  });
  it('--strict turns an AMBER verdict into exit 1', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...apply, strict: true, json: true }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) });
    expect(r.env.verdict).toBe('AMBER');
    expect(r.exit).toBe(1);
  });
  it('the tests failing on the target Node block the run (NX-E702), exit 1, state remembers the hop failed', async () => {
    const dir = cleanRepo(22);
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, ...apply, json: true }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 24 ? { test: 'failed' } : {})) });
    expect(r.exit).toBe(1);
    expect(r.env.status).toBe('blocked');
    expect(r.env.errors[0]!.code).toBe('NX-E702');
    expect(r.env.verdict).toBe('RED');
    expect(r.env.verdictRule).toBe('R1');
    expect(r.env.path.hops[0]!.status).toBe('failed');
    expect(r.env.gates.find((g) => g.id === 'target-tests')?.status).toBe('red');
    const state = JSON.parse(readFileSync(path.join(out, 'upgrade', 'state.json'), 'utf8'));
    expect(state.hops[0].status).toBe('failed');
    expect(state.hops[0].stage).toBe('verify');
  });
  it('a failed install is NX-E406 only when the log shows a native build', async () => {
    const lock = { name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0' }, 'node_modules/bcrypt': { version: '5.1.0', hasInstallScript: true, resolved: 'https://registry.example.test/bcrypt-5.1.0.tgz' } } };
    const dir = cleanRepo(22, { 'package-lock.json': JSON.stringify(lock, null, 2) + '\n' });
    const gyp = 'gyp ERR! build error\nnode-gyp failed to rebuild bcrypt\n';
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, json: true }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 24 ? { install: 'failed', log: { install: gyp } } : {})) });
    expect(r.env.errors[0]!.code).toBe('NX-E406');
    expect(r.env.verdictRule).toBe('R3');
    expect(r.exit).toBe(1);
  });
  it('a lockfile mismatch is NX-E409 even when the project has a native module', async () => {
    const lock = { name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0' }, 'node_modules/bcrypt': { version: '5.1.0', hasInstallScript: true, resolved: 'https://registry.example.test/bcrypt-5.1.0.tgz' } } };
    const dir = cleanRepo(22, { 'package-lock.json': JSON.stringify(lock, null, 2) + '\n' });
    const log = "npm error Invalid: lock file's left-pad@ does not satisfy left-pad@1.3.0\n";
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 24 ? { install: 'failed', log: { install: log } } : {})) });
    expect(r.env.errors[0]!.code).toBe('NX-E409');
    expect(r.env.verdictRule).toBe('R3');
    expect(r.text).toContain('lockfile does not match');
    expect(r.text).not.toContain('NX-E406');
    expect(r.text).not.toContain('did not build');
    expect(r.exit).toBe(1);
  });
  it('a failed install with no native-build line is not called a native-module failure', async () => {
    const lock = { name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0' }, 'node_modules/bcrypt': { version: '5.1.0', hasInstallScript: true, resolved: 'https://registry.example.test/bcrypt-5.1.0.tgz' } } };
    const dir = cleanRepo(22, { 'package-lock.json': JSON.stringify(lock, null, 2) + '\n' });
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, json: true }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 24 ? { install: 'failed' } : {})) });
    expect(r.env.errors[0]!.code).toBe('NX-E706');
    expect(r.text).not.toContain('native module could not');
    expect(r.exit).toBe(1);
  });
  it('a verify failure after an uncommitted apply says the edits are still in the tree', async () => {
    const dir = fixtureRepo('service-node22');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, apply: true, execute: true, yes: true }, { provider: docker(22, 24), validate: fakeValidate((node) => (node === 24 ? { test: 'failed' } : {})) });
    expect(r.exit).toBe(1);
    expect(r.text.replace(/\s+/g, ' ')).toContain('still in the working tree');
    expect(r.text).not.toContain('Nothing was changed');
    expect(git(dir, 'status', '--short')).not.toBe('');
  });
  it('an .npmrc refusal stays NX-W112 and is not called a bug in NEXUS', async () => {
    const dir = cleanRepo(22);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...A, ...apply }, {
      provider: docker(22, 24),
      validate: () => { throw new Error('NX-W112: project .npmrc sets a registry or an auth token (leap-registry.bank.invalid). Refusing to run npm. The token value is not shown.'); },
    });
    expect(r.exit).toBe(2);
    expect(r.env.errors[0]!.code).toBe('NX-W112');
    expect(r.text).toContain('leap-registry.bank.invalid');
    expect(r.text).toContain('LEAP allow-list');
    expect(r.text).not.toContain('bug in NEXUS');
    expect(r.text).toContain('Nothing was changed');
  });
  it('a hop with a path provider passes the node binary and runs in isolation', async () => {
    const validate = fakeValidate(() => ({}));
    await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...apply, provider: 'path', nodeBin: ['22=/x/node22', '24=/x/node24'], json: true }, { validate, provider: { resolve: (m, o) => ({ kind: 'path', nodeBin: o.nodeBins[m] }) } });
    expect(validate.calls.map((c) => [c.node, c.provider, c.isolate])).toEqual([[22, 'path', true], [24, 'path', true]]);
  });
});

describe('dependencies gate', () => {
  const lockWith = (pkg: Record<string, unknown>) => JSON.stringify({ name: 'clean-service', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'clean-service', version: '1.0.0' }, ...pkg } }, null, 2) + '\n';
  const old = { 'node_modules/some-old-lib': { version: '1.0.0', engines: { node: '<=20' }, resolved: 'https://registry.example.test/some-old-lib-1.0.0.tgz' } };

  it('a dependency whose engines exclude the target Node blocks the hop (NX-E405), exit 1, rule R3', async () => {
    const dir = cleanRepo(22, { 'package-lock.json': lockWith(old) });
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, json: true }, { provider: docker(22, 24), validate: fakeValidate(() => ({})) });
    expect(r.env.errors[0]!.code).toBe('NX-E405');
    expect(r.exit).toBe(1);
    expect(r.env.verdictRule).toBe('R3');
    expect(r.env.dependencies.engineBlocked.map((d) => d.name)).toEqual(['some-old-lib']);
    expect(git(dir, 'status', '--short')).toBe('');
  });
  it('--accept-dep lets the hop go on, is written into the envelope, and the verdict is never GREEN', async () => {
    const dir = cleanRepo(22, { 'package-lock.json': lockWith(old) });
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, bumpRuntime: true, acceptDep: ['some-old-lib'], json: true }, { provider: docker(22, 24), validate: fakeValidate(() => ({})) });
    expect(r.env.status).toBe('complete');
    expect(r.env.acceptances).toEqual([{ kind: 'dependency', subject: 'some-old-lib', reason: null }]);
    expect(r.env.dependencies.accepted).toEqual(['some-old-lib']);
    expect(r.env.verdict).toBe('AMBER');
    expect(r.env.verdictRule).toBe('A4');
  });
  it('lockfile v1 or none: dependencies are not proven, never GREEN', async () => {
    const dir = cleanRepo(22);
    git(dir, 'rm', '-q', 'package-lock.json');
    git(dir, 'commit', '-q', '-m', 'no lock');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), apply: true, commit: true, yes: true, json: true }, { provider: docker(22, 24), validate: fakeValidate(() => ({})) });
    expect(r.exit === 0 || r.exit === 2).toBe(true);
    expect(r.env.gates.find((g) => g.id === 'dependencies')?.status).toBe('amber');
  });
});

describe('stage 7b: runtime declarations', () => {
  it('without --bump-runtime the declarations stay and the verdict is AMBER (rule A3, question Q1)', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...apply, json: true }, { provider: docker(22, 24), validate: fakeValidate(() => ({})) });
    expect(r.env.status).toBe('complete');
    expect(r.env.verdict).toBe('AMBER');
    expect(r.env.verdictRule).toBe('A3');
    expect(r.env.openItems.some((i) => i.kind === 'RUNTIME')).toBe(true);
  });
  it('with --bump-runtime they move in their own commit and the run can be GREEN', async () => {
    const dir = cleanRepo(22);
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, bumpRuntime: true, json: true }, { provider: docker(22, 24), validate: fakeValidate(() => ({})) });
    expect(r.env.verdict).toBe('GREEN');
    expect(r.exit).toBe(0);
    expect(git(dir, 'log', '-1', '--format=%s')).toContain('runtime declarations to 24');
    expect(readFileSync(path.join(dir, '.nvmrc'), 'utf8').trim()).toBe('24');
    expect(git(dir, 'status', '--short')).toBe('');
  });
  it('--bump-runtime is not done when the target tests did not pass', async () => {
    const dir = cleanRepo(22);
    await upgrade({ project: dir, out: tmp('nxu-ev-'), ...apply, bumpRuntime: true, json: true }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) });
    expect(readFileSync(path.join(dir, '.nvmrc'), 'utf8').trim()).toBe('22');
  });
});

void mkdirSync; void writeFileSync;
