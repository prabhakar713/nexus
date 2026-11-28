import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyseText } from '../src/detect/index.js';
import { ruleById } from '../src/detect/rules.js';
import { scanProject } from '../src/scanner/index.js';
import { allCaseFiles, loadCaseFile } from './catalogue-cases.js';

/**
 * T38: the 17 EXISTS DETECT case files (the catalogue says the engine already answers them). For each: the case input produces exactly the
 * listed findings (rule, line, severity, confidence) and every lookalike produces NO finding of any rule, except where a lookalike is a
 * different true positive (listed in ALSO). Where the engine missed a case, T38 added the rule or corrected the case; both are marked below
 * and in test/catalogue/CASE-CORRECTIONS.md.
 *
 * The case files label every detect site "REVIEW" (or UNPROVEN): "reported, never rewritten". The engine's finding confidence is the BINDING
 * proof (SAFE: the receiver is proven to be the Node.js module; REVIEW: proven by a weaker route or an inventory rule), so a proven
 * `util.log` is reported as SAFE. Neither is UNPROVEN, and neither is ever written: a detect rule has no rewrite.
 */
interface Expect { rule: string; line: number; confidence: 'SAFE' | 'REVIEW' }
/** `also`: rule ids that fire on the case input (key 'case') or on a named lookalike, and are correct. */
interface Row { id: string; found: Expect[]; also?: Record<string, string[]>; t38?: string }

const ROWS: Row[] = [
  { id: 'nexus.detect.async-context', found: [{ rule: 'NX-R036', line: 1, confidence: 'SAFE' }] },
  { id: 'nexus.detect.crypto-misc-removed', found: [{ rule: 'NX-R024', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.exit-and-multipleresolves', found: [{ rule: 'NX-R037', line: 1, confidence: 'REVIEW' }], t38: 'case input corrected: process.exit(\'1\') is valid (DEP0164)' },
  { id: 'nexus.detect.fs-exists-and-misc', found: [{ rule: 'NX-R060', line: 2, confidence: 'REVIEW' }], t38: 'engine gap filled by NX-R060 (Buffer#slice, DEP0158)' },
  { id: 'nexus.detect.internal-modules', found: [{ rule: 'NX-R027', line: 1, confidence: 'REVIEW' }] },
  { id: 'nexus.detect.module-register-loaders', found: [{ rule: 'NX-R048', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.process-binding', found: [{ rule: 'NX-R013', line: 1, confidence: 'REVIEW' }] },
  { id: 'nexus.detect.spawn-shell-args', found: [{ rule: 'NX-R015', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.timers-enroll', found: [{ rule: 'NX-R022', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.tls-createsecurepair', found: [{ rule: 'NX-R002', line: 2, confidence: 'SAFE' }] },
  {
    id: 'nexus.detect.tls-options',
    found: [{ rule: 'NX-R042', line: 2, confidence: 'REVIEW' }],
    // The case input is also an https.request without an agent, which NX-R049 (T38) reports as UNPROVEN: a correct second finding.
    also: { case: ['NX-R049'], 'plain options': ['NX-R049'] },
    t38: 'engine gap filled by the NX-R042 secureProtocol supplement',
  },
  { id: 'nexus.detect.tls-parsecertstring', found: [{ rule: 'NX-R020', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.util-log', found: [{ rule: 'NX-R008', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.weak-crypto-openssl3', found: [{ rule: 'NX-R035', line: 2, confidence: 'SAFE' }] },
  { id: 'nexus.detect.zlib-bytesread', found: [{ rule: 'NX-R019', line: 3, confidence: 'REVIEW' }] },
];
const SCANNER_ROWS = ['nexus.detect.ci-and-runtime-selectors', 'nexus.detect.native-addons-and-deps'];

/** Every finding of every rule for one text. */
const everything = (file: string, text: string) => analyseText(file, text).findings.map((f) => ({ rule: f.ruleId, line: f.line, confidence: f.confidence, severity: f.severity }));

describe('T38 EXISTS DETECT case files: the file list', () => {
  it('17 EXISTS files: 15 answered by detect rules (listed here) and 2 answered by the project scanner', () => {
    const exists = allCaseFiles().filter((c) => c.recipeId.startsWith('nexus.detect.') && c.status === 'EXISTS').map((c) => c.recipeId).sort();
    expect(exists).toHaveLength(17);
    expect(exists).toEqual([...ROWS.map((r) => r.id), ...SCANNER_ROWS].sort());
  });
});

describe.each(ROWS.map((r) => [r.id, r] as const))('T38 EXISTS %s', (id, row) => {
  const cf = loadCaseFile(id);
  const k = cf.cases[0]!;
  it('the case input produces the listed findings and nothing else, with the rule severity', () => {
    const got = everything(k.file, k.input);
    const extra = row.also?.case ?? [];
    const mine = got.filter((g) => row.found.some((f) => f.rule === g.rule));
    expect(mine.map((g) => `${g.rule}@${g.line}:${g.confidence}`).sort()).toEqual(row.found.map((f) => `${f.rule}@${f.line}:${f.confidence}`).sort());
    for (const g of mine) expect(g.severity, g.rule).toBe(ruleById(g.rule)!.severity);
    const others = got.filter((g) => !row.found.some((f) => f.rule === g.rule));
    expect(others.map((g) => g.rule).sort(), 'no other rule fires on the case input except the listed one').toEqual([...extra].sort());
  });
  it('the case label (REVIEW) is a report-only site: the engine confidence is SAFE or REVIEW, never UNPROVEN, and no rewrite exists', () => {
    expect(k.kind).toBe('detect');
    expect(k.sites?.map((s) => s.confidence)).toEqual(['REVIEW']);
    for (const f of row.found) expect(['SAFE', 'REVIEW']).toContain(f.confidence);
  });
  it.each((cf.lookalikes ?? []).map((l) => [l.name, l] as const))('lookalike "%s" produces no finding of the rule', (_n, l) => {
    const got = everything(l.file, l.source);
    const allowed = row.also?.[l.name] ?? [];
    expect(got.filter((g) => row.found.some((f) => f.rule === g.rule))).toEqual([]);
    expect(got.map((g) => g.rule).sort(), `${l.name}: nothing else either`).toEqual([...allowed].sort());
  });
  if (row.t38) it(`T38 note: ${row.t38}`, () => { expect(row.t38!.length).toBeGreaterThan(10); });
});

describe('T38 EXISTS: the exit-code case (DEP0164) was wrong and is corrected', () => {
  // Official text (research/capability-design/_work/deprecations.json, DEP0164): "Values other than undefined, null, integer numbers, and
  // integer strings (e.g., '1') are deprecated as value for the code parameter in process.exit()". The case input process.exit('1') is VALID.
  it("process.exit('1') is an integer string and is not reported; process.exit('abc') is", () => {
    expect(everything('a.js', "process.exit('1');\n").filter((f) => f.rule === 'NX-R037')).toEqual([]);
    expect(everything('a.js', "process.exit('abc');\n").filter((f) => f.rule === 'NX-R037')).toHaveLength(1);
  });
  it('the title also promises process.on("multipleResolves"): NX-R026 reports it, and another event name is not reported', () => {
    expect(everything('a.js', "process.on('multipleResolves', () => {});\n").map((f) => f.rule)).toEqual(['NX-R026']);
    expect(everything('a.js', "process.on('exit', () => {});\n")).toEqual([]);
  });
});

describe('T38 EXISTS: engine gaps that T38 filled', () => {
  it('NX-R060: Buffer#slice on a proven Buffer is reported, Array#slice is not; fs.exists is reported', () => {
    expect(everything('a.js', "const b = Buffer.from('abc');\nconst s = b.slice(1);\n").map((f) => f.rule)).toEqual(['NX-R060']);
    expect(everything('a.js', 'const a = [1, 2, 3];\nconst s = a.slice(1);\n')).toEqual([]);
    expect(everything('a.js', "const fs = require('fs');\nfs.exists(p, cb);\n").map((f) => f.rule)).toEqual(['NX-R060']);
  });
  it('NX-R042 supplement: a legacy secureProtocol is reported with the secureProtocol message; before T38 NX-R042 read only the minimum-version options', () => {
    const f = analyseText('a.js', "const https = require('https');\nhttps.request({ host: 'a', secureProtocol: 'TLSv1_method' });\n").findings.find((x) => x.ruleId === 'NX-R042')!;
    expect(f.message).toContain('secureProtocol');
    expect(f.line).toBe(2);
  });
});

describe('T38 EXISTS: the two cases the project scanner answers (not a detect rule)', () => {
  const run = async (file: string, text: string) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 't38-exists-'));
    try {
      writeFileSync(path.join(dir, file), text);
      const report = await scanProject(dir);
      return { report, after: readFileSync(path.join(dir, file), 'utf8') };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  it('ci-and-runtime-selectors: a Jenkinsfile that selects NodeJS-18 is listed under ci with the selector, and the file is not rewritten', async () => {
    const cf = loadCaseFile('nexus.detect.ci-and-runtime-selectors');
    const { report, after } = await run('Jenkinsfile', cf.cases[0]!.input);
    expect(report.ci).toEqual([{ file: 'Jenkinsfile', kind: 'jenkins', versions: ['NodeJS-18'] }]);
    expect(after).toBe(cf.cases[0]!.input);
    const look = await run('Jenkinsfile', cf.lookalikes![0]!.source);
    expect(look.report.ci).toEqual([{ file: 'Jenkinsfile', kind: 'jenkins', versions: [] }]);
  });
  it('native-addons-and-deps: node-sass is a native hint (a lead, not proof); sass is not', async () => {
    const cf = loadCaseFile('nexus.detect.native-addons-and-deps');
    expect((await run('package.json', cf.cases[0]!.input)).report.nativeHints).toEqual(['node-sass']);
    expect((await run('package.json', cf.lookalikes![0]!.source)).report.nativeHints).toEqual([]);
  });
});
