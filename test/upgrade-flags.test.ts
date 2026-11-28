import { describe, expect, it } from 'vitest';
import { normaliseArgs } from '../src/upgrade/flags.js';
import { overridesForbidden, usedOverrides, OVERRIDE_FLAGS } from '../src/upgrade/overrides.js';
import { UpgradeRefusal } from '../src/upgrade/messages.js';
import { registerUpgrade } from '../src/cli/register-upgrade.js';
import { Command } from 'commander';

const codeOf = (fn: () => unknown): string => { try { fn(); } catch (e) { if (e instanceof UpgradeRefusal) return e.code; throw e; } return 'none'; };
const n = (a: Parameters<typeof normaliseArgs>[0], env: Record<string, string> = {}) => normaliseArgs(a, env);

describe('upgrade flags', () => {
  it('defaults: a dry run, one hop, stepwise, text', () => {
    const o = n({});
    expect(o).toMatchObject({ project: '.', apply: false, execute: false, commit: false, hops: 1, pathMode: 'stepwise', format: 'text', provider: 'auto', probes: true, until: 'evidence', check: false, strict: false });
  });
  it('--commit needs --apply (E111)', () => expect(codeOf(() => n({ commit: true }))).toBe('NX-E111'));
  it('--apply and --check conflict (E111)', () => expect(codeOf(() => n({ apply: true, check: true }))).toBe('NX-E111'));
  it('several hops need --commit (E110)', () => {
    expect(codeOf(() => n({ apply: true, hops: 2 }))).toBe('NX-E110');
    expect(codeOf(() => n({ apply: true, hops: 'all' }))).toBe('NX-E110');
    expect(n({ apply: true, commit: true, hops: 'all' }).hops).toBe('all');
  });
  it('--bump-runtime needs --apply --execute --commit', () => {
    expect(codeOf(() => n({ bumpRuntime: true, apply: true, commit: true }))).toBe('NX-E111');
    expect(n({ bumpRuntime: true, apply: true, commit: true, execute: true }).bumpRuntime).toBe(true);
  });
  it('--pin needs --bump-runtime and an exact 24.x.y', () => {
    expect(codeOf(() => n({ pin: '24.1.0' }))).toBe('NX-E111');
    expect(codeOf(() => n({ pin: '24' , bumpRuntime: true, apply: true, commit: true, execute: true }))).toBe('NX-E110');
  });
  it('--from must be 14 to 23', () => {
    expect(codeOf(() => n({ from: 13 }))).toBe('NX-E110');
    expect(codeOf(() => n({ from: 24 }))).toBe('NX-E110');
    expect(codeOf(() => n({ from: 'abc' }))).toBe('NX-E110');
    expect(n({ from: '18' }).from).toBe(18);
  });
  it('--provider, --path, --format, --until, --color are checked', () => {
    for (const bad of [{ provider: 'vm' }, { path: 'leap' }, { format: 'xml' }, { until: 'later' }, { color: 'blue' }]) expect(codeOf(() => n(bad)), JSON.stringify(bad)).toBe('NX-E110');
  });
  it('--node-bin parses major=path and refuses duplicates and nonsense', () => {
    expect(n({ nodeBin: ['18=/x/node', '20=/y/node'] }).nodeBins).toEqual({ 18: '/x/node', 20: '/y/node' });
    expect(codeOf(() => n({ nodeBin: ['18=/a', '18=/b'] }))).toBe('NX-E110');
    expect(codeOf(() => n({ nodeBin: ['/x/node'] }))).toBe('NX-E110');
  });
  it('--accept-baseline-failure needs a real reason; --accept-dep needs a package name', () => {
    expect(codeOf(() => n({ acceptBaselineFailure: 'short' }))).toBe('NX-E111');
    expect(codeOf(() => n({ acceptDep: ['not a name!'] }))).toBe('NX-E110');
    expect(n({ acceptDep: ['@scope/legacy-pdf', 'left-pad'] }).acceptDep).toEqual(['@scope/legacy-pdf', 'left-pad']);
  });
  it('--expect-digest needs hex and --hops 1; --ticket is short and plain', () => {
    expect(codeOf(() => n({ expectDigest: 'zzzz' }))).toBe('NX-E110');
    expect(codeOf(() => n({ expectDigest: 'abcdef012345', apply: true, commit: true, hops: 'all' }))).toBe('NX-E111');
    expect(codeOf(() => n({ ticket: 'has space' }))).toBe('NX-E110');
  });
  it('--json and a different --format conflict', () => expect(codeOf(() => n({ json: true, format: 'text' }))).toBe('NX-E111'));
  it('--no-probes turns probing off', () => expect(n({ noProbes: true }).probes).toBe(false));
});

describe('override flags (NX-E120)', () => {
  it('are refused when NEXUS_FORBID_OVERRIDES is set, naming the flag and no value', () => {
    for (const v of ['1', 'true', 'YES', 'on']) {
      for (const a of [{ yes: true }, { acceptDep: ['legacy-pdf'] }, { acceptBaselineFailure: 'known broken test suite' }, { restart: true }] as const) {
        try { n(a as never, { NEXUS_FORBID_OVERRIDES: v }); throw new Error('not refused'); } catch (e) {
          expect(e).toBeInstanceOf(UpgradeRefusal);
          const r = e as UpgradeRefusal;
          expect(r.code).toBe('NX-E120');
          expect(r.detail ?? '').not.toMatch(/legacy-pdf|known broken/);
        }
      }
    }
  });
  it('are allowed when the variable is unset or 0; other flags are never affected', () => {
    expect(overridesForbidden({})).toBe(false);
    expect(overridesForbidden({ NEXUS_FORBID_OVERRIDES: '0' })).toBe(false);
    expect(n({ yes: true }, { NEXUS_FORBID_OVERRIDES: '0' }).yes).toBe(true);
    expect(n({ apply: true }, { NEXUS_FORBID_OVERRIDES: '1' }).apply).toBe(true);
  });
  it('usedOverrides lists them in a fixed order', () => {
    expect(usedOverrides({ restart: true, yes: true })).toEqual(['--yes', '--restart']);
    expect(OVERRIDE_FLAGS).toEqual(['--yes', '--accept-dep', '--accept-baseline-failure', '--restart']);
  });
  it('the guard is checked before any other validation', () => {
    expect(codeOf(() => n({ yes: true, hops: 99 }, { NEXUS_FORBID_OVERRIDES: '1' }))).toBe('NX-E120');
  });
});

describe('registration', () => {
  const program = new Command();
  program.exitOverride();
  registerUpgrade({ program, withAudit: (c) => c, run: async () => undefined });
  const cmd = program.commands.find((c) => c.name() === 'upgrade')!;

  it('registers `upgrade`', () => expect(cmd).toBeDefined());
  it('has no short alias on any option', () => {
    for (const o of cmd.options) expect(o.short, o.long).toBeUndefined();
  });
  it('has no --force, --allow-dirty, --no-verify', () => {
    const longs = cmd.options.map((o) => o.long);
    for (const banned of ['--force', '--allow-dirty', '--no-verify']) expect(longs).not.toContain(banned);
  });
  it('has the override flags and the documented flags', () => {
    const longs = cmd.options.map((o) => o.long);
    for (const f of ['--project', '--from', '--out', '--apply', '--execute', '--yes', '--no-input', '--provider', '--node-bin', '--allow-scripts', '--path', '--hops', '--commit', '--bump-runtime', '--pin', '--ticket', '--check', '--strict', '--until', '--accept-dep', '--accept-baseline-failure', '--expect-digest', '--restart', '--no-probes', '--format', '--json', '--verbose', '--accessible', '--ascii', '--color']) expect(longs, f).toContain(f);
  });
});
