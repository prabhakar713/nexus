/**
 * T49: error catalogue (UX design 03 section 8, 08 section 9). Codes are unique and well-formed, texts hold no URL, token or environment value,
 * the exit class of a provokable entry equals a real run, and every thrown literal of the EXISTING command files is matched by an entry.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE, CODE_PATTERN, UNPROVEN_REASONS, NexusRefusal, describe as describeLegacy, entryFor, formatErrorBlock, formatRefusal, unprovenCodeOf } from '../src/core/error-catalogue.js';
import { assertSafeToWrite } from '../src/core/git.js';
import { getRecipe } from '../src/recipes/index.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir, makeRepo } from './helpers.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/**
 * The documented list of EXISTING command files whose thrown literals MUST be matched by a catalogue entry (a failure here fails the suite).
 * The integrator extends this list when a file gets a code (T41). Literals in any other file under src/ are reported as a printed table only.
 */
export const LEGACY_FILES = [
  'cli/index.ts',
  'commands/bump-runtime.ts', 'commands/migrate.ts', 'commands/report.ts', 'commands/study.ts', 'commands/validate.ts',
  'core/apply.ts', 'core/audit.ts', 'core/config.ts', 'core/dependency-compat.ts', 'core/diff.ts', 'core/edit.ts', 'core/git.ts',
  'core/lockfile.ts', 'core/plan.ts', 'core/runner.ts', 'core/safe-write.ts',
  'detect/extra.ts', 'kb/index.ts', 'recipes/index.ts',
];

interface Literal { file: string; line: number; text: string }

/** Parse a quoted or template literal starting at s[i]. Returns the text with `${...}` replaced by `1`, and the end index. */
function parseLiteral(s: string, i: number): { text: string; end: number } | null {
  const q = s[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  let out = '';
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { out += s[j + 1] ?? ''; j += 2; continue; }
    if (q === '`' && c === '$' && s[j + 1] === '{') {
      let depth = 1;
      j += 2;
      while (j < s.length && depth > 0) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
      out += '1';
      continue;
    }
    if (c === q) return { text: out, end: j + 1 };
    out += c;
    j++;
  }
  return null;
}

/** Every `new Error(<literal>` and `refuse(<literal>` in the text. A call whose first argument is not a literal is not collected. */
export function thrownLiterals(file: string, text: string): Literal[] {
  const out: Literal[] = [];
  const re = /(new Error\(|\brefuse\()\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const lit = parseLiteral(text, m.index + m[0].length);
    if (!lit) continue;
    out.push({ file, line: text.slice(0, m.index).split('\n').length, text: lit.text });
  }
  return out;
}

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (n.endsWith('.ts')) out.push(p);
  }
  return out;
}

const SEED = 'FAKE_ENV_VALUE_DO_NOT_LEAK_7F3A9C';

describe('error catalogue (T49)', () => {
  const saved = process.env.NEXUS_T49_SEED;
  afterEach(() => { if (saved === undefined) delete process.env.NEXUS_T49_SEED; else process.env.NEXUS_T49_SEED = saved; });

  it('codes are unique and well-formed', () => {
    const codes = CATALOGUE.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(CODE_PATTERN);
    const u = UNPROVEN_REASONS.map((x) => x.code);
    expect(new Set(u).size).toBe(u.length);
    for (const c of u) expect(c).toMatch(/^NX-U\d{3}$/);
    expect(CATALOGUE.length).toBeGreaterThanOrEqual(100);
  });

  it('every code of design 03 sections 4 and 6 and doctor 02 exists', () => {
    const required = [
      'E101', 'E102', 'E103', 'E104', 'E105', 'E106', 'E107', 'E108', 'E109', 'E110', 'E111', 'E112', 'E113', 'E114', 'E115', 'E116', 'E117', 'E120',
      'E201', 'E202', 'E203', 'E204', 'E205', 'E206', 'E207', 'E301', 'E302', 'E303', 'E304', 'I301', 'E401', 'E402', 'E405', 'E406', 'E407', 'E408', 'E409',
      'E501', 'E502', 'E503', 'E504', 'E505', 'E506', 'E507', 'E508', 'E509', 'E510', 'E511', 'E512', 'E520', 'E521', 'W520',
      'E601', 'E602', 'E603', 'E604', 'E605', 'E608', 'E609', 'E701', 'E702', 'E706', 'E801', 'E802', 'E803', 'E804', 'E805', 'E806', 'E807', 'E808', 'E900',
      'W101', 'W102', 'W103', 'W104', 'W105', 'W106', 'W107', 'W108', 'W109', 'W110', 'W111', 'W112', 'W113', 'W114', 'W204', 'W304', 'W305', 'W306', 'W307', 'W308', 'W309', 'W310',
      'W312', 'W401', 'W402', 'W403', 'W404', 'W405', 'W410', 'W411', 'W501', 'W502', 'W701', 'W702', 'W703',
    ];
    for (const r of required) expect(entryFor('NX-' + r), r).toBeDefined();
    expect(UNPROVEN_REASONS.map((x) => x.code)).toEqual(['NX-U001', 'NX-U002', 'NX-U003', 'NX-U004', 'NX-U005', 'NX-U006', 'NX-U007', 'NX-U010', 'NX-U011', 'NX-U012']);
    expect(unprovenCodeOf('dynamic-require')).toBe('NX-U001');
    expect(unprovenCodeOf('larger than 2 MiB')).toBe('NX-U011');
  });

  it('entries are complete, ASCII, and short enough to print', () => {
    for (const c of CATALOGUE) {
      for (const f of [c.title, c.why, c.fix] as const) {
        expect(f.length, c.code).toBeGreaterThan(3);
        expect(f, c.code).toMatch(/^[\x20-\x7e]+$/);
      }
      expect(c.title.split(/\s+/).length, `${c.code} title`).toBeLessThanOrEqual(12);
      expect(c.fix.length, `${c.code} fix`).toBeLessThanOrEqual(80);
      expect(c.commands.length, c.code).toBeGreaterThan(0);
      expect([0, 1, 2]).toContain(c.exit);
      if (c.code.startsWith('NX-E')) expect(c.exit, c.code).toBeGreaterThan(0);
      if (c.code.startsWith('NX-W') && c.code !== 'NX-W520') expect(c.exit, c.code).toBe(0);
    }
  });

  it('no message contains ://, _authToken or a seeded environment value', () => {
    process.env.NEXUS_T49_SEED = SEED;
    const texts: string[] = [];
    for (const c of CATALOGUE) texts.push(c.title, c.why, c.fix, c.more ?? '', formatRefusal(c.code), new NexusRefusal(c.code).message, ...formatErrorBlock(c.code));
    for (const u of UNPROVEN_REASONS) texts.push(u.title, u.why, u.fix);
    const all = texts.join('\n');
    expect(all).not.toContain('://');
    expect(all).not.toContain('_authToken');
    expect(all).not.toContain(SEED);
    expect(all).not.toMatch(/Bearer\s|BEGIN [A-Z ]*KEY|password\s*=/i);
  });

  it('formatRefusal keeps the one-sentence-plus-Next shape and the stable NexusRefusal contract', () => {
    expect(formatRefusal('NX-E204')).toBe(`NX-E204: You have uncommitted changes.\nNext: ${entryFor('NX-E204')!.fix}`);
    const r = new NexusRefusal('NX-E110', 'custom sentence');
    expect(r.code).toBe('NX-E110');
    expect(r.message.split('\n')[0]).toBe('NX-E110: custom sentence.');
    expect(r.next).toBe(entryFor('NX-E110')!.fix);
    expect(formatErrorBlock('NX-E204')).toEqual([
      '  NX-E204  You have uncommitted changes', `  Why:     ${entryFor('NX-E204')!.why}`, `  Fix:     ${entryFor('NX-E204')!.fix}`, '  More:    nexus explain NX-E204',
    ]);
    expect(formatErrorBlock('NX-X999')).toEqual([]);
  });

  describe('exit class equals a provoked run (provokable entries)', () => {
    it('git: dirty tree (E204) and not a repository (E201) through assertSafeToWrite', () => {
      const dirty = makeRepo({ 'a.txt': 'x\n' });
      writeFileSync(path.join(dirty, 'a.txt'), 'changed\n');
      let msg = '';
      try { assertSafeToWrite(dirty, false); } catch (e) { msg = (e as Error).message; }
      expect(describeLegacy(msg)?.code).toBe('NX-E204');
      const plain = makeDir({ 'a.txt': 'x\n' });
      try { assertSafeToWrite(plain, false); } catch (e) { msg = (e as Error).message; }
      expect(describeLegacy(msg)?.code).toBe('NX-E201');
    });
    it('unknown recipe (E507)', () => {
      let msg = '';
      try { getRecipe('nexus.nope'); } catch (e) { msg = (e as Error).message; }
      expect(describeLegacy(msg)?.code).toBe('NX-E507');
    });
    it('CLI runs: each exits with the catalogue exit class and prints a line the catalogue recognises', async () => {
      const cli = (...a: string[]) => capture(() => main(['node', 'nexus', ...a]));
      const d = makeDir({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
      const cases: Array<{ args: string[]; code: string }> = [
        { args: ['detect', d, '--fail-on', 'bogus'], code: 'NX-E110' },
        { args: ['plan'], code: 'NX-E111' },
        { args: ['plan', '--project', d, '--from', '14'], code: 'NX-E111' },
        { args: ['run', d, '--recipe', 'nexus.util-is-array', '--check', '--write'], code: 'NX-E111' },
        { args: ['run', d, '--recipe', 'nexus.nope'], code: 'NX-E507' },
        { args: ['deps', d, '--target', '24'], code: 'NX-E401' },
        { args: ['validate', d, '--node', 'x'], code: 'NX-E110' },
        { args: ['validate', d, '--node', '18', '--provider', 'bogus'], code: 'NX-E110' },
      ];
      for (const c of cases) {
        const r = await cli(...c.args);
        const en = entryFor(c.code)!;
        expect(r.code, c.args.join(' ')).toBe(en.exit);
        const line = r.err.split('\n').find((l) => l.startsWith('nexus: '))!.slice('nexus: '.length);
        expect(describeLegacy(line)?.code, `${c.args.join(' ')} -> ${line}`).toBe(c.code);
      }
    });
  });

  describe('every thrown literal in the existing command files is matched by an entry', () => {
    const literals: Literal[] = [];
    for (const f of listTs(SRC)) {
      const rel = path.relative(SRC, f).split(path.sep).join('/');
      if (rel === 'core/error-catalogue.ts') continue;
      literals.push(...thrownLiterals(rel, readFileSync(f, 'utf8')));
    }
    const unmatched = literals.filter((l) => describeLegacy(l.text) === undefined);

    it('the scanner finds the literals it should (self-check of the scan)', () => {
      const t = "throw new Error('a b'); refuse(`x ${y.z} w`); const refuse = (m) => 1; throw new Error(m);";
      expect(thrownLiterals('f', t).map((l) => l.text)).toEqual(['a b', 'x 1 w']);
      expect(literals.length).toBeGreaterThan(40);
    });

    it('files on the documented list have no unmatched literal', () => {
      const bad = unmatched.filter((l) => LEGACY_FILES.includes(l.file));
      expect(bad.map((l) => `${l.file}:${l.line}: ${l.text}`)).toEqual([]);
      // every listed file exists, so the list cannot rot silently
      for (const f of LEGACY_FILES) expect(() => statSync(path.join(SRC, f)), f).not.toThrow();
    });

    it('literals in other files are reported as a table (information for the integrator, not a failure)', () => {
      const other = unmatched.filter((l) => !LEGACY_FILES.includes(l.file));
      if (other.length > 0) {
        // eslint-disable-next-line no-console
        console.log('Unmatched thrown literals outside LEGACY_FILES (add a catalogue entry, or add the file to the list):\n' +
          other.map((l) => `  ${l.file}:${l.line}  ${l.text.slice(0, 90)}`).join('\n'));
      }
      expect(Array.isArray(other)).toBe(true);
    });
  });
});
