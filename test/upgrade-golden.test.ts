import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeProvider, fakePrompt, fakeValidate, fixtureRepo, git, normalise, tmp, write } from './upgrade-fakes.js';

afterEach(cleanup);

/**
 * Golden screens of the mock sessions of 07-mock-sessions.md that belong to `upgrade` (a, b, d and a refusal), produced with fake ports:
 * a fixed clock, a fake provider, no Docker, no network. Scratch paths, hashes and the run id are normalised.
 * Session f of 07 is `doctor` and belongs to the other worker. To refresh the files after an intended change: UPDATE_GOLDEN=1 npx vitest run test/upgrade-golden.test.ts
 */
const GOLDEN = path.resolve(__dirname, 'golden');
function check(name: string, text: string): void {
  const file = path.join(GOLDEN, name);
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(file)) {
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(file, text);
  }
  expect(text).toBe(readFileSync(file, 'utf8'));
}

const docker = fakeProvider({ 14: 'docker', 16: 'docker', 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });

describe('golden sessions (07-mock-sessions)', () => {
  it('a: first look, a dry run of a Node 18 service (nothing is written)', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, from: 18 }, { prompt: fakePrompt('tty-none') });
    check('upgrade-session-a.txt', normalise(r.text, { project: dir, evidence: out }));
    expect(r.exit).toBe(0);
  });

  it('b: the happy path, a Node 22 service goes to 24 and is GREEN', async () => {
    const dir = cleanRepo(22);
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, apply: true, execute: true, commit: true, yes: true, bumpRuntime: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    check('upgrade-session-b.txt', normalise(r.text, { project: dir, evidence: out }));
    expect(r.exit).toBe(0);
    expect(r.text).toContain('GREEN');
  });

  it('d: a red gate, the tests fail on Node 22 at hop 2 and the run is BLOCKED with progress saved', async () => {
    const dir = fixtureRepo('service-node18');
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, from: 18, apply: true, execute: true, commit: true, yes: true, hops: 'all' },
      { provider: docker, validate: fakeValidate((n) => (n === 22 ? { test: 'failed' } : {})) });
    check('upgrade-session-d.txt', normalise(r.text, { project: dir, evidence: out }));
    expect(r.exit).toBe(1);
    expect(r.text).toContain('BLOCKED');
  });

  it('e: a refusal, uncommitted changes with --apply', async () => {
    const dir = cleanRepo(22);
    write(dir, 'notes.txt', 'draft');
    const r = await upgrade({ project: dir, out: tmp('nxu-ev-'), apply: true });
    check('upgrade-session-e.txt', normalise(r.text, { project: dir }));
    expect(r.exit).toBe(2);
    expect(git(dir, 'status', '--short')).toContain('notes.txt');
  });

  it('c: amber, nothing could be tested because no runtime exists for the target', async () => {
    const dir = cleanRepo(22);
    const out = tmp('nxu-ev-');
    const r = await upgrade({ project: dir, out, apply: true, execute: true, commit: true, yes: true }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) });
    check('upgrade-session-c.txt', normalise(r.text, { project: dir, evidence: out }));
    expect(r.text).toContain('AMBER');
    expect(r.exit).toBe(0);
  });
});
