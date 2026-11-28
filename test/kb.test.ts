import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { loadKnowledgeBase, loadKbDetails, planMigration, SUPPORTED_SOURCE_MAJORS } from '../src/kb/index.js';
import { RULES, ALL_RULES } from '../src/detect/rules.js';

describe('knowledge base', () => {
  const kb = loadKnowledgeBase();
  it('has unique ids and a source for every entry', () => {
    const ids = kb.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of kb.entries) { expect(e.source.length).toBeGreaterThan(5); expect(['verified', 'second-hand']).toContain(e.evidence); }
  });
  it('every referenced detect rule exists', () => {
    // T26: the rule table grew (custom and configuration rules); ALL_RULES lists every rule id, RULES alone no longer does.
    const known = new Set(ALL_RULES.map((r) => r.id));
    for (const e of kb.entries) for (const r of e.detectRuleIds) expect(known.has(r), `${e.id} -> ${r}`).toBe(true);
  });
  it('plan 18 to 24 evaluates majors 19 to 24, has no empty majors, and is a supported upgrade', () => {
    const p = planMigration(18, 24);
    expect(p.majorsEvaluated).toEqual([19, 20, 21, 22, 23, 24]);
    expect(p.majorsWithoutEntries).toEqual([]);
    expect(p.unresearchedMajors).toEqual([]);
    expect(p.upgrade.supported).toBe(true);
    const ids = p.entries.map((e) => e.id);
    expect(ids).toContain('KB-007'); expect(ids).toContain('KB-010');
    expect(ids).not.toContain('KB-024');
    expect(p.continuous.map((e) => e.id)).toContain('KB-019');
    expect(p.entries.every((e) => e.introducedIn !== 25 && e.introducedIn !== 17)).toBe(true);
  });
  it('plan 14 to 24 starts at 15, spans 10 majors, and includes OpenSSL 3.0', () => {
    const p = planMigration(14, 24);
    expect(p.majorsEvaluated[0]).toBe(15);
    expect(p.majorsEvaluated).toHaveLength(10);
    expect(p.upgrade.supported).toBe(true);
    expect(p.majorsWithoutEntries).toEqual([]);
    expect(p.entries.some((e) => e.id === 'KB-024' && e.introducedIn === 17)).toBe(true);
  });
  it('plans from 16, 18, 20 and 22 to 24 are supported; only 16 includes OpenSSL 3.0', () => {
    for (const from of [16, 18, 20, 22]) expect(planMigration(from, 24).upgrade.supported).toBe(true);
    expect(planMigration(16, 24).entries.some((e) => e.id === 'KB-024')).toBe(true);
    expect(planMigration(18, 24).entries.some((e) => e.id === 'KB-024')).toBe(false);
  });
  it('plan 12 to 24 still returns a plan but the upgrade is not supported', () => {
    const p = planMigration(12, 24);
    expect(p.majorsEvaluated[0]).toBe(13);
    expect(p.upgrade.supported).toBe(false);
  });
  it('plan 22 to 24 excludes entries introduced in 22 or earlier', () => {
    const ids = planMigration(22, 24).entries.map((e) => e.id);
    expect(ids).not.toContain('KB-007'); expect(ids).toContain('KB-009');
  });
  it('majors beyond the researched range are reported as unresearched, never guessed', () => {
    const p = planMigration(18, 30);
    expect(p.unresearchedMajors).toEqual([27, 28, 29, 30]);
    expect(p.entries.every((e) => (e.introducedIn ?? 0) <= 26)).toBe(true);
  });
  it('KB-020 is verified and NX-R009 stays verify', () => {
    const entry = kb.entries.find((e) => e.id === 'KB-020');
    expect(entry?.evidence).toBe('verified');
    expect(entry?.source).toBe('https://nodejs.org/api/deprecations.html');
    expect(RULES.find((r) => r.id === 'NX-R009')?.severity).toBe('verify');
    // T26 reversed this decision: research/kb-proposals/verification-of-second-hand.md proved KB-003/004/005/008 against official
    // pages, so they are now verified (see docs/DECISIONS.md D24). KB-052 is the one entry that stays second-hand.
    expect(kb.entries.filter((e) => ['KB-003', 'KB-004', 'KB-005', 'KB-008'].includes(e.id)).every((e) => e.evidence === 'verified')).toBe(true);
  });
  it('rejects invalid ranges', () => {
    expect(() => planMigration(24, 18)).toThrow();
    expect(() => planMigration(18, 18)).toThrow();
    expect(() => planMigration(NaN, 24)).toThrow();
  });
});

describe('knowledge base after the Phase 2b merge (T26)', () => {
  const kb = loadKnowledgeBase();
  const details = loadKbDetails();
  const OFFICIAL_HOSTS = ['nodejs.org', 'github.com/nodejs/node', 'github.com/npm/cli', 'github.com/nodejs/node-gyp', 'docs.openssl.org'];

  // T38 raised the count deliberately (116), T51 added KB-119 (119), and M034 added KB-120..KB-121 (121) for NX-R064..NX-R065.
  it('has 121 entries with contiguous ids KB-001 to KB-121', () => {
    expect(kb.entries).toHaveLength(121);
    expect(kb.entries.map((e) => e.id)).toEqual(Array.from({ length: 121 }, (_, i) => `KB-${String(i + 1).padStart(3, '0')}`));
  });
  it('every entry has an https source URL, and every deprecations anchor is a four-digit DEP code', () => {
    for (const e of kb.entries) {
      expect(e.source, e.id).toMatch(/^https:\/\//);
      for (const m of e.source.matchAll(/deprecations\.html#(\w+)/g)) expect(m[1], e.id).toMatch(/^DEP\d{4}$/);
      expect(OFFICIAL_HOSTS.some((h) => e.source.replace('https://', '').startsWith(h)), `${e.id} ${e.source}`).toBe(true);
    }
  });
  // T38: three catalogue items have no executed experiment and no official page that was read (npm and test tooling, ESM specifier
  // resolution, Node version gates). They are second-hand, say so in their action, and their rules say so in `limitations`.
  it('only KB-052 (OpenSSL project source) and the three T38 entries without evidence are second-hand', () => {
    const sh = kb.entries.filter((e) => e.evidence === 'second-hand');
    expect(sh.map((e) => e.id)).toEqual(['KB-052', 'KB-108', 'KB-109', 'KB-114']);
    expect(sh[0].source).toContain('docs.openssl.org');
    for (const e of sh.slice(1)) { expect(e.source, e.id).toMatch(/^https:\/\/nodejs\.org\//); expect(e.action, e.id).toMatch(/SECOND-HAND/); }
  });
  it('every entry has an action and a classification from the fixed set', () => {
    for (const e of kb.entries) {
      expect(e.action.length, e.id).toBeGreaterThan(5);
      expect(['must-fix', 'requires-testing', 'recommended', 'no-action'], e.id).toContain(e.classification);
    }
  });
  it('every researched major from 15 to 24 has at least one entry', () => {
    for (let m = 15; m <= 24; m++) expect(kb.entries.some((e) => e.introducedIn === m), `major ${m}`).toBe(true);
  });
  it('plans from every supported source major (14 to 23) evaluate every major in between and none is empty', () => {
    for (const from of SUPPORTED_SOURCE_MAJORS) {
      const p = planMigration(from, 24);
      expect(p.majorsEvaluated, `from ${from}`).toEqual(Array.from({ length: 24 - from }, (_, i) => from + 1 + i));
      expect(p.majorsWithoutEntries, `from ${from}`).toEqual([]);
      expect(p.upgrade.supported).toBe(true);
    }
  });
  it('plan 14 to 24 and plan 18 to 24 include the entries that belong to their range only', () => {
    const p14 = planMigration(14, 24).entries.map((e) => e.id);
    const p18 = planMigration(18, 24).entries.map((e) => e.id);
    for (const id of ['KB-021', 'KB-052', 'KB-054', 'KB-086', 'KB-096']) expect(p14, id).toContain(id);
    for (const id of ['KB-086', 'KB-087', 'KB-096', 'KB-010']) expect(p18, id).toContain(id);
    for (const id of ['KB-021', 'KB-052', 'KB-054']) expect(p18, id).not.toContain(id); // introduced in 15, 17 and 18: not after 18
    expect(p14.length).toBeGreaterThan(p18.length);
  });
  it('the corrections from the research are applied', () => {
    const e = (id: string) => kb.entries.find((x) => x.id === id)!;
    expect(e('KB-016').introducedIn).toBe(18); // glibc 2.28 floor starts with Node 18
    expect(e('KB-020').detectRuleIds).toEqual(['NX-R007', 'NX-R009']);
    expect(e('KB-010').action).toMatch(/unconfirmed/);
    expect(e('KB-005').action).toMatch(/Windows/);
    expect(e('KB-008').action).toMatch(/22\.12\.0/);
    expect(e('KB-023').action).toMatch(/Node 25/);
    expect(e('KB-015').action).toMatch(/\^20\.17\.0/);
    expect(e('KB-087').detectRuleIds).toEqual(['NX-R008']);
    expect(e('KB-087').title).toMatch(/removed in Node 23/);
  });
  it('the details file has one entry for each of KB-036 to KB-121 and names no id that does not exist', () => {
    const ids = new Set(kb.entries.map((e) => e.id));
    expect(Object.keys(details.entries)).toHaveLength(86); // 69 from T26, 12 from T38, KB-117 to KB-121
    for (const [id, d] of Object.entries(details.entries)) {
      expect(ids.has(id), id).toBe(true);
      expect(Number(id.slice(3)), id).toBeGreaterThanOrEqual(36);
      expect(d.officialWording.length, id).toBeGreaterThan(20);
      if (d.affectsSourceMajors !== undefined) expect(d.affectsSourceMajors.length, id).toBeGreaterThan(0);
      for (const r of d.relatedExistingKb ?? []) expect(ids.has(r), `${id} -> ${r}`).toBe(true);
    }
  });
  it('docs/KB-ID-MAP.md maps every proposed id to its new id', () => {
    const map = readFileSync(new URL('../docs/KB-ID-MAP.md', import.meta.url), 'utf8');
    for (let n = 32; n <= 100; n++) {
      const proposed = `KB-${String(n).padStart(3, '0')}`;
      const now = `KB-${String(n + 4).padStart(3, '0')}`;
      expect(map, proposed).toMatch(new RegExp(`\\| ${proposed} \\| ${now} \\|`));
    }
    expect(existsSync(new URL('../docs/KB-ID-MAP.md', import.meta.url))).toBe(true);
  });
  it('detect rule NX-R017 to NX-R048 all have a knowledge-base entry that names them, except rules without one by design', () => {
    const named = new Set(kb.entries.flatMap((e) => e.detectRuleIds));
    const missing = ALL_RULES.map((r) => r.id).filter((id) => Number(id.slice(4)) >= 16 && !named.has(id));
    expect(missing).toEqual([]);
    expect(RULES.length).toBeGreaterThan(15);
  });
});
