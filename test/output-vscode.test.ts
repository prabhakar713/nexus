/** T53 part b: `--format vscode` renderers (UX design 04 section 3). Pure functions, tested with Windows paths on any OS. */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import {
  VSCODE_LINE_REGEXP, VSCODE_REGEXP_SOURCE, detectToVscode, envelopeDiagnostics, formatAll, formatDiagnostic, registerToVscode, reportToVscode,
  severityOfFinding, severityOfSite, tidyMessage, firstSentence, type DetectLike, type Diagnostic,
} from '../src/core/format-vscode.js';
import { ALL_RULES } from '../src/detect/rules.js';
import { UpgradeEnvelopeSchema } from '../src/core/upgrade-schemas.js';
import { readFileSync } from 'node:fs';
import { detectInDir } from '../src/detect/index.js';
import { writeReport } from '../src/commands/report.js';
import { makeDir } from './helpers.js';

const WIN = { projectDir: 'C:\\w\\projects\\pay ments', pathApi: path.win32 };
const POSIX = { projectDir: '/home/u/svc', pathApi: path.posix };

describe('the regexp of 04 section 3', () => {
  it('matches the six sample lines of the design, and the tasks.json form is the same pattern', () => {
    const samples = [
      'src/crypto/vault.js:57:1: error NX-R001 crypto.createCipher was removed in Node 22. Run: nexus explain NX-R001',
      'payments-api/src/plugins/loader.js:12:1: warning NX-U001 dynamic require: NEXUS cannot tell what it loads',
      'C:/w/projects/payments-api/src/a.js:3:1: info NX-R005 fs.F_OK is deprecated in Node 24',
      'C:\\w\\projects\\pay ments\\src\\a b.js:3:1: warning NX-R003 url.parse() warns in Node 24',
      '\\\\server\\share\\svc\\src\\a.js:9:1: error NX-E609 file could not be read',
      'package.json:1:1: warning NX-W306 declared Node versions disagree (lowest is used)',
    ];
    for (const s of samples) expect(VSCODE_LINE_REGEXP.test(s), s).toBe(true);
    for (const s of ['', 'error NX-R001 x', 'a.js:1: error NX-R001 x', 'a.js:1:1: fatal NX-R001 x', 'a.js:1:1: error R001 x', 'a.js:x:1: error NX-R001 x']) expect(VSCODE_LINE_REGEXP.test(s), s).toBe(false);
    expect(new RegExp(JSON.parse(JSON.stringify(VSCODE_REGEXP_SOURCE))).source).toBe(VSCODE_LINE_REGEXP.source);
    // a drive letter is not mistaken for the end of the file name
    const m = VSCODE_LINE_REGEXP.exec('C:\\w\\x.js:3:1: info NX-R005 hi')!;
    expect([m[1], m[2], m[3], m[4], m[5], m[6]]).toEqual(['C:\\w\\x.js', '3', '1', 'info', 'NX-R005', 'hi']);
  });
});

describe('severity mapping', () => {
  it('must-fix error, requires-testing warning, verify and recommended info', () => {
    expect(severityOfFinding('must-fix')).toBe('error');
    expect(severityOfFinding('requires-testing')).toBe('warning');
    expect(severityOfFinding('verify')).toBe('info');
    expect(severityOfFinding('recommended')).toBe('info');
  });
  it('a REVIEW or UNPROVEN site is a warning whatever its severity; SAFE keeps the mapping', () => {
    expect(severityOfSite('must-fix', 'REVIEW')).toBe('warning');
    expect(severityOfSite('recommended', 'UNPROVEN')).toBe('warning');
    expect(severityOfSite('must-fix', 'SAFE')).toBe('error');
    expect(severityOfSite('verify', 'SAFE')).toBe('info');
  });
});

describe('formatting a diagnostic', () => {
  const d: Diagnostic = { file: 'src/a b.js', line: 3, severity: 'warning', code: 'NX-R003', message: 'url.parse() warns in Node 24.' };
  it('a path with spaces and a drive letter, native separators, column 1, drive upper-case', () => {
    const line = formatDiagnostic(d, WIN)!;
    expect(line).toBe('C:\\w\\projects\\pay ments\\src\\a b.js:3:1: warning NX-R003 url.parse() warns in Node 24. Run: nexus explain NX-R003');
    const m = VSCODE_LINE_REGEXP.exec(line)!;
    expect(m[1]).toBe('C:\\w\\projects\\pay ments\\src\\a b.js');
    expect(formatDiagnostic(d, { projectDir: 'c:\\w\\p', pathApi: path.win32 })!.startsWith('C:\\w\\p\\src\\a b.js:3:1:')).toBe(true);
  });
  it('POSIX paths keep forward slashes; a UNC project keeps its prefix', () => {
    expect(formatDiagnostic(d, POSIX)!.startsWith('/home/u/svc/src/a b.js:3:1: warning NX-R003 ')).toBe(true);
    const unc = formatDiagnostic({ ...d, file: 'src/a.js', line: 9 }, { projectDir: '\\\\server\\share\\svc', pathApi: path.win32 })!;
    expect(unc.startsWith('\\\\server\\share\\svc\\src\\a.js:9:1: ')).toBe(true);
    expect(VSCODE_LINE_REGEXP.test(unc)).toBe(true);
  });
  it('a non-ASCII file name parses; a file-less diagnostic goes against package.json line 1', () => {
    const l = formatDiagnostic({ ...d, file: 'src/\u00fc file.js' }, POSIX)!;
    expect(VSCODE_LINE_REGEXP.exec(l)![1]).toBe('/home/u/svc/src/\u00fc file.js');
    const p = formatDiagnostic({ severity: 'error', code: 'NX-E405', message: 'A dependency does not allow the target Node' }, WIN)!;
    expect(p.startsWith('C:\\w\\projects\\pay ments\\package.json:1:1: error NX-E405 ')).toBe(true);
  });
  it('a file name that would split the line is skipped and reported as NX-W310 on stderr', () => {
    const out = formatAll([{ ...d, file: 'src/a:12:3: b.js' }, d], POSIX);
    expect(out.lines).toHaveLength(1);
    expect(out.warnings).toHaveLength(1);
    expect(out.warnings[0]).toContain('NX-W310');
  });
  it('the message is one ASCII line of at most 200 characters; the hint only when shorter than 150', () => {
    const long = tidyMessage('x'.repeat(400), 'NX-R001');
    expect(long.length).toBe(200);
    expect(long.endsWith('...')).toBe(true);
    expect(tidyMessage('short one', 'NX-R001')).toBe('short one Run: nexus explain NX-R001');
    expect(tidyMessage('y'.repeat(150), 'NX-R001')).toBe('y'.repeat(150));
    const messy = tidyMessage('two\nlines \u2014 and \u00e9\ttabs', 'NX-R001');
    expect(messy).toMatch(/^[\x20-\x7e]+$/);
    expect(messy).not.toMatch(/\n/);
    expect(tidyMessage('', 'NX-R001')).toContain('nexus explain NX-R001');
    expect(firstSentence('One thing. Another thing.')).toBe('One thing.');
  });
});

describe('detect and report renderers', () => {
  const rule = ALL_RULES.find((r) => r.id === 'NX-R001')!;
  const detect: DetectLike = {
    findings: [
      { file: 'src/crypto/vault.js', line: 57, ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', message: rule.message },
      { file: 'src/a.js', line: 3, ruleId: 'NX-R005', severity: 'recommended', confidence: 'SAFE', message: 'fs.F_OK/R_OK/W_OK/X_OK are deprecated in Node 24. Use fs.constants.F_OK etc.' },
      { file: 'src/r.js', line: 4, ruleId: 'NX-R012', severity: 'requires-testing', confidence: 'REVIEW', message: 'Buffer() is deprecated.' },
    ],
    unproven: [{ file: 'src/plugins/loader.js', line: 12, reason: 'dynamic-require' }],
    skipped: [{ file: 'big.js', reason: 'larger than 2 MiB' }, { file: 'link.js', reason: 'symbolic link' }],
    errors: [{ file: 'bad.js', message: 'Unexpected token SECRET_SOURCE_TEXT' }],
  };
  const out = detectToVscode(detect, WIN);
  it('one line per finding, unproven site, skipped file and error; every line matches the regexp', () => {
    expect(out.lines).toHaveLength(7);
    for (const l of out.lines) expect(VSCODE_LINE_REGEXP.test(l), l).toBe(true);
    expect(out.warnings).toEqual([]);
  });
  it('severity and code per source', () => {
    const by = Object.fromEntries(out.lines.map((l) => { const m = VSCODE_LINE_REGEXP.exec(l)!; return [m[5] + '@' + m[1].split('\\').pop(), m[4]]; }));
    expect(by['NX-R001@vault.js']).toBe('error');
    expect(by['NX-R005@a.js']).toBe('info');
    expect(by['NX-R012@r.js']).toBe('warning');
    expect(by['NX-U001@loader.js']).toBe('warning');
    expect(by['NX-U011@big.js']).toBe('warning');
    expect(by['NX-U010@link.js']).toBe('warning');
    expect(by['NX-E608@bad.js']).toBe('error');
  });
  it('no source text and no parser text: only fixed rule text and catalogue titles', () => {
    expect(out.lines.join('\n')).not.toContain('SECRET_SOURCE_TEXT');
    expect(out.lines.join('\n')).toContain('crypto.createCipher/createDecipher were removed in Node 22.');
  });
  it('output is deterministic (sorted by file, line, code)', () => {
    const shuffled = { ...detect, findings: [...detect.findings].reverse() };
    expect(detectToVscode(shuffled, WIN).lines).toEqual(out.lines);
  });
  it('an empty report gives no lines', () => {
    expect(detectToVscode({ findings: [] }, WIN)).toEqual({ lines: [], warnings: [] });
  });
  it('report registers: location is file:line, rule text from ALL_RULES, REVIEW is a warning', () => {
    const reg = registerToVscode([
      { ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', location: 'src/crypto/vault.js:57' },
      { ruleId: 'NX-R012', severity: 'must-fix', confidence: 'UNPROVEN', location: 'src/a b.js:8' },
    ], WIN);
    expect(reg.lines).toHaveLength(2);
    expect(reg.lines[0]).toContain('src\\a b.js:8:1: warning NX-R012 ');
    expect(reg.lines[1]).toContain(':57:1: error NX-R001 crypto.createCipher/createDecipher were removed in Node 22.');
    const viaReport = reportToVscode({ detect }, WIN);
    expect(viaReport.lines).toEqual(out.lines);
  });
  it('every real rule id yields a matching line', () => {
    const lines = registerToVscode(ALL_RULES.map((r) => ({ ruleId: r.id, severity: r.severity, confidence: r.confidence, location: 'src/x.js:1' })), POSIX).lines;
    expect(lines).toHaveLength(ALL_RULES.length);
    for (const l of lines) expect(VSCODE_LINE_REGEXP.test(l), l).toBe(true);
  });
});

describe('upgrade envelope diagnostics', () => {
  it('a refusal and a blocking dependency land on package.json line 1 as errors; open items map by kind', () => {
    const env = UpgradeEnvelopeSchema.parse(JSON.parse(readFileSync(path.join(import.meta.dirname, 'ux-fixtures', 'example-envelope.json'), 'utf8')));
    const diags = envelopeDiagnostics({
      errors: [{ code: 'NX-E405', title: 'A dependency does not allow the target Node', file: null, line: null }],
      openItems: env.openItems,
    });
    const out = formatAll(diags, POSIX);
    expect(out.lines.length).toBeGreaterThan(1);
    for (const l of out.lines) expect(VSCODE_LINE_REGEXP.test(l), l).toBe(true);
    expect(out.lines.some((l) => l.startsWith('/home/u/svc/package.json:1:1: error NX-E405 '))).toBe(true);
  });
});

describe('wiring: the real DetectReport and MigrationReport satisfy the renderers (this is the exact call the integrator adds)', () => {
  it('detect --format vscode on a real folder: every line matches the regexp and points at an absolute file', async () => {
    const dir = makeDir({ 'package.json': '{"name":"x"}', 'src/a b.js': "const c = require('crypto'); c.createCipher('SEEDED-SECRET-ARG','b');\n" });
    const report = await detectInDir(dir);
    const out = detectToVscode(report, { projectDir: path.resolve(dir) });
    expect(out.lines.length).toBeGreaterThan(0);
    for (const l of out.lines) {
      expect(VSCODE_LINE_REGEXP.test(l), l).toBe(true);
      expect(l.startsWith(path.resolve(dir) + path.sep)).toBe(true);
    }
    expect(out.lines.join('\n')).toContain('a b.js:1:1: ');
    expect(out.lines.join('\n')).not.toContain('SEEDED-SECRET-ARG');
  });
  it('report --format vscode from a real writeReport result', async () => {
    const dir = makeDir({ 'package.json': '{"name":"x"}', 'src/a.js': "const c = require('crypto'); c.createCipher('a','b');\n" });
    const evid = makeDir({});
    const report = await writeReport(dir, 20, 24, path.join(evid, 'out'), 'json');
    const out = reportToVscode(report, { projectDir: path.resolve(dir) });
    expect(out.lines.length).toBeGreaterThan(0);
    for (const l of out.lines) expect(VSCODE_LINE_REGEXP.test(l), l).toBe(true);
    const viaRegister = registerToVscode(report.register, { projectDir: path.resolve(dir) });
    expect(viaRegister.lines.length).toBe(out.lines.length);
  });
});
