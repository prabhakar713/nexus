import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildReport, findingRows, renderCsv, renderJsonl, FINDINGS_COLUMNS } from '../src/commands/report.js';
import { studyEvidence } from '../src/commands/study.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const SECRET = 'sk_live_FAKE_SECRET_555444';
const SRC_A = `const crypto = require('crypto');\nconst key = '${SECRET}';\ncrypto.createCipher('aes-256-cbc', key);\nnew Buffer(4);\n`;
const SRC_B = `const url = require('url');\nurl.parse('http://x.test/?t=${SECRET}');\nconst m = require(process.argv[2]);\n`;
const cli = (...args: string[]) => capture(() => main(['node', 'nexus', ...args]));
const evidence = () => mkdtempSync(path.join(tmpdir(), 'ev-'));
const readAll = (dir: string): string => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(path.join(e.parentPath, e.name), 'utf8')).join('\n');

describe('report --format jsonl and csv (T25)', () => {
  it('the default format is unchanged: report.json and report.md, and no table files', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A });
    const out = evidence();
    const r = await cli('report', d, '--from', '18', '--to', '24', '--out', out);
    expect(r.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual(['report.json', 'report.md']);
    expect(JSON.parse(r.out).register.length).toBeGreaterThan(0);
  });
  it('jsonl writes findings.jsonl with exactly the fixed columns, in order, one object per line', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A });
    const out = evidence();
    const r = await cli('report', d, '--from', '18', '--to', '24', '--out', out, '--format', 'jsonl');
    expect(r.code).toBe(0);
    expect(readdirSync(out)).toEqual(['findings.jsonl']);
    const lines = readFileSync(path.join(out, 'findings.jsonl'), 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(Object.keys(JSON.parse(l))).toEqual([...FINDINGS_COLUMNS]);
    const rows = lines.map((l) => JSON.parse(l));
    expect(rows[0]).toEqual({ id: 'MIG-001', kbId: 'KB-007', ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', file: 'a.js', line: 3, status: 'open' });
    expect(rows[1]).toMatchObject({ id: 'MIG-002', ruleId: 'NX-R012', confidence: 'REVIEW', line: 4 });
    expect(JSON.parse(r.out)).toMatchObject({ format: 'jsonl', rows: 2, verdict: 'FINDINGS' });
  });
  it('csv writes findings.csv with a header row of the fixed columns', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A });
    const out = evidence();
    await cli('report', d, '--from', '18', '--to', '24', '--out', out, '--format', 'csv');
    expect(readdirSync(out)).toEqual(['findings.csv']);
    const lines = readFileSync(path.join(out, 'findings.csv'), 'utf8').split('\r\n');
    expect(lines[0]).toBe('id,kbId,ruleId,severity,confidence,file,line,status');
    expect(lines[1]).toBe('MIG-001,KB-007,NX-R001,must-fix,SAFE,a.js,3,open');
    expect(lines.at(-1)).toBe('');
  });
  it('an empty result still writes the header (csv) or an empty file (jsonl)', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': 'const a = 1;\n' });
    const out = evidence();
    await cli('report', d, '--from', '18', '--to', '24', '--out', out, '--format', 'csv');
    expect(readFileSync(path.join(out, 'findings.csv'), 'utf8')).toBe('id,kbId,ruleId,severity,confidence,file,line,status\r\n');
    const out2 = evidence();
    await cli('report', d, '--from', '18', '--to', '24', '--out', out2, '--format', 'jsonl');
    expect(readFileSync(path.join(out2, 'findings.jsonl'), 'utf8')).toBe('');
  });
  it('a seeded fake secret is absent from every output of every format, and from the printed result', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A, 'b.js': SRC_B });
    for (const format of ['json', 'jsonl', 'csv']) {
      const out = evidence();
      const r = await cli('report', d, '--from', '18', '--to', '24', '--out', out, '--format', format);
      expect(r.out, format).not.toContain(SECRET);
      expect(r.err, format).not.toContain(SECRET);
      expect(readAll(out), format).not.toContain(SECRET);
      expect(readAll(out), format).not.toContain('aes-256-cbc');
    }
  });
  it('csv quoting: a comma, a quote or a newline in a path is quoted, and a formula start is neutralised', () => {
    const report = { register: [
      { id: 'MIG-001', kbId: null, ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', location: 'a,b "c".js:7', status: 'open' },
      { id: 'MIG-002', kbId: null, ruleId: 'NX-R001', severity: 'must-fix', confidence: 'SAFE', location: '=cmd|x.js:1', status: 'open' },
    ] } as unknown as Parameters<typeof findingRows>[0];
    const csv = renderCsv(findingRows(report));
    expect(csv).toContain('MIG-001,,NX-R001,must-fix,SAFE,"a,b ""c"".js",7,open');
    expect(csv).toContain("MIG-002,,NX-R001,must-fix,SAFE,'=cmd|x.js,1,open");
    expect(renderJsonl(findingRows(report)).split('\n')[0]).toContain('"kbId":null');
  });
  it('an evidence directory inside the project is refused', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A });
    const r = await cli('report', d, '--from', '18', '--to', '24', '--out', path.join(d, 'ev'), '--format', 'csv');
    expect(r.code).toBe(2);
  });
  it('buildReport rows come from the register in order', async () => {
    const d = makeDir({ 'package.json': '{}\n', 'a.js': SRC_A });
    const rows = findingRows(await buildReport(d, 18, 24));
    expect(rows.map((r) => r.id)).toEqual(['MIG-001', 'MIG-002']);
  });
});

describe('nexus study (T25)', () => {
  async function folder(): Promise<string> {
    const root = evidence();
    const svc = async (name: string, files: Record<string, string>, format: string) => {
      const d = makeDir({ 'package.json': '{}\n', ...files });
      await cli('report', d, '--from', '18', '--to', '24', '--out', path.join(root, name), '--format', format);
    };
    await svc('svc-a', { 'a.js': SRC_A }, 'jsonl');
    await svc('svc-b', { 'b.js': SRC_B }, 'jsonl');
    await svc('svc-c', { 'c.js': 'const c = 1;\n' }, 'jsonl');
    return root;
  }
  it('aggregates counts by rule, severity and confidence across services', async () => {
    const root = await folder();
    const s = studyEvidence(root);
    expect(s.services.map((x) => [x.service, x.findings])).toEqual([['svc-a', 2], ['svc-b', 1], ['svc-c', 0]]);
    expect(s.totals).toEqual({ services: 3, findings: 3 });
    expect(s.byRule).toEqual({ 'NX-R001': 1, 'NX-R003': 1, 'NX-R012': 1 });
    expect(s.bySeverity).toEqual({ 'must-fix': 1, 'requires-testing': 2 });
    expect(s.byConfidence).toEqual({ REVIEW: 1, SAFE: 2 });
    expect(s.files.every((f) => f.status === 'ok')).toBe(true);
  });
  it('the CLI prints it, exits 0, and the output carries no file path, line or secret', async () => {
    const root = await folder();
    const r = await cli('study', root);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(SECRET);
    expect(r.out).not.toMatch(/a\.js|b\.js|c\.js/);
    expect(JSON.parse(r.out).totals.findings).toBe(3);
  });
  it('reads report.json (from migrate-all) when there is no findings.jsonl, and reports the verdict', async () => {
    const root = evidence();
    const d = makeDir({ 'package.json': '{}\n', 'b.js': SRC_B });
    await cli('report', d, '--from', '18', '--to', '24', '--out', path.join(root, 'svc'));
    const s = studyEvidence(root);
    expect(s.services).toEqual([{ service: 'svc', source: 'report.json', findings: 1, verdict: 'FINDINGS' }]);
    expect(s.byConfidence).toEqual({ SAFE: 1 });
  });
  it('a service with no evidence is skipped; an invalid row is an error and the CLI exits 2', async () => {
    const root = await folder();
    mkdirSync(path.join(root, 'empty'));
    writeFileSync(path.join(root, 'svc-c', 'findings.jsonl'), '{"id":"x","extra":1}\n');
    const r = await cli('study', root);
    expect(r.code).toBe(2);
    const files = JSON.parse(r.out).files as Array<{ file: string; status: string }>;
    expect(files.find((f) => f.file === 'empty')!.status).toBe('skipped');
    expect(files.find((f) => f.file === 'svc-c')!.status).toBe('error');
    expect(files.find((f) => f.file === 'svc-a')!.status).toBe('ok');
  });
  it('a missing evidence root exits 2', async () => {
    expect((await cli('study', path.join(evidence(), 'nope'))).code).toBe(2);
  });
});
