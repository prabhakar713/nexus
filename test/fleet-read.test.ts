import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import { verifyChain } from '../src/core/hashchain.js';
import { replay } from '../src/fleet/replay.js';
import { parseFleetJson } from '../src/fleet/registry.js';
import { fixturePath, FLEET_JSON_SHA256, ledgerPrefix, LEDGER_HEADS, readFixture, toCrlf, withBom } from './phase3-helpers.js';
import { fleet, ledgerLines, ledgerText, makeFleet } from './fleet-helpers.js';

describe('F4-A01..A03 the sample chain', () => {
  it('F4-A01 verifyChain on the 19-line sample and its prefixes', () => {
    const full = verifyChain(ledgerPrefix(19));
    expect(full.ok).toBe(true);
    expect(full.entries).toBe(19);
    expect(full.head).toBe(LEDGER_HEADS[19]);
    expect(verifyChain(ledgerPrefix(16)).head).toBe(LEDGER_HEADS[16]);
    expect(verifyChain(ledgerPrefix(1)).head).toBe(LEDGER_HEADS[1]);
  });

  it('F4-A02 canonical JSON: key order, unicode, nested arrays, undefined and NaN rejected', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 1 }] })).toBe('{"a":[{"c":1,"d":2}],"b":1}');
    expect(canonicalJson({ s: 'é\u2028' })).toBe('{"s":"é\u2028"}');
    expect(() => canonicalJson({ a: undefined })).toThrow();
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('F4-A03 every one of the 19 hashes equals ledger.sample.hashes.txt', () => {
    const ref = readFixture('fleet', 'ledger.sample.hashes.txt').split('\n').filter((l) => /^\s*\d+/.test(l));
    const parsed = verifyChain(ledgerPrefix(19)).parsed;
    expect(ref.length).toBe(19);
    for (const e of parsed) expect(ref.find((l) => l.includes(e.hash))).toBeDefined();
  });

  it('the sample replays: shared-lib-core certified, cards-api baseline-ready', () => {
    const r = replay(verifyChain(ledgerPrefix(19)).parsed, {});
    expect(r.states['shared-lib-core']).toBe('certified');
    expect(r.states['cards-api']).toBe('baseline-ready');
    expect(r.inProgress).toEqual(['cards-api']);
    expect(r.approvals.every((a) => a.identityVerified === false)).toBe(true);
  });
});

describe('F4-A04..A13 verify and tampering', () => {
  const verify = (dir: string, extra: string[] = []) => fleet(['verify', '--fleet', dir, ...extra]);
  const lines = (): string[] => ledgerPrefix(19).split('\n').filter((l) => l !== '');
  const withLines = (ls: string[], eol = '\n'): string => {
    const dir = makeFleet(0);
    writeFileSync(path.join(dir, 'ledger.jsonl'), ls.join(eol) + eol);
    return dir;
  };

  it('verify on the intact sample: exit 0 when the known head is supplied as the anchor', async () => {
    const r = await verify(makeFleet(19), ['--anchor', LEDGER_HEADS[19]]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ kind: 'nexus-fleet-verify', ok: true, entries: 19, head: LEDGER_HEADS[19], problems: [] });
  });

  it('F4-A04 one byte changed in line 5: verify exit 1 CHAIN_BROKEN seq 5; status exit 2', async () => {
    const ls = lines();
    ls[4] = ls[4]!.replace('"approver":"synthetic.serviceowner"', '"approver":"synthetic.serviceownex"');
    expect(ls[4]).not.toBe(lines()[4]);
    const dir = withLines(ls);
    const v = await verify(dir);
    expect(v.code).toBe(1);
    expect(v.json.problems[0]).toMatchObject({ code: 'CHAIN_BROKEN', seq: 5 });
    const s = await fleet(['status', '--fleet', dir]);
    expect(s.code).toBe(2);
    expect(s.json.refused).toBe(true);
    expect(s.json.code).toBe('CHAIN_BROKEN');
  });

  it('F4-A05 line 7 deleted: SEQ_GAP at 8', async () => {
    const ls = lines(); ls.splice(6, 1);
    const v = await verify(withLines(ls));
    expect(v.code).toBe(1);
    expect(v.json.problems[0]).toMatchObject({ code: 'SEQ_GAP', seq: 8 });
  });

  it('F4-A06 lines 8 and 9 swapped: SEQ_GAP or PREV_MISMATCH at the first swapped line', async () => {
    const ls = lines(); [ls[7], ls[8]] = [ls[8]!, ls[7]!];
    const v = await verify(withLines(ls));
    expect(v.code).toBe(1);
    expect(['SEQ_GAP', 'PREV_MISMATCH']).toContain(v.json.problems[0].code);
  });

  it('F4-A07 an appended line with a wrong prev: PREV_MISMATCH', async () => {
    const ls = lines();
    const bogus: Record<string, unknown> = { v: 1, seq: 20, ts: '2026-11-29T00:00:00.000Z', actor: 'synthetic.engineer1', event: 'service.block', service: 'cards-api', data: { fromState: 'baseline-ready', toState: 'blocked', reasonCode: 'SYN_X' }, prev: '1'.repeat(64) };
    bogus.hash = sha256Hex(canonicalJson(bogus));
    ls.push(canonicalJson(bogus));
    const v = await verify(withLines(ls));
    expect(v.code).toBe(1);
    expect(v.json.problems[0]).toMatchObject({ code: 'PREV_MISMATCH', seq: 20 });
  });

  it('an appended line whose hash does not match its content: CHAIN_BROKEN', async () => {
    const ls = lines();
    const last = JSON.parse(ls[18]!) as Record<string, unknown>;
    const bogus: Record<string, unknown> = { v: 1, seq: 20, ts: '2026-11-29T00:00:00.000Z', actor: 'synthetic.engineer1', event: 'service.block', service: 'cards-api', data: { fromState: 'baseline-ready', toState: 'blocked', reasonCode: 'SYN_X' }, prev: last.hash, hash: '2'.repeat(64) };
    ls.push(canonicalJson(bogus));
    const v = await verify(withLines(ls));
    expect(v.code).toBe(1);
    expect(v.json.problems[0]).toMatchObject({ code: 'CHAIN_BROKEN', seq: 20 });
  });

  it('F4-A08 a prefix is not approved without an anchor; the old full head mismatches; an in-chain anchor is fine', async () => {
    const dir = makeFleet(17);
    const bare = await verify(dir);
    expect(bare.code).toBe(1);
    expect(bare.json.problems.map((p: { code: string }) => p.code)).toContain('ANCHOR_REQUIRED');
    const bad = await verify(dir, ['--anchor', LEDGER_HEADS[19]]);
    expect(bad.code).toBe(1);
    expect(bad.json.problems.map((p: { code: string }) => p.code)).toContain('ANCHOR_MISMATCH');
    const ok = await verify(makeFleet(16), ['--anchor', LEDGER_HEADS[16]]);
    expect(ok.code).toBe(0);
  });

  it('F4-A09 a CRLF copy of the ledger verifies', async () => {
    const dir = makeFleet(0);
    writeFileSync(path.join(dir, 'ledger.jsonl'), toCrlf(ledgerPrefix(19)));
    const r = await verify(dir, ['--anchor', LEDGER_HEADS[19]]);
    expect(r.code).toBe(0);
    expect(r.json.head).toBe(LEDGER_HEADS[19]);
  });

  it('F4-A10 a BOM at the start: exit 2 LEDGER_FORMAT', async () => {
    const dir = makeFleet(0);
    writeFileSync(path.join(dir, 'ledger.jsonl'), withBom(ledgerPrefix(19)));
    const r = await verify(dir);
    expect(r.code).toBe(2);
    expect(JSON.stringify(r.json)).toContain('LEDGER_FORMAT');
  });

  it('F4-A11 an empty ledger file and a missing ledger: exit 2 LEDGER_EMPTY', async () => {
    const dir = makeFleet(0);
    writeFileSync(path.join(dir, 'ledger.jsonl'), '');
    const r = await verify(dir);
    expect(r.code).toBe(2);
    expect(JSON.stringify(r.json)).toContain('LEDGER_EMPTY');
    const s = await fleet(['status', '--fleet', makeFleet(0)]);
    expect(s.code).toBe(2);
    expect(s.json.code).toBe('LEDGER_EMPTY');
  });

  it('F4-A13 editing fleet.json: verify ok with the warning FLEET_JSON_CHANGED', async () => {
    const dir = makeFleet(19);
    const j = JSON.parse(readFileSync(path.join(dir, 'fleet.json'), 'utf8'));
    j.services.push({ name: 'extra-svc', path: '../projects/extra-svc', dependsOn: [], from: 18, risk: 1, frameworks: [], packageManager: 'npm', tags: [], keyDeps: [] });
    writeFileSync(path.join(dir, 'fleet.json'), JSON.stringify(j));
    const r = await verify(dir, ['--anchor', LEDGER_HEADS[19]]);
    expect(r.code).toBe(0);
    expect(r.json.warnings.map((w: { code: string }) => w.code)).toContain('FLEET_JSON_CHANGED');
  });

  it('the unchanged sample fleet.json has the documented hash and no warning', async () => {
    const dir = makeFleet(19);
    expect(sha256Hex(readFileSync(path.join(dir, 'fleet.json')))).toBe(FLEET_JSON_SHA256);
    expect((await verify(dir, ['--anchor', LEDGER_HEADS[19]])).json.warnings).toEqual([]);
  });

  it('a service removed from fleet.json while the ledger knows it: SERVICE_REMOVED (exit 1)', async () => {
    const dir = makeFleet(19, { edit: (j) => { j.services = j.services.filter((s: { name: string }) => s.name !== 'accounts-api'); } });
    // fleet.json hash differs from the genesis: a warning; the ledger names no accounts-api, so use cards-api instead
    const dir2 = makeFleet(19, { edit: (j) => { j.services = j.services.filter((s: { name: string }) => s.name !== 'cards-api'); } });
    expect((await verify(dir, ['--anchor', LEDGER_HEADS[19]])).code).toBe(0);
    const r = await verify(dir2);
    expect(r.code).toBe(1);
    expect(r.json.warnings.map((w: { code: string }) => w.code)).toContain('FLEET_JSON_CHANGED');
    expect(r.json.problems.map((w: { code: string }) => w.code)).toContain('SERVICE_REMOVED');
  });

  it('an impossible history: verify exit 1 and status exit 2 STATE_REPLAY_FAILED (a validly chained but illegal ledger)', async () => {
    const dir = makeFleet(0);
    const ls = ledgerPrefix(19).split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, any>);
    // re-chain without line 3's service.start predecessor: drop entry 2 (the start) and rebuild the chain
    const kept = ls.filter((e) => e.seq !== 2);
    let prev = '0'.repeat(64);
    const out: string[] = [];
    kept.forEach((e, i) => { const x: Record<string, any> = { ...e, seq: i + 1, prev }; delete x.hash; x.hash = sha256Hex(canonicalJson(x)); prev = x.hash; out.push(canonicalJson(x)); });
    writeFileSync(path.join(dir, 'ledger.jsonl'), out.join('\n') + '\n');
    const r = await verify(dir);
    expect(r.code).toBe(1);
    expect(r.json.problems.map((p: { code: string }) => p.code)).toContain('STATE_REPLAY_FAILED');
    const s = await fleet(['status', '--fleet', dir]);
    expect(s.code).toBe(2);
    expect(s.json.code).toBe('STATE_REPLAY_FAILED');
    expect(s.run.stdout).not.toContain('"services"');
  });
});

describe('F4-A16 fleet.json validation', () => {
  const problems = (mut: (j: Record<string, any>) => void) => {
    const j = JSON.parse(readFixture('fleet', 'fleet.json')) as Record<string, any>;
    mut(j);
    const r = parseFleetJson(JSON.stringify(j));
    return r.ok ? [] : r.problems;
  };

  it('accepts the sample', () => {
    expect(parseFleetJson(readFixture('fleet', 'fleet.json')).ok).toBe(true);
  });

  it('a dependency cycle', () => {
    const p = problems((j) => { j.services[4].dependsOn = ['accounts-api']; });
    expect(p.length).toBeGreaterThan(0);
    expect(p.some((x) => /cycle/i.test(x.message))).toBe(true);
  });
  it('an unknown dependency, a duplicate name, risk 9 and an unknown key each give a {path,message}', () => {
    const unknown = problems((j) => { j.services[0].dependsOn = ['nope-svc']; });
    expect(unknown.some((x) => /nope-svc|unknown/i.test(x.message))).toBe(true);
    const dup = problems((j) => { j.services[1].name = 'accounts-api'; });
    expect(dup.some((x) => /duplicate/i.test(x.message))).toBe(true);
    const risk = problems((j) => { j.services[1].risk = 9; });
    expect(risk.some((x) => x.path.includes('risk'))).toBe(true);
    const key = problems((j) => { j.services[1].bogus = 1; });
    expect(key.length).toBeGreaterThan(0);
    for (const x of [...unknown, ...dup, ...risk, ...key]) expect(typeof x.path).toBe('string');
  });

  it('through the CLI: exit 2 FLEET_INVALID with problems', async () => {
    const dir = makeFleet(19, { edit: (j) => { j.services[1].risk = 9; j.services[0].dependsOn = ['nope-svc']; } });
    const r = await fleet(['status', '--fleet', dir]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('FLEET_INVALID');
    expect(r.json.problems.length).toBeGreaterThanOrEqual(1);
  });
});

describe('F4-A17..A20 status and next on the sample', () => {
  it('F4-A17 status at L19 (JSON)', async () => {
    const r = await fleet(['status', '--fleet', makeFleet(19)]);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ schema: 1, kind: 'nexus-fleet-status', chain: { ok: true, entries: 19, head: LEDGER_HEADS[19] }, inProgress: ['cards-api'] });
    expect(r.json.counts).toEqual({ 'not-started': 4, discovery: 0, 'baseline-ready': 1, changes: 0, validating: 0, approved: 0, 'rolled-out': 0, certified: 1, blocked: 0 });
    const names = r.json.services.map((s: { name: string }) => s.name);
    expect(names).toEqual([...names].sort());
    const byName = Object.fromEntries(r.json.services.map((s: any) => [s.name, s]));
    expect(byName['accounts-api'].dependenciesCertified).toBe(true);
    expect(byName['payments-api'].dependenciesCertified).toBe(true);
    expect(byName['cards-api'].ticket).toBe('CHG-SYN-0002');
    expect(byName['shared-lib-core'].state).toBe('certified');
  });

  it('status at L1: dependenciesCertified is false for accounts-api and payments-api only', async () => {
    const r = await fleet(['status', '--fleet', makeFleet(1)]);
    const f = r.json.services.filter((s: any) => s.dependenciesCertified === false).map((s: any) => s.name);
    expect(f).toEqual(['accounts-api', 'payments-api']);
  });

  it('status text format equals EXPECTED.md', async () => {
    const r = await fleet(['status', '--fleet', makeFleet(19), '--format', 'text']);
    expect(r.code).toBe(0);
    expect(r.run.stdout).toBe([
      'services: 6',
      'certified: shared-lib-core',
      'in progress: cards-api (baseline-ready)',
      'not-started: accounts-api, notifications-worker, payments-api, statements-batch',
      'blocked: none',
      'chain: ok, 19 entries, head 15000f1e...e0806',
      '',
    ].join('\n'));
  });

  it('status <service> includes nextGate; unknown service is UNKNOWN_SERVICE', async () => {
    const r = await fleet(['status', 'cards-api', '--fleet', makeFleet(19)]);
    expect(r.code).toBe(0);
    expect(r.json.service.name).toBe('cards-api');
    expect(r.json.service.nextGate).toMatchObject({ to: 'changes', gate: 'G2' });
    expect(r.json.service.nextGate.missing.map((m: any) => m.detail).join(' ')).toContain('service-owner/plan');
    const u = await fleet(['status', 'nope-svc', '--fleet', makeFleet(19)]);
    expect(u.code).toBe(2);
    expect(u.json.code).toBe('UNKNOWN_SERVICE');
  });

  it('F4-A18 next at L1: shared-lib-core, ranking and ineligible', async () => {
    const r = await fleet(['next', '--fleet', makeFleet(1)]);
    expect(r.code).toBe(0);
    expect(r.json.proposal).toBe('shared-lib-core');
    expect(r.json.ranking.map((x: any) => x.service)).toEqual(['shared-lib-core', 'notifications-worker', 'statements-batch', 'cards-api']);
    expect(r.json.ranking[0].dependents).toBe(2);
    expect(r.json.ranking.slice(1).every((x: any) => x.similarity === 0)).toBe(true);
    expect(r.json.ineligible.map((x: any) => x.service)).toEqual(['accounts-api', 'payments-api']);
    expect(r.json.ineligible.every((x: any) => x.code === 'DEPENDENCY_NOT_CERTIFIED' && x.detail.includes('shared-lib-core'))).toBe(true);
    expect(r.json.explanation.join('\n')).toMatch(/RULE_1/);
  });

  it('F4-A19 next at L16: cards-api with the worked similarities', async () => {
    const r = await fleet(['next', '--fleet', makeFleet(16)]);
    expect(r.code).toBe(0);
    expect(r.json.proposal).toBe('cards-api');
    expect(r.json.ranking.map((x: any) => [x.service, x.similarity])).toEqual([
      ['cards-api', 0.4444], ['accounts-api', 0.1667], ['statements-batch', 0.0909], ['notifications-worker', 0.0833], ['payments-api', 0.0833],
    ]);
    expect(r.json.ranking[3].risk).toBe(1);
    expect(r.json.ranking[4].risk).toBe(5);
    expect(r.json.explanation.join('\n')).toMatch(/RULE_2/);
  });

  it('F4-A20 next at L19: no proposal, blockedBy cards-api, informational ranking', async () => {
    const r = await fleet(['next', '--fleet', makeFleet(19)]);
    expect(r.code).toBe(0);
    expect(r.json.proposal).toBeNull();
    expect(r.json.blockedBy).toEqual({ service: 'cards-api', state: 'baseline-ready' });
    expect(r.json.ranking.map((x: any) => x.service)).toEqual(['accounts-api', 'statements-batch', 'notifications-worker', 'payments-api']);
    expect(r.json.explanation.join('\n')).toMatch(/IN_PROGRESS/);
  });

  it('next text format prints the proposal and the explanation', async () => {
    const r = await fleet(['next', '--fleet', makeFleet(16), '--format', 'text']);
    expect(r.code).toBe(0);
    expect(r.run.stdout).toMatch(/^proposal: cards-api/);
    expect(r.run.stdout).toContain('0.4444');
  });

  it('F4-A50 history prints seq, ts, event, state and only codes and ids', async () => {
    const r = await fleet(['history', 'cards-api', '--fleet', makeFleet(19)]);
    expect(r.code).toBe(0);
    expect(r.json.entries.map((e: any) => e.seq)).toEqual([17, 18, 19]);
    expect(r.json.entries[0]).toMatchObject({ seq: 17, event: 'service.start', state: 'discovery' });
    expect(Object.keys(r.json.entries[0]).sort()).toEqual(expect.arrayContaining(['event', 'seq', 'state', 'ts']));
    const text = JSON.stringify(r.json);
    expect(text).not.toMatch(/"data"/);
    const u = await fleet(['history', 'nope-svc', '--fleet', makeFleet(19)]);
    expect(u.json.code).toBe('UNKNOWN_SERVICE');
  });

  it('F4-A52 status and next on a broken chain never print a services array', async () => {
    const dir = makeFleet(19);
    const text = ledgerText(dir).replace('CHG-SYN-0001', 'CHG-SYN-0009');
    writeFileSync(path.join(dir, 'ledger.jsonl'), text);
    for (const cmd of ['status', 'next', 'history']) {
      const r = await fleet(cmd === 'history' ? [cmd, 'cards-api', '--fleet', dir] : [cmd, '--fleet', dir]);
      expect(r.code, cmd).toBe(2);
      expect(r.run.stdout).not.toContain('"services"');
      expect(r.run.stdout).not.toContain('"ranking"');
      expect(r.json.code).toBe('CHAIN_BROKEN');
    }
    expect(ledgerLines(dir).length).toBe(19);
  });

  it('the fleet folder falls back to NEXUS_FLEET and is required otherwise', async () => {
    const dir = makeFleet(19);
    const none = await fleet(['status']);
    expect(none.code).toBe(2);
    expect(none.run.stderr).toMatch(/--fleet/);
    const saved = process.env.NEXUS_FLEET;
    process.env.NEXUS_FLEET = dir;
    try { expect((await fleet(['status'])).code).toBe(0); } finally { if (saved === undefined) delete process.env.NEXUS_FLEET; else process.env.NEXUS_FLEET = saved; }
  });

  it('read-only commands never write anything', async () => {
    const dir = makeFleet(19);
    const before = ledgerText(dir);
    for (const args of [['status'], ['next'], ['verify'], ['history', 'cards-api'], ['gate', 'cards-api', '--to', 'changes']]) await fleet([...args, '--fleet', dir]);
    expect(ledgerText(dir)).toBe(before);
    expect(fixturePath('fleet', 'ledger.sample.jsonl')).toBeTruthy();
  });
});
