import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeClock, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, git, tmp } from './upgrade-fakes.js';

afterEach(cleanup);

const docker = fakeProvider({ 14: 'docker', 16: 'docker', 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });
const all = { apply: true, execute: true, commit: true, yes: true, hops: 'all' } as const;
const statuses = (env: { path: { hops: Array<{ status: string }> } }) => env.path.hops.map((h) => h.status);

describe('multi-hop path (T52)', () => {
  it('walks 18 to 20 to 22 to 24 one hop at a time, a commit per hop that changed something', async () => {
    const dir = fixtureRepo('service-node18');
    const v = fakeValidate(() => ({}));
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), from: 18, ...all, json: true }, { provider: docker, validate: v });
    expect(r.env.status).toBe('complete');
    expect(statuses(r.env)).toEqual(['verified', 'verified', 'verified']);
    expect(v.calls.map((c) => c.node)).toEqual([18, 20, 22, 24]);
    const subjects = git(dir, 'log', '--format=%s').trim().split('\n');
    expect(subjects.filter((s) => s.startsWith('nexus: node')).length).toBe(2);
    expect(git(dir, 'status', '--short')).toBe('');
  });

  it('--hops 1 does the first hop only; the same command again continues', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const args = { project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 1, json: true } as const;
    const a = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(statuses(a.env)).toEqual(['verified', 'pending', 'pending']);
    expect(a.env.status).toBe('hop-complete');
    const b = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(statuses(b.env)).toEqual(['verified', 'verified', 'pending']);
    const c = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(statuses(c.env)).toEqual(['verified', 'verified', 'verified']);
    expect(c.env.status).toBe('complete');
    expect(new Set([a.env.run.id, b.env.run.id, c.env.run.id]).size).toBe(1);
  });

  it('stops at the first red gate: no later hop is touched', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const v = fakeValidate((node) => (node === 22 ? { test: 'failed' } : {}));
    const r = await upgrade({ project: dir, out, from: 18, ...all, json: true }, { provider: docker, validate: v });
    expect(r.exit).toBe(1);
    expect(r.env.status).toBe('blocked');
    expect(statuses(r.env)).toEqual(['verified', 'failed', 'pending']);
    expect(v.calls.map((c) => c.node)).toEqual([18, 20, 22]); // never Node 24
    expect(r.env.next.hint.length).toBeGreaterThan(0);
  });

  it('resume after a red verify: the fixed hop is verified again, nothing is applied twice', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const fail = fakeValidate((node) => (node === 22 ? { test: 'failed' } : {}));
    await upgrade({ project: dir, out, from: 18, ...all, json: true }, { provider: docker, validate: fail });
    const commitsAfterFail = git(dir, 'rev-list', '--count', 'HEAD').trim();
    const ok = fakeValidate(() => ({}));
    const prompt = fakePrompt('tty-none');
    const r = await upgrade({ project: dir, out, from: 18, ...all }, { provider: docker, validate: ok, prompt });
    expect(r.text).toContain('Resuming run');
    expect(r.text.replace(/\s+/g, ' ')).toContain('at hop 2 of 3, verify');
    expect(ok.calls.map((c) => c.node)).toEqual([22, 24]);
    expect(r.env.status).toBe('complete');
    expect(statuses(r.env)).toEqual(['verified', 'verified', 'verified']);
    // hop 2 was not applied a second time: only hop 3 added a commit
    expect(Number(git(dir, 'rev-list', '--count', 'HEAD').trim()) - Number(commitsAfterFail)).toBeLessThanOrEqual(1);
  });

  it('HEAD ancestry: a HEAD that is not a descendant of the saved one refuses to resume (NX-E801)', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const args = { project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 2, json: true } as const;
    await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    git(dir, 'reset', '--hard', '-q', 'HEAD~1');
    const r = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(r.exit).toBe(2);
    expect(r.env.errors[0]!.code).toBe('NX-E801');
  });

  it('an uncommitted hop blocks the next run until the tree is clean again (NX-E204)', async () => {
    const dir = fixtureRepo('service-node22');
    const out = tmp('nxu-ev-');
    const args = { project: dir, out, from: 22, apply: true, execute: true, yes: true, json: true } as const;
    const a = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(a.env.changes.commits).toHaveLength(0);
    const b = await upgrade(args, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(b.env.errors[0]!.code).toBe('NX-E204');
  });

  it('--from different from the saved run refuses (NX-E801); --restart starts a new run and keeps the old state aside', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const base = { project: dir, out, apply: true, execute: true, commit: true, yes: true, hops: 1, json: true } as const;
    const first = await upgrade({ ...base, from: 18 }, { provider: docker, validate: fakeValidate(() => ({})) });
    const other = await upgrade({ ...base, from: 20 }, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(other.env.errors[0]!.code).toBe('NX-E801');
    const again = await upgrade({ ...base, from: 18, restart: true, apply: false, commit: false, execute: false, yes: false }, { clock: fakeClock('2026-11-29T10:00:00.000Z', 'c3d4') });
    expect(again.env.run.id).not.toBe(first.env.run.id);
    expect(readdirSync(path.join(out, 'upgrade')).some((n) => n.startsWith('state.') && n !== 'state.json')).toBe(true);
  });

  it('a different NEXUS version cannot resume the state (NX-E801)', async () => {
    const dir = cleanRepo(18);
    const out = tmp('nxu-ev-');
    await upgrade({ project: dir, out, json: true }, { nexusVersion: '1.0.0' });
    const r = await upgrade({ project: dir, out, json: true }, { nexusVersion: '2.0.0' });
    expect(r.env.errors[0]!.code).toBe('NX-E801');
  });

  it('a damaged state file is refused (NX-E802)', async () => {
    const dir = cleanRepo(18);
    const out = tmp('nxu-ev-');
    await upgrade({ project: dir, out, json: true });
    writeFileSync(path.join(out, 'upgrade', 'state.json'), '{ broken');
    const r = await upgrade({ project: dir, out, json: true });
    expect(r.env.errors[0]!.code).toBe('NX-E802');
  });

  it('a second run is refused while one holds the lock (NX-E803); a lock older than 6 hours is taken over', async () => {
    const dir = cleanRepo(18);
    const out = tmp('nxu-ev-');
    mkdirSync(path.join(out, 'upgrade'), { recursive: true });
    writeFileSync(path.join(out, 'upgrade', 'run.lock'), `pid=1\nstarted=2026-11-28T09:59:00.000Z\n`);
    const held = await upgrade({ project: dir, out, json: true });
    expect(held.exit).toBe(2);
    expect(held.env.errors[0]!.code).toBe('NX-E803');
    writeFileSync(path.join(out, 'upgrade', 'run.lock'), `pid=1\nstarted=2026-11-27T00:00:00.000Z\n`);
    const stale = await upgrade({ project: dir, out, json: true });
    expect(stale.exit).toBe(0);
  });

  it('the lock is released at the end of every run, also after a refusal or a red gate', async () => {
    const dir = cleanRepo(22);
    const out = tmp('nxu-ev-');
    await upgrade({ project: dir, out, execute: true, apply: true, commit: true, yes: true, json: true }, { provider: docker, validate: fakeValidate((n) => (n === 24 ? { test: 'failed' } : {})) });
    expect(() => readFileSync(path.join(out, 'upgrade', 'run.lock'))).toThrow();
  });

  it('--path jump is a single hop from the start to 24', async () => {
    const dir = fixtureRepo('service-node18');
    const v = fakeValidate(() => ({}));
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), from: 18, path: 'jump', apply: true, execute: true, commit: true, yes: true, json: true }, { provider: docker, validate: v });
    expect(r.env.path.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['18-24']);
    expect(v.calls.map((c) => c.node)).toEqual([18, 24]);
  });

  it('the service at 14 gets five hops', async () => {
    const r = await upgrade({ project: fixtureRepo('service-node14'), out: tmp('nxu-ev-'), from: 14, json: true });
    expect(r.env.path.hops).toHaveLength(5);
  });

  it('a hop that cannot be verified is retried by the next run that has --execute and a provider', async () => {
    const dir = cleanRepo(22);
    const out = tmp('nxu-ev-');
    const base = { project: dir, out, apply: true, commit: true, yes: true, json: true } as const;
    const a = await upgrade({ ...base, execute: true }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) });
    expect(a.env.verdict).toBe('AMBER');
    const v = fakeValidate(() => ({}));
    const b = await upgrade({ ...base, execute: true }, { provider: docker, validate: v });
    expect(v.calls.map((c) => c.node)).toEqual([24]);
    expect(statuses(b.env)).toEqual(['verified']);
    expect(readFileSync(path.join(out, 'upgrade', 'summary.json'), 'utf8')).toContain('"verified"');
  });
});
