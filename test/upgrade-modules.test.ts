import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const mine = (): string[] => [
  ...walk(path.join(ROOT, 'src', 'upgrade')),
  path.join(ROOT, 'src', 'commands', 'upgrade.ts'),
  path.join(ROOT, 'src', 'cli', 'register-upgrade.ts'),
];
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const importsOf = (file: string): string[] => [...code(file).matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
const rel = (f: string): string => path.relative(ROOT, f).split(path.sep).join('/');

describe('module boundaries of `upgrade`', () => {
  it('integration (T51..T56): the shared files of the other half now exist; upgrade imports only upgrade-schemas of them', () => {
    // Before integration this test required that these files did not exist (worker boundary). Both halves are merged, so the boundary is reversed on purpose.
    for (const name of ['src/core/workspace.ts', 'src/core/overrides.ts', 'src/core/winpath.ts', 'src/core/upgrade-schemas.ts']) {
      expect(existsSync(path.join(ROOT, name)), name).toBe(true);
    }
    for (const f of mine()) {
      for (const i of importsOf(f)) expect(/core\/(workspace|overrides|winpath)/.test(i), `${rel(f)} imports ${i}`).toBe(false);
    }
  });

  it('the schema module of the upgrade is a plain re-export of the shared schemas, which export the two schemas and the two types', () => {
    const text = readFileSync(path.join(ROOT, 'src/upgrade/tmp-schemas.ts'), 'utf8');
    expect(text.trim()).toBe("export * from '../core/upgrade-schemas.js';");
    const shared = readFileSync(path.join(ROOT, 'src/core/upgrade-schemas.ts'), 'utf8');
    for (const n of ['UpgradeEnvelopeSchema', 'UpgradeStateSchema', 'UpgradeEnvelope', 'UpgradeState']) expect(shared).toContain(`export ${n.endsWith('Schema') ? 'const' : 'type'} ${n}`);
  });

  it('only the engine, the ports (types) and the state module read the schemas; every other module goes through them', () => {
    const users = mine().filter((f) => importsOf(f).some((i) => i.endsWith('tmp-schemas.js'))).map(rel).sort();
    expect(users).toEqual(['src/upgrade/engine.ts', 'src/upgrade/ports.ts', 'src/upgrade/state.ts']);
  });

  it('the engine, state and evidence modules never touch the file system or a process directly (ports only)', () => {
    for (const f of ['engine.ts', 'state.ts', 'evidence.ts', 'verdict.ts', 'hops.ts', 'flags.ts', 'render.ts', 'overrides.ts', 'messages.ts', 'open-items.ts']) {
      const imports = importsOf(path.join(ROOT, 'src/upgrade', f));
      expect(imports.filter((i) => /^node:(fs|child_process|net|http|https|os)/.test(i)), f).toEqual([]);
    }
  });

  it('only default-ports.ts starts a process, and the upgrade code never names a network or history-changing git command', () => {
    for (const f of mine()) {
      const text = code(f);
      if (!f.endsWith('default-ports.ts')) expect(importsOf(f).includes('node:child_process'), rel(f)).toBe(false);
      for (const word of ['push', 'pull', 'fetch', 'merge', 'rebase', 'reset', 'checkout', 'clone', 'remote']) {
        expect(new RegExp(`['"\`]${word}['"\`]`).test(text), `${rel(f)} names git ${word}`).toBe(false);
      }
      expect(/\bfetch\s*\(|node:(net|http|https|dns)|XMLHttpRequest|WebSocket/.test(text), `${rel(f)} uses the network`).toBe(false);
    }
  });

  it('src/recipes and src/detect do not depend on upgrade (the sandbox rule stays)', () => {
    for (const dir of ['src/recipes', 'src/detect']) {
      for (const f of walk(path.join(ROOT, dir)).filter((x) => x.endsWith('.ts'))) {
        for (const i of importsOf(f)) expect(/upgrade/.test(i), `${rel(f)} imports ${i}`).toBe(false);
      }
    }
  });

  it('upgrade code lives only under the agreed names', () => {
    for (const f of mine()) expect(/^src\/(upgrade\/|commands\/upgrade\.ts$|cli\/register-upgrade\.ts$)/.test(rel(f)), rel(f)).toBe(true);
    const tests = readdirSync(path.join(ROOT, 'test')).filter((n) => n.startsWith('upgrade-'));
    expect(tests.length).toBeGreaterThan(5);
  });

  it('no short alias and no forbidden flag is spelled in the registration', () => {
    const text = readFileSync(path.join(ROOT, 'src/cli/register-upgrade.ts'), 'utf8');
    expect(/\.option\('-[a-zA-Z],/.test(text)).toBe(false);
    expect(/--force|--allow-dirty|--no-verify/.test(text.replace(/\/\*\*[\s\S]*?\*\//g, ''))).toBe(false);
  });
});
