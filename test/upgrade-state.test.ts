import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { realFs } from '../src/upgrade/default-ports.js';
import { UpgradeRefusal } from '../src/upgrade/messages.js';
import { UpgradeStateSchema, type UpgradeState } from '../src/upgrade/tmp-schemas.js';
import { acquireLock, checkResumable, emptyCarry, loadCarry, loadState, LOCK_STALE_MS, lockFile, moveAside, releaseLock, saveCarry, saveState, STATE_SCHEMA, stateFile } from '../src/upgrade/state.js';
import { cleanup, fakeClock, tmp } from './upgrade-fakes.js';
import type { GitPort } from '../src/upgrade/ports.js';

afterEach(cleanup);

const state = (): UpgradeState => ({
  schema: STATE_SCHEMA, runId: '20261128T100000Z-a1b2', nexusVersion: '1.2.3', startedAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z', startedBy: 'omitted',
  service: { name: 'svc', dir: '/w/svc' }, ticket: null, git: { startHead: 'a'.repeat(40), lastHead: 'a'.repeat(40), branch: 'main' },
  from: 18, fromSource: 'declared', to: 24, pathMode: 'stepwise',
  hops: [{ index: 1, from: 18, to: 20, recipes: [], status: 'pending', stage: null, planFile: null, planDigest: null, commit: null, files: [] }],
  current: { hop: 1, stage: 'understand' }, acceptances: [], history: [], artifacts: [],
});
const root = (): string => { const r = tmp('nxu-st-'); mkdirSync(path.join(r, 'upgrade'), { recursive: true }); return r; };
const code = (fn: () => unknown): string => { try { fn(); } catch (e) { if (e instanceof UpgradeRefusal) return e.code; throw e; } return 'none'; };
const gitWith = (ancestor: boolean): GitPort => ({ isAncestor: () => ancestor } as unknown as GitPort);

describe('state file nexus.upgrade-state/1', () => {
  it('round-trips and matches the schema', () => {
    const r = root();
    saveState(realFs, r, state(), fakeClock());
    expect(UpgradeStateSchema.safeParse(JSON.parse(readFileSync(stateFile(r), 'utf8'))).success).toBe(true);
    expect(loadState(realFs, r)?.runId).toBe('20261128T100000Z-a1b2');
  });
  it('is written with LF line ends, no BOM, and updatedAt moves', () => {
    const r = root();
    saveState(realFs, r, state(), fakeClock('2026-12-01T00:00:00.000Z'));
    const text = readFileSync(stateFile(r), 'utf8');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text).not.toContain('\r');
    expect(loadState(realFs, r)?.updatedAt.startsWith('2026-12-01')).toBe(true);
  });
  it('loads a file that starts with a byte order mark (a Windows editor added it)', () => {
    const r = root();
    saveState(realFs, r, state(), fakeClock());
    writeFileSync(stateFile(r), '\ufeff' + readFileSync(stateFile(r), 'utf8'));
    expect(loadState(realFs, r)?.from).toBe(18);
  });
  it('returns null when there is no file', () => expect(loadState(realFs, root())).toBeNull());
  it('a damaged or foreign file is refused (NX-E802), never guessed at', () => {
    const r = root();
    writeFileSync(stateFile(r), '{"schema": "other/1"}');
    expect(code(() => loadState(realFs, r))).toBe('NX-E802');
    writeFileSync(stateFile(r), 'not json');
    expect(code(() => loadState(realFs, r))).toBe('NX-E802');
  });
  it('refuses to save a state that does not match the schema', () => {
    const bad = { ...state(), from: 'x' } as unknown as UpgradeState;
    expect(() => saveState(realFs, root(), bad, fakeClock())).toThrow();
  });
  it('--restart moves the file aside instead of deleting it', () => {
    const r = root();
    saveState(realFs, r, state(), fakeClock());
    moveAside(realFs, r, fakeClock());
    expect(existsSync(stateFile(r))).toBe(false);
    const names = readdirSync(path.join(r, 'upgrade'));
    expect(names.some((n) => n.startsWith('state.') && n !== 'state.json')).toBe(true);
  });
  it('carry file round-trips', () => {
    const r = root();
    const c = emptyCarry();
    c.baseline = { outcome: 'passed', tests: { node: 18, provider: 'docker', stages: [{ stage: 'test', status: 'passed' }] } };
    saveCarry(realFs, r, c);
    expect(loadCarry(realFs, r).baseline?.outcome).toBe('passed');
    expect(loadCarry(realFs, root()).hops).toEqual([]);
  });
});

describe('resume checks (NX-E801)', () => {
  const facts = { serviceDir: '/w/svc', nexusVersion: '1.2.3', pathMode: 'stepwise' as const, projectDir: '/w/svc' };
  const head = 'a'.repeat(40);
  it('accepts the same HEAD and a descendant', () => {
    expect(code(() => checkResumable(state(), facts, head, gitWith(false)))).toBe('none');
    expect(code(() => checkResumable(state(), facts, 'b'.repeat(40), gitWith(true)))).toBe('none');
  });
  it('refuses a HEAD that is not a descendant (reset, other branch)', () => {
    expect(code(() => checkResumable(state(), facts, 'b'.repeat(40), gitWith(false)))).toBe('NX-E801');
  });
  it('refuses another folder, another NEXUS version and another path mode', () => {
    expect(code(() => checkResumable(state(), { ...facts, serviceDir: '/w/other' }, head, gitWith(true)))).toBe('NX-E801');
    expect(code(() => checkResumable(state(), { ...facts, nexusVersion: '9.9.9' }, head, gitWith(true)))).toBe('NX-E801');
    expect(code(() => checkResumable(state(), { ...facts, pathMode: 'jump' }, head, gitWith(true)))).toBe('NX-E801');
  });
});

describe('run lock (NX-E803, 6 hours)', () => {
  it('a second run is refused while the first holds the lock', () => {
    const r = root();
    acquireLock(realFs, r, fakeClock(), 111);
    expect(code(() => acquireLock(realFs, r, fakeClock(), 222))).toBe('NX-E803');
    expect(readFileSync(lockFile(r), 'utf8')).toContain('pid=111');
  });
  it('release lets the next run in', () => {
    const r = root();
    acquireLock(realFs, r, fakeClock(), 1);
    releaseLock(realFs, r);
    expect(code(() => acquireLock(realFs, r, fakeClock(), 2))).toBe('none');
  });
  it('a lock older than 6 hours is stale and is taken over; one just under 6 hours is not', () => {
    const r = root();
    const clock = fakeClock();
    acquireLock(realFs, r, clock, 1);
    clock.advance(LOCK_STALE_MS - 60_000);
    expect(code(() => acquireLock(realFs, r, clock, 2))).toBe('NX-E803');
    clock.advance(120_000);
    expect(code(() => acquireLock(realFs, r, clock, 3))).toBe('none');
    expect(readFileSync(lockFile(r), 'utf8')).toContain('pid=3');
  });
  it('a lock file that cannot be read for its time is never taken over', () => {
    const r = root();
    writeFileSync(lockFile(r), 'garbage');
    expect(code(() => acquireLock(realFs, r, fakeClock(), 2))).toBe('NX-E803');
    utimesSync(lockFile(r), new Date(0), new Date(0));
    expect(code(() => acquireLock(realFs, r, fakeClock(), 2))).toBe('NX-E803');
  });
});
