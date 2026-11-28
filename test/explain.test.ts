/** T49: `nexus explain` (UX design 08 section 2.3, 09 T40). */
import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { CATALOGUE, UNPROVEN_REASONS } from '../src/core/error-catalogue.js';
import { ALL_RULES } from '../src/detect/rules.js';
import { RECIPES } from '../src/recipes/index.js';
import { closeMatches, explain, hopEnds, hopTableFor, normaliseTopic, renderExplainText, runExplain, type HopTable } from '../src/commands/explain.js';
import { registerExplain } from '../src/cli/register-explain.js';
import type { CliContext, CommandResult } from '../src/core/cmd.js';

const ok = (topic: string, extra: { from?: string; format?: string } = {}): CommandResult => runExplain({ topic, ...extra });

function text(r: CommandResult): string { return r.stdoutText ?? ''; }

describe('explain: every topic has text', () => {
  it('every catalogue code explains, in text and JSON', () => {
    for (const c of CATALOGUE) {
      const r = ok(c.code);
      expect(r.exitCode, c.code).toBe(0);
      expect(text(r)).toContain(c.title);
      expect(text(r)).toContain(c.fix.slice(0, 20));
      const j = ok(c.code, { format: 'json' });
      expect(j.exitCode).toBe(0);
      expect(j.stdout).toMatchObject({ schema: 'nexus.explain/1', kind: 'error', id: c.code, exit: c.exit });
      expect(() => JSON.stringify(j.stdout)).not.toThrow();
    }
  });
  it('every NX-U code, every rule id and every recipe id explains', () => {
    for (const u of UNPROVEN_REASONS) expect(text(ok(u.code)), u.code).toContain(u.title);
    expect(ALL_RULES.length).toBeGreaterThan(40);
    for (const r of ALL_RULES) {
      const out = ok(r.id);
      expect(out.exitCode, r.id).toBe(0);
      expect(text(out)).toContain(r.id);
      expect(text(out)).toContain(r.severity);
    }
    for (const r of RECIPES) {
      const out = ok(r.id);
      expect(out.exitCode, r.id).toBe(0);
      expect(text(out)).toContain(r.id);
    }
  });
  it('text is ASCII and at most 80 columns for every topic', () => {
    const topics = [...CATALOGUE.map((c) => c.code), ...UNPROVEN_REASONS.map((u) => u.code), ...ALL_RULES.map((r) => r.id), ...RECIPES.map((r) => r.id)];
    for (const t of topics) {
      const out = text(ok(t));
      expect(out, t).toMatch(/^[\x20-\x7e\n]+$/);
      // a single unbreakable word (a URL in the Source line) may pass 80; every other line may not
      for (const line of out.split('\n')) {
        if (!/^Source:/.test(line)) expect(line.length, `${t}: ${line}`).toBeLessThanOrEqual(80);
      }
    }
  });
  it('topics are lenient about case and the NX- prefix', () => {
    expect(normaliseTopic('nx-e204')).toBe('NX-E204');
    expect(normaliseTopic('e204')).toBe('NX-E204');
    expect(text(ok('nx-r001'))).toContain('NX-R001');
    expect(normaliseTopic('nexus.util-is-array')).toBe('nexus.util-is-array');
  });
  it('a rule answer carries severity, since, confidence, message and source', () => {
    const j = ok('NX-R001', { format: 'json' }).stdout as Record<string, unknown>;
    expect(j).toMatchObject({ kind: 'rule', id: 'NX-R001', severity: 'must-fix', sinceMajor: 22 });
    expect(typeof j.message).toBe('string');
    expect(Array.isArray(j.limitations)).toBe(true);
  });
  it('a recipe answer names its related rules', () => {
    const j = ok('nexus.util-extend', { format: 'json' }).stdout as { relatedRules: string[]; appliesTo: number };
    expect(j.relatedRules).toContain('NX-R007');
    expect(j.appliesTo).toBe(22);
  });
});

describe('explain: unknown topic', () => {
  it('exits 2 with NX-E110 and close matches', () => {
    const r = ok('NX-E2O4');
    expect(r.exitCode).toBe(2);
    expect(r.stdoutText).toBeUndefined();
    expect(r.stderr![0]).toMatch(/^NX-E110: NEXUS does not know that topic\.$/);
    expect(r.stderr!.join('\n')).toContain('NX-E204');
    const m = closeMatches('NX-E2O4');
    expect(m.length).toBeLessThanOrEqual(3);
    expect(m).toContain('NX-E204');
  });
  it('offers a hint even with no close match', () => {
    const r = ok('zzzzzzzzzzzzzzzz');
    expect(r.exitCode).toBe(2);
    expect(r.stderr!.join('\n')).toContain('Next:');
  });
  it('a bad format and a missing topic exit 2', () => {
    expect(ok('NX-E204', { format: 'xml' }).exitCode).toBe(2);
    expect(runExplain({}).exitCode).toBe(2);
    expect(runExplain({ topic: '  ' }).exitCode).toBe(2);
  });
});

describe('explain path --from <n>', () => {
  it('lists 5 hops from 14, equal to the computed table', () => {
    const r = ok('path', { from: '14', format: 'json' });
    expect(r.exitCode).toBe(0);
    const t = r.stdout as unknown as HopTable;
    expect(t.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['14-16', '16-18', '18-20', '20-22', '22-24']);
    expect(t).toMatchObject(hopTableFor(14, ALL_RULES, RECIPES));
  });
  it('hop ends: 17 gives 18 20 22 24, 22 and 23 give just 24', () => {
    expect(hopEnds(17)).toEqual([18, 20, 22, 24]);
    expect(hopEnds(22)).toEqual([24]);
    expect(hopEnds(23)).toEqual([24]);
    expect(hopEnds(24)).toEqual([]);
    const t = ok('path', { from: '17', format: 'json' }).stdout as unknown as HopTable;
    expect(t.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['17-18', '18-20', '20-22', '22-24']);
    expect(t.hops[0].majors).toEqual([18]);
    const t23 = ok('path', { from: '23', format: 'json' }).stdout as unknown as HopTable;
    expect(t23.hops.map((h) => `${h.from}-${h.to}`)).toEqual(['23-24']);
    expect(t23.hops[0].majors).toEqual([24]);
  });
  it('rules per hop come from sinceMajor and recipes from appliesTo; banking-sensitive ones are held back', () => {
    const rules = [{ id: 'NX-R900', sinceMajor: 15 }, { id: 'NX-R901', sinceMajor: 16 }, { id: 'NX-R902', sinceMajor: 17 }, { id: 'NX-R903', sinceMajor: 10 }];
    const recipes = [
      { id: 'a', appliesTo: 16, bankingSensitive: false }, { id: 'b', appliesTo: 17, bankingSensitive: true }, { id: 'c', appliesTo: 18, bankingSensitive: false },
    ];
    const t = hopTableFor(14, rules, recipes);
    expect(t.hops[0]).toMatchObject({ from: 14, to: 16, majors: [15, 16], detectRules: ['NX-R900', 'NX-R901'], recipes: ['a'], heldBack: [] });
    expect(t.hops[1]).toMatchObject({ from: 16, to: 18, majors: [17, 18], detectRules: ['NX-R902'], recipes: ['c'], heldBack: ['b'] });
    expect(t.alreadyInForce).toEqual(['NX-R903']);
  });
  it('every detect rule that starts after the start major lands in exactly one hop', () => {
    const t = ok('path', { from: '14', format: 'json' }).stdout as unknown as HopTable;
    const listed = t.hops.flatMap((h) => h.detectRules);
    const expected = ALL_RULES.filter((r) => r.sinceMajor > 14 && r.sinceMajor <= 24).map((r) => r.id).sort();
    expect([...listed].sort()).toEqual(expected);
    expect(new Set(listed).size).toBe(listed.length);
  });
  it('text view names each hop and says when a hop has no automatic edits', () => {
    const out = text(ok('path', { from: '14' }));
    expect(out).toContain('Hop 1: Node 14 to 16');
    expect(out).toContain('Hop 5: Node 22 to 24');
    expect(out).toContain('no automatic edits');
    expect(out).toMatch(/^[\x20-\x7e\n]+$/);
  });
  it('from 24 means nothing to do; out of range or missing is refused', () => {
    expect(text(ok('path', { from: '24' }))).toContain('Nothing to do.');
    expect(ok('path', { from: '13' }).exitCode).toBe(2);
    expect(ok('path', { from: '30' }).stderr![0]).toContain('NX-E303');
    expect(ok('path').stderr![0]).toContain('NX-E110');
    expect(ok('path', { from: 'x' }).exitCode).toBe(2);
  });
});

describe('explain is read-only and registered through the seam', () => {
  it('registerExplain wires a command that calls the handler', async () => {
    const program = new Command();
    program.exitOverride();
    const seen: CommandResult[] = [];
    const ctx: CliContext = {
      program,
      withAudit: (c) => c,
      run: async (fn) => { seen.push(await fn()); },
    };
    registerExplain(ctx);
    await program.parseAsync(['node', 'nexus', 'explain', 'NX-E204']);
    await program.parseAsync(['node', 'nexus', 'explain', 'path', '--from', '18', '--format', 'json']);
    expect(seen[0].exitCode).toBe(0);
    expect(seen[0].stdoutText).toContain('NX-E204');
    expect((seen[1].stdout as HopTable).hops).toHaveLength(3);
  });
  it('the pure lookup never touches the network or the disk (no fs, fetch or child_process import in the module)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/commands/explain.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from 'node:(fs|child_process|http|https|net|os)'/);
    expect(src).not.toMatch(/\bfetch\(|process\.env/);
    expect(explain('NX-E204')?.kind).toBe('error');
    expect(renderExplainText(explain('NX-E204')!)).toContain('uncommitted');
  });
});
