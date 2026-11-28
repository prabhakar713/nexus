import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UpgradeEnvelopeSchema, type UpgradeEnvelope } from '../src/upgrade/tmp-schemas.js';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, tmp } from './upgrade-fakes.js';
import { createHash } from 'node:crypto';

afterEach(cleanup);

const docker = fakeProvider({ 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });
const full = { apply: true, execute: true, commit: true, yes: true } as const;

async function scenarios(): Promise<Array<[string, UpgradeEnvelope, number]>> {
  const out: Array<[string, UpgradeEnvelope, number]> = [];
  const add = async (name: string, args: Record<string, unknown>, ports: Record<string, unknown>, repo = () => cleanRepo(22)): Promise<void> => {
    const r = await upgrade({ project: repo(), out: tmp('nxu-ev-'), json: true, ...args } as never, ports as never);
    out.push([name, r.env, r.exit]);
  };
  await add('dry run', {}, {});
  await add('green', { ...full, bumpRuntime: true }, { provider: docker, validate: fakeValidate(() => ({})) });
  await add('amber', { ...full }, { provider: docker, validate: fakeValidate(() => ({})) });
  await add('red tests', { ...full }, { provider: docker, validate: fakeValidate((n) => (n === 24 ? { test: 'failed' } : {})) });
  await add('refused', { project: '/nonexistent/x' }, {});
  await add('paused', { apply: true, commit: true, from: 22 }, { prompt: fakePrompt('tty-none') }, () => fixtureRepo('service-node22'));
  await add('hop-complete', { ...full, from: 18 }, { provider: docker, validate: fakeValidate(() => ({})) }, () => fixtureRepo('service-node18'));
  await add('nothing to do', {}, {}, () => cleanRepo(24));
  return out;
}

describe('envelope nexus.upgrade/1', () => {
  it('every kind of run produces an envelope that matches the schema', async () => {
    for (const [name, env] of await scenarios()) {
      const parsed = UpgradeEnvelopeSchema.safeParse(env);
      expect(parsed.success, `${name}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 2))}`).toBe(true);
      expect(env.schema).toBe('nexus.upgrade/1');
      expect(env.command).toBe('upgrade');
    }
  });

  it('exit codes follow 01 section 4: 0 green/amber/planned/paused, 1 red or blocked, 2 refusal', async () => {
    const map = Object.fromEntries((await scenarios()).map(([n, e, x]) => [n, [e.status, e.verdict, x, e.exitCode]]));
    expect(map['dry run']).toEqual(['planned', null, 0, 0]);
    expect(map['green']).toEqual(['complete', 'GREEN', 0, 0]);
    expect(map['amber']).toEqual(['complete', 'AMBER', 0, 0]);
    expect(map['red tests']).toEqual(['blocked', 'RED', 1, 1]);
    expect(map['refused']).toEqual(['refused', null, 2, 2]);
    expect(map['paused']).toEqual(['paused', null, 0, 0]);
    expect(map['hop-complete']).toEqual(['hop-complete', null, 0, 0]);
    expect(map['nothing to do']![2]).toBe(0);
  });

  it('a verdict exists exactly when the run finished or was blocked, with a rule for RED and AMBER and none for GREEN', async () => {
    for (const [name, env] of await scenarios()) {
      if (env.verdict === null) { expect(env.verdictRule, name).toBeNull(); expect(env.verdictReason, name).toBeNull(); }
      else if (env.verdict === 'GREEN') expect(env.verdictRule, name).toBeNull();
      else expect(env.verdictRule, name).toMatch(/^[RA]\d$/);
    }
  });

  it('--json puts the envelope alone on standard output and the error lines on standard error', async () => {
    const r = await upgrade({ project: '/nonexistent/x', out: tmp('nxu-ev-'), json: true });
    expect(r.result.stdoutText).toBeUndefined();
    expect((r.result.stdout as UpgradeEnvelope).schema).toBe('nexus.upgrade/1');
    expect(r.stderr[0]).toMatch(/^NX-E101 /);
  });

  it('without --json, standard output is the text screen and there is no stderr noise', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-') });
    expect(r.result.stdout).toBeUndefined();
    expect(typeof r.result.stdoutText).toBe('string');
    expect(r.stderr).toEqual([]);
  });

  it('summary.json in the evidence folder is the same envelope, and its manifest hash matches the file', async () => {
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: cleanRepo(22), out, json: true });
    const fromFile = JSON.parse(readFileSync(path.join(out, 'upgrade', 'summary.json'), 'utf8')) as UpgradeEnvelope;
    expect(fromFile).toEqual(r.env);
    const sha = createHash('sha256').update(readFileSync(path.join(out, 'upgrade', 'manifest.json'))).digest('hex');
    expect(r.env.evidence.manifestSha256).toBe(sha);
  });

  it('paths in the envelope use forward slashes only', async () => {
    for (const [name, env] of await scenarios()) {
      const text = JSON.stringify([env.service.dir, env.evidence.dir, env.evidence.files.map((f) => f.path), env.openItems.map((i) => i.file), env.changes.files.map((f) => f.file)]);
      expect(text.includes('\\\\'), name).toBe(false);
    }
  });

  it('run id, timestamps and ticket are carried', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ticket: 'CHG-1234', json: true });
    expect(r.env.run.id).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{4}$/);
    expect(r.env.run.ticket).toBe('CHG-1234');
    expect(Date.parse(r.env.run.finishedAt)).toBeGreaterThanOrEqual(Date.parse(r.env.run.startedAt));
  });

  it('every refusal and block has a catalogue code, a title, a why and a fix, each a single line', async () => {
    for (const [name, env] of await scenarios()) {
      for (const e of env.errors) {
        expect(e.code, name).toMatch(/^NX-[EWI]\d{3}$/);
        for (const t of [e.title, e.why, e.fix]) { expect((t ?? '').length, `${name} ${e.code}`).toBeGreaterThan(3); expect(t ?? '').not.toMatch(/[\r\n]/); }
      }
    }
  });

  it('the stage list names the stages of 01 section 2 and each stage has a duration and summary', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...full, json: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    const names = new Set(r.env.stages.map((s) => s.name));
    for (const n of ['understand', 'baseline', 'plan', 'detect', 'dry-run', 'apply', 'verify']) expect(names.has(n as never), n).toBe(true);
    for (const s of r.env.stages) { expect(s.durationMs).toBeGreaterThanOrEqual(0); expect(s.summary.length).toBeGreaterThan(0); }
  });
});
