import { describe, it, expect } from 'vitest';
import { planProject, PLAN_EXIT_CODES } from '../src/commands/project-plan.js';
import { resolveDeclared } from '../src/core/node-version.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const eng = (node: string) => makeDir({ 'package.json': JSON.stringify({ name: 's', engines: { node } }) });

describe('resolveDeclared (T17)', () => {
  it.each([
    ['18', 'plain-major', 18], ['v18.19.0', 'plain-major', 18], ['18-alpine', 'plain-major', 18], ['20.11-slim-bookworm', 'plain-major', 20],
    ['>=16', 'range', 16], ['^18 || ^20', 'range', 18], ['18.x', 'range', 18], ['~16.14', 'range', 16], ['>=14.17 <19', 'range', 14], ['>10', 'range', 11],
  ])('%s is %s with major %s', (raw, cls, major) => {
    expect(resolveDeclared(raw)).toEqual({ class: cls, major });
  });
  it.each(['lts/*', 'latest', 'node', 'current', '*', 'x', '', '${NODE_VERSION}', '<20', 'NodeJS18', 'lts/iron'])('%j is unusual (never guessed)', (raw) => {
    const r = resolveDeclared(raw);
    expect(r.class).toBe('unusual');
    expect(r.major).toBeNull();
    expect(r.reason).toBeTruthy();
  });
});

describe('planProject (T17)', () => {
  it.each([14, 16, 18, 20, 22])('from %i: status ok, one rung per major up to 24, nothing skipped', async (n) => {
    const p = await planProject(eng(`${n}`));
    expect(p.status).toBe('ok');
    expect(p.current).toBe(n);
    expect(p.rungs.map((r) => r.major)).toEqual(Array.from({ length: 24 - n }, (_, i) => n + 1 + i));
    expect(p.sources).toEqual([expect.objectContaining({ kind: 'engines', class: 'plain-major', major: n })]);
    const fromRungs = p.rungs.flatMap((r) => r.kbEntries).sort();
    expect(fromRungs).toEqual(p.kbEntries.map((e) => e.id).sort());
    expect(PLAN_EXIT_CODES[p.status]).toBe(0);
  });
  it('a range uses its lowest allowed major: >=16 is 16', async () => {
    const p = await planProject(eng('>=16'));
    expect(p.status).toBe('ok');
    expect(p.current).toBe(16);
    expect(p.sources[0]).toMatchObject({ class: 'range', major: 16 });
    expect(p.kbEntries.some((e) => e.id === 'KB-024')).toBe(true); // OpenSSL 3.0 is on the path from 16
  });
  it('^18 || ^20 plans from 18, which also covers 20', async () => {
    const p = await planProject(eng('^18 || ^20'));
    expect(p.status).toBe('ok');
    expect(p.current).toBe(18);
    expect(p.rungs[0]!.major).toBe(19);
  });
  it('lts/* is ambiguous: fail closed, no rungs, exit 2', async () => {
    const p = await planProject(makeDir({ 'package.json': '{}', '.nvmrc': 'lts/*\n' }));
    expect(p.status).toBe('ambiguous');
    expect(p.current).toBeNull();
    expect(p.rungs).toEqual([]);
    expect(p.kbEntries).toEqual([]);
    expect(PLAN_EXIT_CODES.ambiguous).toBe(2);
  });
  it('one ambiguous source makes the whole plan ambiguous even when another source is clear', async () => {
    const p = await planProject(makeDir({ 'package.json': JSON.stringify({ engines: { node: '18' } }), Dockerfile: 'FROM node:${NODE_VERSION}\n' }));
    expect(p.status).toBe('ambiguous');
    expect(p.reason).toContain('Dockerfile');
  });
  it('no declared version is unknown (never guessed)', async () => {
    const p = await planProject(makeDir({ 'package.json': '{}' }));
    expect(p.status).toBe('unknown');
    expect(p.rungs).toEqual([]);
    expect(PLAN_EXIT_CODES.unknown).toBe(2);
  });
  it('below 14 and above 24 are unsupported; 24 is already-target', async () => {
    expect((await planProject(eng('12'))).status).toBe('unsupported');
    expect((await planProject(eng('>10'))).status).toBe('unsupported');
    expect((await planProject(eng('25'))).status).toBe('unsupported');
    const t = await planProject(eng('24'));
    expect(t.status).toBe('already-target');
    expect(t.rungs).toEqual([]);
    expect(PLAN_EXIT_CODES['already-target']).toBe(0);
    expect(PLAN_EXIT_CODES.unsupported).toBe(2);
  });
  it('reads .nvmrc, Dockerfile, .tool-versions, compose and CI; disagreeing sources use the lowest and warn', async () => {
    const d = makeDir({
      'package.json': JSON.stringify({ engines: { node: '>=20' } }),
      '.nvmrc': 'v20.1.0\n',
      Dockerfile: 'FROM node:18-alpine AS build\n',
      '.tool-versions': 'nodejs 22.1.0 # comment\n',
      'docker-compose.yml': 'services:\n  web:\n    image: node:20-slim\n',
      '.github/workflows/ci.yml': 'jobs:\n  t:\n    strategy:\n      matrix:\n        node: [20, 22]\n',
    });
    const p = await planProject(d);
    expect(p.status).toBe('ok');
    expect(p.current).toBe(18);
    expect(new Set(p.sources.map((s) => s.kind))).toEqual(new Set(['engines', 'nvmrc', 'dockerfile', 'tool-versions', 'compose', 'ci']));
    expect(p.warnings.join(' ')).toMatch(/different majors/);
  });
  it('lists detect rules whose sinceMajor is on the path, and those already active separately', async () => {
    const p = await planProject(eng('18'));
    expect(p.detectRules.every((r) => r.sinceMajor > 18 && r.sinceMajor <= 24)).toBe(true);
    expect(p.detectRulesAlreadyActive.every((r) => r.sinceMajor <= 18)).toBe(true);
    expect(p.detectRules.length + p.detectRulesAlreadyActive.length).toBeGreaterThan(5);
    const rungRules = p.rungs.flatMap((r) => r.detectRules).sort();
    expect(rungRules).toEqual(p.detectRules.map((r) => r.id).sort());
  });
});

describe('CLI nexus plan (T17)', () => {
  it('--project prints the plan; ok exits 0; ambiguous, unknown and unsupported exit 2 but still print the JSON', async () => {
    const ok = await capture(() => main(['node', 'nexus', 'plan', '--project', eng('20')]));
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.out).status).toBe('ok');
    for (const [d, status] of [[makeDir({ 'package.json': '{}', '.nvmrc': 'latest' }), 'ambiguous'], [makeDir({ 'package.json': '{}' }), 'unknown'], [eng('12'), 'unsupported']] as const) {
      const r = await capture(() => main(['node', 'nexus', 'plan', '--project', d]));
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out).status).toBe(status);
    }
    const t = await capture(() => main(['node', 'nexus', 'plan', '--project', eng('24')]));
    expect(t.code).toBe(0);
    expect(JSON.parse(t.out).status).toBe('already-target');
  });
  it('--from and --to still work as before', async () => {
    const r = await capture(() => main(['node', 'nexus', 'plan', '--from', '18', '--to', '24']));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).majorsEvaluated).toEqual([19, 20, 21, 22, 23, 24]);
  });
  it('needs --project or both --from and --to; they cannot be mixed', async () => {
    const none = await capture(() => main(['node', 'nexus', 'plan']));
    expect(none.code).toBe(2);
    expect(none.err).toMatch(/--project|--from/);
    const half = await capture(() => main(['node', 'nexus', 'plan', '--from', '18']));
    expect(half.code).toBe(2);
    const both = await capture(() => main(['node', 'nexus', 'plan', '--project', eng('18'), '--from', '16', '--to', '24']));
    expect(both.code).toBe(2);
  });
});
