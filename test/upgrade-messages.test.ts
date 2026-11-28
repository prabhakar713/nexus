import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeCode, fallbackOnly, sentence, UpgradeRefusal, FALLBACK } from '../src/upgrade/messages.js';
import { OVERRIDE_FLAGS } from '../src/upgrade/overrides.js';

const ROOT = path.resolve(__dirname, '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe('refusal texts', () => {
  it('every code the upgrade code can print has an entry (shared catalogue or private fallback)', () => {
    const files = [...walk(path.join(ROOT, 'src/upgrade')), path.join(ROOT, 'src/commands/upgrade.ts')];
    const codes = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/NX-[EWI]\d{3}/g)].map((m) => m[0])));
    expect(codes.size).toBeGreaterThan(30);
    for (const c of codes) expect(fallbackOnly(c), c).toBeDefined();
  });
  it('every fallback entry is a title, one why and one fix, each a single plain line', () => {
    for (const e of FALLBACK) {
      for (const t of [e.title, e.why, e.fix]) { expect(t.length, e.code).toBeGreaterThan(3); expect(t, e.code).not.toMatch(/[\r\n]/); }
      expect(e.title.length, e.code).toBeLessThanOrEqual(80);
      expect([0, 1, 2]).toContain(e.exit);
    }
  });
  it('exit classes: refusals before work are 2; red gates are 1; warnings are 0', () => {
    const exit = (c: string) => describeCode(c, fallbackOnly).exit;
    for (const c of ['NX-E101', 'NX-E201', 'NX-E204', 'NX-E301', 'NX-E801', 'NX-E120']) expect(exit(c), c).toBe(2);
    for (const c of ['NX-E405', 'NX-E406', 'NX-E408', 'NX-E409', 'NX-E701', 'NX-E702']) expect(exit(c), c).toBe(1);
    for (const c of ['NX-W204', 'NX-W312', 'NX-W703']) expect(exit(c), c).toBe(0);
  });
  it('an unknown code still gives a usable entry instead of throwing', () => {
    const e = describeCode('NX-E999', fallbackOnly);
    expect(e.title.length).toBeGreaterThan(3);
  });
  it('the one-sentence rule: a refusal detail ends with a full stop and has no line break', () => {
    expect(sentence('The folder is missing')).toBe('The folder is missing.');
    expect(sentence('Already done.')).toBe('Already done.');
    expect(sentence('two\nlines')).not.toMatch(/\n/);
  });
  it('UpgradeRefusal carries the code, the stage and the exit class', () => {
    const r = new UpgradeRefusal('NX-E405', 'x does not allow Node 24.', 'Upgrade x.', { exitCode: 1, stage: 'dry-run' });
    expect([r.code, r.exitCode, r.stage, r.next]).toEqual(['NX-E405', 1, 'dry-run', 'Upgrade x.']);
  });
  it('no fix text suggests --yes; --restart is suggested only for saved progress that cannot be used; E120 suggests no override', () => {
    for (const c of FALLBACK) {
      expect(c.fix.includes('--yes'), c.code).toBe(false);
      expect(c.fix.includes('--restart'), c.code).toBe(c.code === 'NX-E801' || c.code === 'NX-E802');
    }
    const e = describeCode('NX-E120', fallbackOnly);
    expect(e.exit).toBe(2);
    for (const flag of OVERRIDE_FLAGS) expect(e.fix.includes(flag)).toBe(false);
  });
});
