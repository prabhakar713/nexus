import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyseText, detectInConfigText, detectInDir, type Finding } from '../src/detect/index.js';
import { ALL_RULES, ruleById } from '../src/detect/rules.js';
import { scanProject } from '../src/scanner/index.js';
import { allCaseFiles, type CaseFile } from './catalogue-cases.js';
import type { Confidence } from '../src/core/confidence.js';

/**
 * T38: all 28 DETECT case files of the capability catalogue (11 NEW, 17 EXISTS), run against the engine.
 *
 * Each file names the rule(s) that answer it. A case input must produce at least one finding of those rules, and a lookalike none of them.
 * Findings from OTHER rules on the same text are not compared here (the lookalike of tls-options is an https.request without an agent, which
 * NX-R049 reports correctly); test/t38-existing-cases.test.ts is stricter for the 17 EXISTS files.
 * `confidence` is what the engine reports: the case files' REVIEW and UNPROVEN labels are recorded in test/catalogue/CASE-CORRECTIONS.md.
 */
type Via = 'source' | 'config' | 'scanner-ci' | 'scanner-native';
interface Answer { via: Via; rules: string[]; confidence?: Confidence }

const ANSWERS: Record<string, Answer> = {
  // ---- NEW (T38 rules) ----
  'nexus.detect.http-global-agent-keepalive': { via: 'source', rules: ['NX-R049'], confidence: 'UNPROVEN' },
  'nexus.detect.json-parse-message-assertions': { via: 'source', rules: ['NX-R050'], confidence: 'UNPROVEN' },
  'nexus.detect.unhandled-rejections': { via: 'source', rules: ['NX-R051'], confidence: 'UNPROVEN' },
  'nexus.detect.npm-and-test-tooling': { via: 'config', rules: ['NX-R052'], confidence: 'UNPROVEN' },
  'nexus.detect.esm-specifier-resolution': { via: 'source', rules: ['NX-R053'], confidence: 'REVIEW' },
  'nexus.detect.spawn-bat-cmd-windows': { via: 'source', rules: ['NX-R054'], confidence: 'REVIEW' },
  'nexus.detect.http-server-timeouts': { via: 'source', rules: ['NX-R055'], confidence: 'UNPROVEN' },
  'nexus.detect.removed-flags-outside-scripts': { via: 'source', rules: ['NX-R056'], confidence: 'REVIEW' },
  'nexus.detect.require-esm-handling': { via: 'source', rules: ['NX-R057'], confidence: 'REVIEW' },
  'nexus.detect.node-version-gates': { via: 'source', rules: ['NX-R058'], confidence: 'REVIEW' },
  'nexus.detect.global-fetch-polyfill': { via: 'source', rules: ['NX-R059'], confidence: 'REVIEW' },
  // ---- EXISTS (answered by rules that already existed, plus NX-R060 and the NX-R042 supplement added in T38) ----
  'nexus.detect.async-context': { via: 'source', rules: ['NX-R036'], confidence: 'SAFE' },
  'nexus.detect.ci-and-runtime-selectors': { via: 'scanner-ci', rules: [] },
  'nexus.detect.crypto-misc-removed': { via: 'source', rules: ['NX-R024'], confidence: 'SAFE' },
  'nexus.detect.exit-and-multipleresolves': { via: 'source', rules: ['NX-R037'], confidence: 'REVIEW' },
  'nexus.detect.fs-exists-and-misc': { via: 'source', rules: ['NX-R060'], confidence: 'REVIEW' },
  'nexus.detect.internal-modules': { via: 'source', rules: ['NX-R027'], confidence: 'REVIEW' },
  'nexus.detect.module-register-loaders': { via: 'source', rules: ['NX-R048'], confidence: 'SAFE' },
  'nexus.detect.native-addons-and-deps': { via: 'scanner-native', rules: [] },
  'nexus.detect.process-binding': { via: 'source', rules: ['NX-R013'], confidence: 'REVIEW' },
  'nexus.detect.spawn-shell-args': { via: 'source', rules: ['NX-R015'], confidence: 'SAFE' },
  'nexus.detect.timers-enroll': { via: 'source', rules: ['NX-R022'], confidence: 'SAFE' },
  'nexus.detect.tls-createsecurepair': { via: 'source', rules: ['NX-R002'], confidence: 'SAFE' },
  'nexus.detect.tls-options': { via: 'source', rules: ['NX-R042'], confidence: 'REVIEW' },
  'nexus.detect.tls-parsecertstring': { via: 'source', rules: ['NX-R020'], confidence: 'SAFE' },
  'nexus.detect.util-log': { via: 'source', rules: ['NX-R008'], confidence: 'SAFE' },
  'nexus.detect.weak-crypto-openssl3': { via: 'source', rules: ['NX-R035'], confidence: 'SAFE' },
  'nexus.detect.zlib-bytesread': { via: 'source', rules: ['NX-R019'], confidence: 'REVIEW' },
};

const detectFiles: CaseFile[] = allCaseFiles().filter((c) => c.recipeId.startsWith('nexus.detect.'));
const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 't38-corpus-'));

/** Findings of the mapped rules for one text, by the route the case file needs. Scanner-answered cases return null (they have no rule). */
function findingsFor(ans: Answer, file: string, text: string): Finding[] {
  const wanted = (f: { ruleId: string }) => ans.rules.includes(f.ruleId);
  if (ans.via === 'source') return analyseText(file, text).findings.filter(wanted);
  if (ans.via === 'config') return detectInConfigText(file, text).filter(wanted).map((f) => ({ ...f, file }));
  return [];
}

async function scannerSees(via: Via, file: string, text: string): Promise<boolean> {
  const dir = tmp();
  try {
    writeFileSync(path.join(dir, file), text);
    const report = await scanProject(dir);
    expect(readFileSync(path.join(dir, file), 'utf8'), 'the scan never edits a file').toBe(text);
    if (via === 'scanner-ci') return report.ci.some((c) => c.kind === 'jenkins' && c.versions.length > 0);
    return report.nativeHints.length > 0;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('T38 corpus: the 28 DETECT case files', () => {
  it('there are 28 files: 11 NEW and 17 EXISTS, all class DETECT, each with an answer in this table', () => {
    expect(detectFiles).toHaveLength(28);
    expect(detectFiles.filter((c) => c.status === 'NEW')).toHaveLength(11);
    expect(detectFiles.filter((c) => c.status === 'EXISTS')).toHaveLength(17);
    expect(detectFiles.every((c) => c.class === 'DETECT')).toBe(true);
    expect(Object.keys(ANSWERS).sort()).toEqual(detectFiles.map((c) => c.recipeId).sort());
  });
  it('every answering rule exists; NEW files are answered by NX-R049..NX-R059, only the scanner answers two EXISTS files', () => {
    const ids = new Set(ALL_RULES.map((r) => r.id));
    for (const [rid, a] of Object.entries(ANSWERS)) for (const r of a.rules) expect(ids.has(r), `${rid} ${r}`).toBe(true);
    for (const c of detectFiles.filter((x) => x.status === 'NEW')) expect(ANSWERS[c.recipeId]!.rules[0], c.recipeId).toMatch(/^NX-R0(49|5\d)$/);
    expect(Object.values(ANSWERS).filter((a) => a.via.startsWith('scanner'))).toHaveLength(2);
  });

  describe.each(detectFiles.map((c) => [c.recipeId, c] as const))('%s', (rid, cf) => {
    const ans = ANSWERS[rid]!;
    it.each(cf.cases.map((k) => [k.name, k] as const))('case "%s" produces a finding', async (_n, k) => {
      expect(k.kind).toBe('detect');
      if (ans.via.startsWith('scanner')) { expect(await scannerSees(ans.via, k.file, k.input)).toBe(true); return; }
      const found = findingsFor(ans, k.file, k.input);
      expect(found.length, `${rid}: no ${ans.rules.join('/')} finding`).toBeGreaterThanOrEqual(1);
      for (const f of found) {
        expect(f.confidence, rid).toBe(ans.confidence);
        expect(f.line).toBeGreaterThanOrEqual(1);
        // No source text in a finding: the message is the rule's own fixed message (NX-R042 has a second fixed message for the secureProtocol supplement).
        if (f.ruleId !== 'NX-R042') expect(f.message, rid).toBe(ruleById(f.ruleId)!.message);
      }
    });
    it.each((cf.lookalikes ?? []).map((l) => [l.name, l] as const))('lookalike "%s" produces nothing from the answering rules', async (_n, l) => {
      if (ans.via.startsWith('scanner')) { expect(await scannerSees(ans.via, l.file, l.source)).toBe(false); return; }
      expect(findingsFor(ans, l.file, l.source), rid).toEqual([]);
    });
  });
});

describe('T38 corpus: end to end through detectInDir (file discovery, config globs and registration)', () => {
  it('every source and config case, written to its own directory, is found by the answering rule; every lookalike directory is clean for it', async () => {
    const root = tmp();
    try {
      const expectedHit: Array<[string, string, string[]]> = [];
      const expectedMiss: Array<[string, string, string[]]> = [];
      for (const cf of detectFiles) {
        const ans = ANSWERS[cf.recipeId]!;
        if (ans.via.startsWith('scanner')) continue;
        cf.cases.forEach((k, i) => { const d = `${cf.recipeId}.c${i}`; mkdirSync(path.join(root, d)); writeFileSync(path.join(root, d, k.file), k.input); expectedHit.push([d, cf.recipeId, ans.rules]); });
        (cf.lookalikes ?? []).forEach((l, i) => { const d = `${cf.recipeId}.l${i}`; mkdirSync(path.join(root, d)); writeFileSync(path.join(root, d, l.file), l.source); expectedMiss.push([d, cf.recipeId, ans.rules]); });
      }
      const report = await detectInDir(root);
      expect(report.errors).toEqual([]);
      const rulesIn = (d: string) => new Set(report.findings.filter((f) => f.file.replace(/\\/g, '/').startsWith(d + '/')).map((f) => f.ruleId));
      for (const [d, rid, rules] of expectedHit) expect(rules.some((r) => rulesIn(d).has(r)), `${rid} (${d})`).toBe(true);
      for (const [d, rid, rules] of expectedMiss) expect(rules.some((r) => rulesIn(d).has(r)), `${rid} lookalike (${d})`).toBe(false);
      expect(JSON.stringify(report.findings)).not.toMatch(/api\.bank\.example/); // case inputs carry URLs; a finding never does
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('a Kubernetes manifest and a PM2 file are read by NX-R056 through the registered globs, and a .env file is never read', async () => {
    const root = tmp();
    try {
      mkdirSync(path.join(root, 'k8s'));
      writeFileSync(path.join(root, 'k8s', 'api.yaml'), 'command: ["node", "--harmony-weak-refs", "app.js"]\n');
      writeFileSync(path.join(root, 'ecosystem.config.js'), "module.exports = { apps: [{ node_args: '--harmony-top-level-await' }] };\n");
      writeFileSync(path.join(root, '.env'), 'NODE_OPTIONS=--harmony-weak-refs\n');
      const report = await detectInDir(root);
      const r056 = report.findings.filter((f) => f.ruleId === 'NX-R056').map((f) => f.file.replace(/\\/g, '/')).sort();
      expect(r056).toEqual(['ecosystem.config.js', 'k8s/api.yaml']);
      expect(report.findings.some((f) => f.file === '.env')).toBe(false);
      expect(report.skipped.some((s) => s.file === '.env')).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
