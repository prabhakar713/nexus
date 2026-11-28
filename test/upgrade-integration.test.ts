import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UpgradeEnvelopeSchema } from '../src/upgrade/tmp-schemas.js';
import { upgrade } from './upgrade-cli.js';
import { cleanup, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, git, read, recordingGit, tmp } from './upgrade-fakes.js';

afterEach(cleanup);

const ALL_DOCKER = fakeProvider.bind(null, { 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });

describe('integration: whole flow on a copy of service-node18 (real library functions, fake provider, no Docker, no network)', () => {
  it('without --from the fixture is refused: its CI matrix is a variable and NEXUS does not guess (NX-E302)', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out }, { prompt: fakePrompt('tty-none') });
    expect(r.exit).toBe(2);
    expect(r.text).toContain('NX-E302');
    expect(r.text).toContain('REFUSED');
    expect(git(dir, 'status', '--short')).toBe('');
  });

  it('dry run (the default): plans, writes nothing in the project, evidence is outside it', async () => {
    const dir = fixtureRepo('service-node18');
    const head = git(dir, 'rev-parse', 'HEAD');
    const out = tmp('nxu-ev-');
    const validate = fakeValidate(() => ({}));
    const r = await upgrade({ project: dir, out, from: 18, json: true }, { prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate });
    expect(r.exit).toBe(0);
    expect(r.env.status).toBe('planned');
    expect(r.env.verdict).toBeNull();
    expect(r.env.mode).toMatchObject({ apply: false, execute: false, commit: false });
    expect(r.env.path.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['18-20', '20-22', '22-24']);
    expect(validate.calls).toHaveLength(0); // no --execute: no test is run
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(dir, 'status', '--short')).toBe('');
    expect(existsSync(path.join(out, 'upgrade', 'state.json'))).toBe(true);
    expect(existsSync(path.join(out, '01-discovery', 'scan.json'))).toBe(true);
    expect(existsSync(path.join(out, 'upgrade', 'summary.json'))).toBe(true);
    expect(path.relative(dir, out).startsWith('..')).toBe(true);
    expect(UpgradeEnvelopeSchema.safeParse(r.env).success).toBe(true);
  });

  it('a real hop: --apply --execute --commit commits locally, runs the tests on the target Node, leaves the tree clean, never pushes', async () => {
    const dir = fixtureRepo('service-node18');
    const before = git(dir, 'rev-parse', 'HEAD').trim();
    const out = tmp('nxu-ev-');
    const validate = fakeValidate(() => ({}));
    const gitPort = recordingGit();
    const r = await upgrade({ project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 2, json: true },
      { git: gitPort, prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate });
    expect(r.exit).toBe(0);
    expect(r.env.status).toBe('hop-complete');
    // baseline on Node 18, then hop 1 on Node 20 and hop 2 on Node 22
    expect(validate.calls.map((c) => c.node)).toEqual([18, 20, 22]);
    expect(validate.calls.every((c) => c.isolate === true && c.execute === true)).toBe(true);
    // the commit exists locally, the tree is clean, the edit is in the file
    const log = git(dir, 'log', '--format=%s').trim().split('\n');
    expect(log[0]).toMatch(/^nexus: node 20 to 22 \(hop 2 of 3\)/);
    expect(log[log.length - 1]).toBe('fixture');
    expect(git(dir, 'rev-parse', 'HEAD').trim()).not.toBe(before);
    expect(git(dir, 'status', '--short')).toBe('');
    expect(git(dir, 'remote')).toBe('');
    expect(git(dir, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe('1');
    expect(read(dir, 'src/server.js') + read(dir, 'src/config.mjs')).not.toMatch(/util\.isArray|assert \{/);
    // the git port has no push, pull, fetch or merge to call
    expect(Object.keys(gitPort).sort()).toEqual(['branch', 'calls', 'commit', 'dirty', 'hasIdentity', 'head', 'isAncestor', 'isRepo']);
    expect(r.env.changes.commits).toHaveLength(1);
    expect(r.env.changes.edits).toBe(3);
    expect(r.env.path.hops.map((h) => h.status)).toEqual(['verified', 'verified', 'pending']);
    expect(r.env.next.command).toContain('--apply');
    // evidence of the hop
    expect(existsSync(path.join(out, '03-recipes', 'hop-2.plan.json'))).toBe(true);
    expect(existsSync(path.join(out, '07-validate-node24', 'hop-2-node22', 'test.log'))).toBe(true);
    expect(existsSync(path.join(out, 'commands.csv'))).toBe(true);
    expect(UpgradeEnvelopeSchema.safeParse(r.env).success).toBe(true);
  });

  it('resume: the next run continues at hop 3, does not repeat the baseline or the finished hops, keeps the run id', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const v1 = fakeValidate(() => ({}));
    const first = await upgrade({ project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 2, json: true },
      { prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate: v1 });
    expect(first.env.status).toBe('hop-complete');

    const v2 = fakeValidate(() => ({}));
    const second = await upgrade({ project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 'all' },
      { prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate: v2 });
    expect(second.text).toContain('Resuming run');
    expect(second.text).toContain('at hop 3 of 3');
    expect(v2.calls.map((c) => c.node)).toEqual([24]); // only hop 3 is verified; no new baseline
    expect(second.env.run.id).toBe(first.env.run.id);
    expect(second.env.status).toBe('complete');
    expect(second.env.path.hops.map((h) => h.status)).toEqual(['verified', 'verified', 'verified']);
    expect(second.env.changes.commits.length).toBe(2);
    expect(git(dir, 'status', '--short')).toBe('');
    expect(second.env.tests.baseline?.node).toBe(18); // the first run's baseline is carried
  });

  it('resume accepts a HEAD that is a descendant of the saved one (an engineer committed in between)', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const args = { project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 1, json: true } as const;
    const ports = () => ({ prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate: fakeValidate(() => ({})) });
    await upgrade(args, ports());
    // an engineer commits something between the runs
    const fs = await import('node:fs');
    fs.writeFileSync(path.join(dir, 'NOTES.md'), 'hand written\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'hand written');
    const r = await upgrade({ ...args, json: false }, ports());
    expect(r.exit).toBe(0);
    expect(r.text.replace(/\s+/g, ' ')).toContain('is a descendant');
  });
});

describe('integration: raw files of the evidence', () => {
  it('summary.json is the envelope and carries no source text or URL', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    await upgrade({ project: dir, out, from: 18, execute: true }, { prompt: fakePrompt('tty-none'), provider: ALL_DOCKER(), validate: fakeValidate(() => ({})) });
    const text = readFileSync(path.join(out, 'upgrade', 'summary.json'), 'utf8');
    expect(UpgradeEnvelopeSchema.safeParse(JSON.parse(text)).success).toBe(true);
    expect(text).not.toMatch(/https?:\/\//);
    for (const snippet of readFileSync(path.join(dir, 'src', 'server.js'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length > 25)) {
      expect(text.includes(snippet), snippet).toBe(false);
    }
  });
});
