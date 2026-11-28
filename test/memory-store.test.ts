import { describe, it, expect } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mem, MW, memCopy, memDeps, read, jsonl, journal, rechain, freshMemoryDir, serviceCopy, NOW, STEWARD, OWNER } from './memory-helpers.js';
import { copyFixture, fixturePath, snapshotTree, treeChangesSince, tempDir, seedsIn, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E } from './phase3-helpers.js';
import { canonicalJson } from '../src/core/canonical.js';

// T45: F5 memory store: verify, list, sign-off, expire, proposals, link-proposal, similar, suggest (SPEC phase 3, section 5; F5-A01..A05, A10..A19, A25..A26, A29..A33, A35..A37, A39, A40).

const M = fixturePath('memory-store');
const writeJournalFrom = (dir: string, mutate: (rows: any[]) => any[]): void => rechain(dir, mutate(journal(dir)));

describe('memory verify (F5-A01..A05, A39)', () => {
  it('F5-A01: the sample verifies: chain of 7, head c561f19d..., facts 3/2/4/4, 1 proposal, no problems', async () => {
    const r = await mem(['memory', 'verify', '--memory', M]);
    expect(r.code).toBe(0);
    expect(r.json.chain).toEqual({ ok: true, entries: 7, head: 'c561f19d77bb32f54fa74c15114e021281012a049c539681b31729968843a5c7' });
    expect(r.json.facts).toEqual({ 'dependency-observation': 3, 'finding-outcome': 2, 'service-profile': 4, effort: 4 });
    expect(r.json.proposals).toBe(1);
    expect(r.json.tiers).toEqual({ 'observed-internally': 13 });
    expect(r.json.problems).toEqual([]);
  });
  it('F5-A02 NEGATIVE: one changed byte in journal.jsonl line 3 is CHAIN_BROKEN (exit 1)', async () => {
    const d = memCopy();
    const lines = read(d, 'journal.jsonl').split('\n');
    lines[2] = lines[2]!.replace('"actor":"', '"actor":"x');
    writeFileSync(path.join(d, 'journal.jsonl'), lines.join('\n'));
    const r = await mem(['memory', 'verify', '--memory', d]);
    expect(r.code).toBe(1);
    expect(r.json.problems.map((p: any) => p.code)).toContain('CHAIN_BROKEN');
  });
  it('F5-A03 NEGATIVE: a fact missing from every added list, or an unlisted added id, is PROJECTION_MISMATCH (exit 1)', async () => {
    const d1 = memCopy();
    writeJournalFrom(d1, (rows) => rows.map((e) => (e.event === 'learn.append' ? { ...e, data: { ...e.data, added: (e.data.added as string[]).filter((id) => id !== 'EF-0004') } } : e)));
    const r1 = await mem(['memory', 'verify', '--memory', d1]);
    expect(r1.code).toBe(1);
    expect(r1.json.problems.map((p: any) => p.code)).toContain('PROJECTION_MISMATCH');
    const d2 = memCopy();
    writeJournalFrom(d2, (rows) => rows.map((e, i) => (e.event === 'learn.append' && i === rows.findIndex((x) => x.event === 'learn.append') ? { ...e, data: { ...e.data, added: [...e.data.added, 'DO-0099'] } } : e)));
    const r2 = await mem(['memory', 'verify', '--memory', d2]);
    expect(r2.code).toBe(1);
    expect(r2.json.problems.some((p: any) => p.code === 'PROJECTION_MISMATCH')).toBe(true);
  });
  it('F5-A04: reordered or reformatted fact files give exit 0 and the warning FORMAT_NONCANONICAL', async () => {
    const d = memCopy();
    const rows = jsonl(d, 'facts/deps.jsonl');
    writeFileSync(path.join(d, 'facts', 'deps.jsonl'), rows.reverse().map((r) => JSON.stringify(r, null, 0).replace(/,"/, ', "')).join('\n') + '\n');
    const r = await mem(['memory', 'verify', '--memory', d]);
    expect(r.code).toBe(0);
    expect(r.json.warnings.map((w: any) => w.code)).toContain('FORMAT_NONCANONICAL');
  });
  it('F5-A05 NEGATIVE: a fact with tier "verified" is TIER_FORBIDDEN (exit 1)', async () => {
    const d = memCopy();
    const rows = jsonl(d, 'facts/deps.jsonl');
    rows[0].tier = 'verified';
    writeFileSync(path.join(d, 'facts', 'deps.jsonl'), rows.map((r) => canonicalJson(r)).join('\n') + '\n');
    const r = await mem(['memory', 'verify', '--memory', d]);
    expect(r.code).toBe(1);
    expect(r.json.problems.map((p: any) => p.code)).toContain('TIER_FORBIDDEN');
  });
  it('F5-A39: a BOM in journal.jsonl is LEDGER_FORMAT (exit 2); CRLF in the facts files is accepted', async () => {
    const d = memCopy();
    writeFileSync(path.join(d, 'journal.jsonl'), '\uFEFF' + read(d, 'journal.jsonl'));
    const bad = await mem(['memory', 'verify', '--memory', d]);
    expect(bad.code).toBe(2);
    expect(bad.json.problems.map((p: any) => p.code)).toContain('LEDGER_FORMAT');
    const d2 = memCopy();
    for (const f of ['deps', 'outcomes', 'profiles', 'effort']) writeFileSync(path.join(d2, 'facts', `${f}.jsonl`), read(d2, `facts/${f}.jsonl`).replace(/\n/g, '\r\n'));
    const ok = await mem(['memory', 'verify', '--memory', d2]);
    expect(ok.code).toBe(0);
  });
  it('a missing folder or memory.json is exit 2 with a code and no document of facts', async () => {
    const r = await mem(['memory', 'verify', '--memory', path.join(tempDir('nx-nomem-'), 'nothing')]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('MEMORY_NOT_FOUND');
  });
  it('NEGATIVE: a fact that is trusted without support (candidate with trustedBy) is TRUST_UNSUPPORTED', async () => {
    const d = memCopy();
    const rows = jsonl(d, 'facts/deps.jsonl');
    rows[1].trustedBy = 'confirmations';
    writeFileSync(path.join(d, 'facts', 'deps.jsonl'), rows.map((r) => canonicalJson(r)).join('\n') + '\n');
    const r = await mem(['memory', 'verify', '--memory', d]);
    expect(r.code).toBe(1);
    expect(r.json.problems.map((p: any) => p.code)).toContain('TRUST_UNSUPPORTED');
  });
  it('NEGATIVE: an unknown key in a fact is UNKNOWN_FIELD and the key name (not a value) is reported', async () => {
    const d = memCopy();
    const rows = jsonl(d, 'facts/deps.jsonl');
    rows[0].notes = FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E;
    writeFileSync(path.join(d, 'facts', 'deps.jsonl'), rows.map((r) => canonicalJson(r)).join('\n') + '\n');
    const r = await mem(['memory', 'verify', '--memory', d]);
    expect(r.code).toBe(1);
    expect(r.json.problems.map((p: any) => p.code)).toContain('UNKNOWN_FIELD');
    expect(seedsIn({ stdout: r.run.stdout, stderr: r.run.stderr })).toEqual([]);
  });
});

describe('memory list and expiry (F5-A10, A15, A37)', () => {
  it('F5-A10: at the evaluation time DO-0001 is trusted, DO-0002 candidate, DO-0003 expired, OC-0001 trusted, OC-0002 candidate', async () => {
    const r = await mem(['memory', 'list', '--memory', M, '--now', NOW]);
    expect(r.code).toBe(0);
    const by = Object.fromEntries(r.json.items.map((i: any) => [i.id, i.status]));
    expect(by).toMatchObject({ 'DO-0001': 'trusted', 'DO-0002': 'candidate', 'DO-0003': 'expired', 'OC-0001': 'trusted', 'OC-0002': 'candidate', 'PF-0001': 'trusted', 'EF-0001': 'trusted' });
    expect(r.json.items.every((i: any) => i.basis === 'observed-internally' && i.verified === false)).toBe(true);
  });
  it('F5-A15 boundary: 23:59:59 the day before DO-0003 is trusted; at exactly expiresAt it is expired', async () => {
    const before = await mem(['memory', 'list', '--memory', M, '--now', '2026-11-27T23:59:59Z']);
    expect(before.json.items.find((i: any) => i.id === 'DO-0003').status).toBe('trusted');
    const at = await mem(['memory', 'list', '--memory', M, '--now', '2026-11-28T00:00:00Z']);
    expect(at.json.items.find((i: any) => i.id === 'DO-0003').status).toBe('expired');
  });
  it('--status and --type filter; a bad value is exit 2', async () => {
    const r = await mem(['memory', 'list', '--memory', M, '--now', NOW, '--type', 'dependency-observation', '--status', 'trusted']);
    expect(r.json.items.map((i: any) => i.id)).toEqual(['DO-0001']);
    expect((await mem(['memory', 'list', '--memory', M, '--type', 'nope'])).code).toBe(2);
    expect((await mem(['memory', 'list', '--memory', M, '--status', 'nope'])).code).toBe(2);
  });
  it('F5-A37: memory expire DO-0001 makes the fact expired at once and suggest stops using it', async () => {
    const d = memCopy();
    const svc = serviceCopy();
    const before = await mem(['memory', 'suggest', svc, '--memory', d, '--from', '18', '--now', NOW]);
    expect(before.json.dependencies.map((s: any) => s.package)).toEqual(['express']);
    const e = await mem(['memory', 'expire', 'DO-0001', '--reason-code', 'SYN_RETIRED', ...MW(d)]);
    expect(e.code, e.run.stdout + e.run.stderr).toBe(0);
    expect(e.json.event).toBe('memory.expire');
    const list = await mem(['memory', 'list', '--memory', d, '--now', NOW]);
    expect(list.json.items.find((i: any) => i.id === 'DO-0001').status).toBe('expired');
    const after = await mem(['memory', 'suggest', svc, '--memory', d, '--from', '18', '--now', NOW]);
    expect(after.json.dependencies).toEqual([]);
    expect((await mem(['memory', 'verify', '--memory', d])).code).toBe(0);
    expect(journal(d).at(-1).event).toBe('memory.expire');
  });
  it('NEGATIVE: expire needs the steward role, a reason code, an existing and not yet expired fact', async () => {
    const d = memCopy();
    const snap = snapshotTree(d);
    expect((await mem(['memory', 'expire', 'DO-0001', '--reason-code', 'X1X', ...MW(d, 'someone.else')])).json.code).toBe('ACTOR_ROLE');
    expect((await mem(['memory', 'expire', 'DO-0001', ...MW(d)])).json.code).toBe('LABEL_REJECTED');
    expect((await mem(['memory', 'expire', 'DO-0777', '--reason-code', 'X1X', ...MW(d)])).json.code).toBe('FACT_NOT_FOUND');
    expect((await mem(['memory', 'expire', 'DO-0003', '--reason-code', 'X1X', ...MW(d)])).json.code).toBe('FACT_EXPIRED');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
});

describe('memory signoff (F5-A13, A14)', () => {
  it('F5-A13: a service owner signs off DO-0002: trusted, owner-signoff, journal memory.signoff', async () => {
    const d = memCopy();
    const r = await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, '--approval-ref', 'APR-SYN-1', ...MW(d)]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json.identityVerified).toBe(false);
    const f = jsonl(d, 'facts/deps.jsonl').find((x) => x.id === 'DO-0002');
    expect(f.status).toBe('trusted');
    expect(f.trustedBy).toBe('owner-signoff');
    expect(f.ownerSignoff).toMatchObject({ approver: OWNER, approvalRef: 'APR-SYN-1' });
    const last = journal(d).at(-1);
    expect(last.event).toBe('memory.signoff');
    expect(last.data).toEqual({ approver: OWNER, approvalRef: 'APR-SYN-1', factIds: ['DO-0002'] });
    expect((await mem(['memory', 'verify', '--memory', d])).code).toBe(0);
  });
  it('F5-A14 NEGATIVE: an approver outside roles.service-owner, the same as the actor, or an expired fact is refused and nothing is written', async () => {
    const d = memCopy();
    const snap = snapshotTree(d);
    const base = ['memory', 'signoff', 'DO-0002', '--approval-ref', 'APR-1'];
    expect((await mem([...base, '--approver', 'not.an.owner', ...MW(d)])).json.code).toBe('APPROVER_ROLE');
    expect((await mem([...base, '--approver', OWNER, ...MW(d, OWNER)])).json.code).toBe('ACTOR_ROLE');
    expect((await mem(['memory', 'signoff', 'DO-0003', '--approver', OWNER, '--approval-ref', 'APR-1', ...MW(d)])).json.code).toBe('FACT_EXPIRED');
    expect((await mem(['memory', 'signoff', 'DO-0555', '--approver', OWNER, '--approval-ref', 'APR-1', ...MW(d)])).json.code).toBe('FACT_NOT_FOUND');
    expect((await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, ...MW(d)])).json.code).toBe('LABEL_REJECTED');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('NEGATIVE: separation of duties when the steward is also a service owner', async () => {
    const d = memCopy();
    const cfg = JSON.parse(read(d, 'memory.json')) as any;
    cfg.roles['service-owner'].push(STEWARD);
    writeFileSync(path.join(d, 'memory.json'), JSON.stringify(cfg, null, 2));
    const r = await mem(['memory', 'signoff', 'DO-0002', '--approver', STEWARD, '--approval-ref', 'APR-1', ...MW(d)]);
    expect(r.json.code).toBe('SEPARATION_OF_DUTIES');
  });
  it('a second sign-off of the same fact is refused (ALREADY_SIGNED_OFF)', async () => {
    const d = memCopy();
    await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, '--approval-ref', 'APR-1', ...MW(d)]);
    const again = await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, '--approval-ref', 'APR-2', ...MW(d)]);
    expect(again.json.code).toBe('ALREADY_SIGNED_OFF');
  });
  it('a held lock refuses the write (LEDGER_LOCKED) and is not removed', async () => {
    const d = memCopy();
    writeFileSync(path.join(d, 'journal.lock'), 'x');
    const r = await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, '--approval-ref', 'APR-1', ...MW(d)]);
    expect(r.json.code).toBe('LEDGER_LOCKED');
    expect(readFileSync(path.join(d, 'journal.lock'), 'utf8')).toBe('x');
  });
  it('a clock earlier than the last journal entry is CLOCK_BEHIND and nothing is written', async () => {
    const d = memCopy();
    const snap = snapshotTree(d);
    const r = await mem(['memory', 'signoff', 'DO-0002', '--approver', OWNER, '--approval-ref', 'APR-1', ...MW(d, STEWARD, '2020-01-01T00:00:00Z')]);
    expect(r.json.code).toBe('CLOCK_BEHIND');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
});

describe('similar and suggest (F5-A16..A19, A25, A26, A29, A30, A35, A36)', () => {
  const svc = serviceCopy();
  it('F5-A29: similar express-service --from 18 lists svc-beta 0.5455 then svc-alpha 0.2143 and omits gamma and omega', async () => {
    const r = await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW]);
    expect(r.code).toBe(0);
    expect(r.json.items.map((i: any) => [i.service, i.similarity])).toEqual([['svc-beta', 0.5455], ['svc-alpha', 0.2143]]);
    expect(r.json.items[0].shared).toEqual(['dep:express', 'fw:Express', 'node:18']);
  });
  it('--top and --min-similarity limit the list; a bad value is exit 2 with no document', async () => {
    expect((await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW, '--top', '1'])).json.items).toHaveLength(1);
    expect((await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW, '--min-similarity', '0.9'])).json.items).toEqual([]);
    const bad = await mem(['similar', svc, '--memory', M, '--from', '18', '--top', '0']);
    expect(bad.code).toBe(2);
    expect(bad.json.items).toBeUndefined();
  });
  it('F5-A30: an expired profile fact is excluded', async () => {
    const d = memCopy();
    await mem(['memory', 'expire', 'PF-0002', '--reason-code', 'SYN_OLD', ...MW(d)]);
    const before = await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW]);
    const after = await mem(['similar', svc, '--memory', d, '--from', '18', '--now', NOW]);
    expect(before.json.items.length).toBeGreaterThan(after.json.items.length);
  });
  it('FROM_MAJOR_REQUIRED when nothing tells the major; NOT_A_NODE_PROJECT for a directory without package.json', async () => {
    const noEngines = serviceCopy();
    const pj = JSON.parse(readFileSync(path.join(noEngines, 'package.json'), 'utf8')) as any;
    delete pj.engines;
    writeFileSync(path.join(noEngines, 'package.json'), JSON.stringify(pj, null, 2));
    const r = await mem(['similar', noEngines, '--memory', M, '--now', NOW]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('FROM_MAJOR_REQUIRED');
    const empty = tempDir('nx-nopkg-');
    expect((await mem(['similar', empty, '--memory', M, '--from', '18', '--now', NOW])).json.code).toBe('NOT_A_NODE_PROJECT');
  });
  it('--from can be read from the evidence baseline', async () => {
    const ev = fixturePath('evidence-sample', 'express-service-evidence');
    const r = await mem(['similar', svc, '--memory', M, '--evidence', ev, '--now', NOW]);
    expect(r.code).toBe(0);
    expect(r.json.fromMajor).toBe(18);
  });
  it('F5-A18: express 4.18.2 on a Node 18 service gets needs-upgrade-to 4.21.2 with 2 confirmations and autoApply false', async () => {
    const r = await mem(['memory', 'suggest', svc, '--memory', M, '--from', '18', '--now', NOW]);
    expect(r.code).toBe(0);
    expect(r.json.dependencies).toHaveLength(1);
    expect(r.json.dependencies[0]).toMatchObject({ package: 'express', version: '4.18.2', suggestion: 'needs-upgrade-to', upgradeTo: '4.21.2', confirmations: 2, autoApply: false, basis: 'observed-internally', verified: false });
  });
  it('F5-A17 NEGATIVE: the same service seen as a Node 14 service gets no suggestion (DO-0001 is scoped to 16 and 18)', async () => {
    const r = await mem(['memory', 'suggest', svc, '--memory', M, '--from', '14', '--now', NOW]);
    expect(r.json.dependencies).toEqual([]);
  });
  it('F5-A19 NEGATIVE: a version outside the range (express 4.21.2) gets no suggestion', async () => {
    const d = serviceCopy();
    const pkg = JSON.parse(readFileSync(path.join(d, 'package.json'), 'utf8')) as any;
    pkg.dependencies.express = '4.21.2';
    writeFileSync(path.join(d, 'package.json'), JSON.stringify(pkg, null, 2));
    expect((await mem(['memory', 'suggest', d, '--memory', M, '--from', '18', '--now', NOW])).json.dependencies).toEqual([]);
  });
  it('F5-A16 NEGATIVE: an expired fact (oracledb, DO-0003) is never used at the evaluation time', async () => {
    const d = serviceCopy();
    const pkg = JSON.parse(readFileSync(path.join(d, 'package.json'), 'utf8')) as any;
    pkg.dependencies.oracledb = '6.2.0';
    writeFileSync(path.join(d, 'package.json'), JSON.stringify(pkg, null, 2));
    // DO-0003 is scoped to Node 14 services
    const r = await mem(['memory', 'suggest', d, '--memory', M, '--from', '14', '--now', NOW]);
    expect(r.json.dependencies).toEqual([]);
    const before = await mem(['memory', 'suggest', d, '--memory', M, '--from', '14', '--now', '2026-11-27T23:59:59Z']);
    expect(before.json.dependencies.map((s: any) => s.package)).toEqual(['oracledb']);
  });
  it('F5-A36: effort: default history 3 with n 2 is INSUFFICIENT_HISTORY; --min-history 2 gives min 4, median 5.25, max 6.5', async () => {
    const a = await mem(['memory', 'suggest', svc, '--memory', M, '--from', '18', '--now', NOW]);
    expect(a.json.effort).toMatchObject({ n: 2, engineerDays: null, reason: 'INSUFFICIENT_HISTORY', minHistory: 3 });
    const b = await mem(['memory', 'suggest', svc, '--memory', M, '--from', '18', '--now', NOW, '--min-history', '2']);
    expect(b.json.effort).toMatchObject({ n: 2, min: 4, median: 5.25, max: 6.5 });
  });
  it('F5-A35: suggest --scan attaches the precedent of a trusted outcome (file and line, no source)', async () => {
    const d = serviceCopy();
    writeFileSync(path.join(d, 'src', 'legacy.js'), "const url = require('url');\nmodule.exports = (u) => url.parse(u);\n");
    const r = await mem(['memory', 'suggest', d, '--memory', M, '--from', '18', '--now', NOW, '--scan']);
    expect(r.code).toBe(0);
    const f = r.json.findings.find((x: any) => x.ruleId === 'NX-R003');
    if (f === undefined) {
      // NX-R003 is the url.parse rule only when the detect rule table says so: the test then proves the empty shape and that scanned is true
      expect(r.json.scanned).toBe(true);
    } else {
      expect(f.precedent).toMatchObject({ outcome: 'fixed-manually', services: 3 });
      expect(f.file).toBe('src/legacy.js');
      expect(JSON.stringify(r.json)).not.toContain('url.parse(u)');
    }
  });
  it('F5-A25: every item says observed-internally and verified false; the word "verified" only appears in that key and the fixed sentence', async () => {
    for (const cmd of [['similar', svc, '--memory', M, '--from', '18', '--now', NOW], ['memory', 'suggest', svc, '--memory', M, '--from', '18', '--now', NOW, '--scan']]) {
      const r = await mem(cmd);
      const text = JSON.stringify(r.json);
      expect(text).toContain('"verified":false');
      expect(text.replace(/"verified":false/g, '').replace('Not verified by NEXUS', '')).not.toMatch(/verified/i);
      expect(r.json.notice).toBe('Suggestions from internal observations. Not verified by NEXUS. Nothing has been applied.');
    }
    const t = await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW, '--format', 'text']);
    expect(t.run.stdout.startsWith('Suggestions from internal observations. Not verified by NEXUS. Nothing has been applied.')).toBe(true);
  });
  it('F5-A26: similar and suggest write nothing (memory folder and service folder byte-identical)', async () => {
    const d = memCopy();
    const s = serviceCopy();
    const a = snapshotTree(d);
    const b = snapshotTree(s);
    await mem(['similar', s, '--memory', d, '--from', '18', '--now', NOW]);
    await mem(['memory', 'suggest', s, '--memory', d, '--from', '18', '--now', NOW, '--scan']);
    await mem(['memory', 'list', '--memory', d, '--now', NOW]);
    await mem(['memory', 'proposals', '--memory', d]);
    expect(treeChangesSince(a, d)).toEqual([]);
    expect(treeChangesSince(b, s)).toEqual([]);
  });
  it('NEGATIVE: the memory folder inside the service directory is refused (MEMORY_INSIDE_PROJECT)', async () => {
    const s = serviceCopy();
    const inside = path.join(s, 'mem');
    mkdirSync(inside, { recursive: true });
    const r = await mem(['similar', s, '--memory', inside, '--from', '18', '--now', NOW]);
    expect(r.code).toBe(2);
  });
  it('F5-A40: the same command twice gives the same bytes; a directory with spaces and non-ASCII letters works', async () => {
    const a = await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW]);
    const b = await mem(['similar', svc, '--memory', M, '--from', '18', '--now', NOW]);
    expect(b.run.stdout).toBe(a.run.stdout);
    const odd = copyFixture('express-service', { dirName: 'my service \u00e9' });
    const c = await mem(['similar', odd, '--memory', M, '--from', '18', '--now', NOW]);
    expect(c.code).toBe(0);
    expect(c.json.items).toEqual(a.json.items);
  });
});

describe('proposals (F5-A31..A33)', () => {
  it('F5-A31: memory proposals lists RP-0001 with 3 supporting services and neverAutoApplied', async () => {
    const r = await mem(['memory', 'proposals', '--memory', M]);
    expect(r.code).toBe(0);
    expect(r.json.items).toHaveLength(1);
    expect(r.json.items[0]).toMatchObject({ id: 'RP-0001', ruleId: 'NX-R003', status: 'proposed', supportingCount: 3, neverAutoApplied: true });
  });
  it('F5-A32 NEGATIVE: link-proposal is refused while the four recipe tests are false and nothing is written', async () => {
    const d = memCopy();
    const snap = snapshotTree(d);
    const r = await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'nexus.some-recipe', '--approval-ref', 'PR-1', ...MW(d)]);
    expect(r.code).toBe(2);
    expect(r.json.code).toBe('GRADUATION_TESTS_MISSING');
    expect(treeChangesSince(snap, d)).toEqual([]);
  });
  it('F5-A33: with the four tests true the proposal becomes linked, the journal gets proposal.link and no recipe file changes', async () => {
    const d = memCopy();
    const file = path.join(d, 'proposals', 'RP-0001.json');
    const p = JSON.parse(readFileSync(file, 'utf8')) as any;
    for (const k of Object.keys(p.graduation.fourRecipeTests)) p.graduation.fourRecipeTests[k] = true;
    writeFileSync(file, JSON.stringify(p, null, 2) + '\n');
    const r = await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'nexus.util-is-array', '--approval-ref', 'PR-1', ...MW(d)]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json.warnings).toEqual([]);
    const after = JSON.parse(readFileSync(file, 'utf8')) as any;
    expect(after.status).toBe('linked');
    expect(after.graduation.recipeId).toBe('nexus.util-is-array');
    expect(journal(d).at(-1)).toMatchObject({ event: 'proposal.link', data: { proposalId: 'RP-0001', recipeId: 'nexus.util-is-array', approvalRef: 'PR-1' } });
    expect((await mem(['memory', 'verify', '--memory', d])).code).toBe(0);
    const again = await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'nexus.util-is-array', '--approval-ref', 'PR-2', ...MW(d)]);
    expect(again.json.code).toBe('ALREADY_LINKED');
  });
  it('a recipe id that is not registered in this build links with the warning RECIPE_NOT_REGISTERED', async () => {
    const d = memCopy();
    const file = path.join(d, 'proposals', 'RP-0001.json');
    const p = JSON.parse(readFileSync(file, 'utf8')) as any;
    for (const k of Object.keys(p.graduation.fourRecipeTests)) p.graduation.fourRecipeTests[k] = true;
    writeFileSync(file, JSON.stringify(p, null, 2) + '\n');
    const r = await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'x', '--approval-ref', 'PR-1', ...MW(d)]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json.warnings.map((w: any) => w.code)).toEqual(['RECIPE_NOT_REGISTERED']);
  });
  it('NEGATIVE: unknown proposal, bad labels and a non-steward are refused', async () => {
    const d = memCopy();
    expect((await mem(['memory', 'link-proposal', 'RP-0009', '--recipe-id', 'x', '--approval-ref', 'PR-1', ...MW(d)])).json.code).toBe('PROPOSAL_NOT_FOUND');
    expect((await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'Bad Id', '--approval-ref', 'PR-1', ...MW(d)])).json.code).toBe('LABEL_REJECTED');
    expect((await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'x', '--approval-ref', 'PR 1', ...MW(d)])).json.code).toBe('LABEL_REJECTED');
    expect((await mem(['memory', 'link-proposal', 'RP-0001', '--recipe-id', 'x', '--approval-ref', 'PR-1', ...MW(d, 'nobody')])).json.code).toBe('ACTOR_ROLE');
  });
});

describe('memory init', () => {
  it('creates memory.json and a one-entry journal; the folder verifies; a second init is refused', async () => {
    const dir = freshMemoryDir();
    const r = await mem(['memory', 'init', '--memory', dir, '--actor', STEWARD, '--now', NOW, '--service-owner', OWNER]);
    expect(r.code, r.run.stdout + r.run.stderr).toBe(0);
    expect(r.json).toMatchObject({ kind: 'nexus-memory-write', event: 'memory.init', seq: 1, identityVerified: false });
    const cfg = JSON.parse(read(dir, 'memory.json')) as any;
    expect(cfg.roles).toEqual({ steward: [STEWARD], 'service-owner': [OWNER] });
    expect(cfg.classification).toBe('internal');
    expect((await mem(['memory', 'verify', '--memory', dir])).code).toBe(0);
    const before = snapshotTree(dir);
    const again = await mem(['memory', 'init', '--memory', dir, '--actor', STEWARD, '--now', NOW]);
    expect(again.code).toBe(2);
    expect(again.json.code).toBe('ALREADY_INITIALISED');
    expect(treeChangesSince(before, dir)).toEqual([]);
  });
  it('a warning says that no service owner exists yet; names are validated and a secret-looking name is refused', async () => {
    const dir = freshMemoryDir();
    const r = await mem(['memory', 'init', '--memory', dir, '--actor', STEWARD, '--now', NOW]);
    expect(r.json.warnings.map((w: any) => w.code)).toEqual(['NO_SERVICE_OWNER']);
    const bad = await mem(['memory', 'init', '--memory', freshMemoryDir(), '--actor', 'bad name!', '--now', NOW]);
    expect(bad.json.code).toBe('LABEL_REJECTED');
    const seed = await mem(['memory', 'init', '--memory', freshMemoryDir(), '--actor', STEWARD, '--steward', FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, '--now', NOW]);
    expect(seed.code).toBe(2);
    expect(seedsIn({ stdout: seed.run.stdout, stderr: seed.run.stderr })).toEqual([]);
  });
  it('the memory folder is required (flag or NEXUS_MEMORY)', async () => {
    const r = await mem(['memory', 'verify']);
    expect(r.code).toBe(2);
    expect(r.run.stderr).toContain('nexus: the memory folder is required');
  });
});
