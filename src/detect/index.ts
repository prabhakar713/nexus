import path from 'node:path';
import { existsSync } from 'node:fs';
import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { newAnalysisProject } from '../core/project.js';
import { listSourceFiles, listMatching, listUnreadGenerated, readSourceFile, type FileStatus, type SkippedFile } from '../core/files.js';
import { buildCoverage, decideVerdict, weaker, type Confidence, type Coverage, type Verdict } from '../core/confidence.js';
import { findUnproven, resolveExpression, staticString, type Resolution, type UnprovenReason } from '../core/binding.js';
import { RULES, IMPORT_ASSERT_RULE, OUTGOING_HEADERS_RULE, SEVERITY_ORDER, type CallCheck, type DetectRule, type Severity } from './rules.js';
import { calleeTarget, runCheck } from './checks.js';
import { runExtraDetectors } from './extra.js';
import { analyseConfigText, CONFIG_GLOB, CONFIG_IGNORE } from './config-rules.js';
import { runT38Detectors } from './t38-checks.js';
import { analyseT38Config, T38_CONFIG_GLOB } from './t38-config-rules.js';
import { annotateFindings, type ValidationStatus } from './validate.js';
import { TARGET_MAJOR } from '../core/target.js';

export interface Finding {
  file: string;
  line: number;
  /** 1-based column when the hit came from a parsed node. Absent for text rules. */
  column?: number;
  ruleId: string;
  severity: Severity;
  message: string;
  confidence: Confidence;
  /** Set by detectInDir. Absent on analyseSourceFile results. */
  validation?: ValidationStatus;
  sinceMajor?: number | null;
}
/** A place the analysis could not decide. It is never a claim that something is wrong; it stops a scan from saying CLEAN. */
export interface UnprovenSite { file: string; line: number; reason: UnprovenReason }
export interface DetectCache {
  get(fileKey: string, contentBytes: Buffer): SourceAnalysis | null;
  set(fileKey: string, contentBytes: Buffer, value: SourceAnalysis): void;
}
export type AstBatchRunner = (
  items: Array<{ rel: string; text: string }>,
  includeFingerprints: boolean,
) => Promise<Array<{ rel: string; analysis?: SourceAnalysis; fingerprints?: Array<[string, string]>; error?: string }> | null>;
export interface DetectReport {
  dir: string;
  filesScanned: number;
  /** Configuration files read by the text rules (package.json, Dockerfile, CI YAML, scripts). Not counted in filesScanned. */
  configFilesScanned: number;
  findings: Finding[];
  errors: Array<{ file: string; message: string }>;
  skipped: SkippedFile[];
  countsBySeverity: Record<Severity, number>;
  /** Sites that could not be resolved (dynamic require, computed property, spread, undeclared name, unreadable options). */
  unproven: UnprovenSite[];
  /** Resolved candidate sites over all candidate sites, with counts by confidence. */
  coverage: Coverage;
  /** CLEAN only when nothing was found and nothing is unknown; see decideVerdict. */
  verdict: Verdict;
  /** False when any site is UNPROVEN or any file was skipped or errored. */
  complete: boolean;
  /** Per-file status: ok, skipped or error. Source files only. */
  files: FileStatus[];
  /** Optional AST-scoped fingerprints keyed by `${ruleId}::${file}:${line}` when requested. */
  fingerprints?: Record<string, string>;
  /** Exact file+line+rule+message hits removed after the first. */
  duplicatesCollapsed: number;
  /** File counts for this call. Wall time is not recorded here: detect modules must not read a clock. */
  stats: { filesDiscovered: number; parseFailures: number };
}

export interface SourceAnalysis { findings: Finding[]; unproven: UnprovenSite[] }

interface Entry { rule: DetectRule; check: CallCheck | undefined }
const key = (module: string, member: string) => `${module}.${member}`;
const memberRules = new Map<string, Entry[]>();
const callRules = new Map<string, Entry[]>();
const addEntry = (map: Map<string, Entry[]>, k: string, e: Entry) => { const list = map.get(k); if (list) list.push(e); else map.set(k, [e]); };
for (const r of RULES) {
  const targets = [{ module: r.module, members: r.members, shape: r.shape, check: r.check }, ...(r.extra ?? [])];
  for (const t of targets) {
    const shape = t.shape ?? r.shape;
    const check = 'check' in t && t.check !== undefined ? t.check : r.check;
    for (const m of t.members) addEntry(shape === 'call' ? callRules : memberRules, key(t.module, m), { rule: r, check });
  }
}
const ruleModules = new Set([...memberRules.keys(), ...callRules.keys()].map((k) => k.slice(0, k.lastIndexOf('.'))));

function candidate(module: string, member: string): boolean {
  if (member === '*') return ruleModules.has(module);
  const k = key(module, member);
  return memberRules.has(k) || callRules.has(k);
}

/** The module a member access is made on: the whole module, `crypto.constants`, or the global process. */
function moduleOfBase(base: Resolution): { module: string; binding: Confidence } | null {
  if (base.kind === 'module') {
    if (base.ref.imported === null) return { module: base.ref.module, binding: base.ref.confidence };
    if (base.ref.module === 'crypto' && base.ref.imported === 'constants') return { module: 'crypto.constants', binding: base.ref.confidence };
    return null;
  }
  return base.kind === 'global' && base.name === 'process' ? { module: 'process', binding: 'SAFE' } : null;
}

const PROCESS_BINDINGS = new Set(['async_wrap', 'crypto', 'http_parser', 'signal_wrap', 'url', 'v8']);

/** Rules that refine a member finding for a recognised shape (T27). Returns null when the rule's default stands. */
function refineMember(rule: DetectRule, n: Node): { severity: Severity; confidence: Confidence; message: string } | null {
  if (rule.refine === 'process-binding') {
    const call = n.getParent();
    if (call && Node.isCallExpression(call) && call.getExpression() === n) {
      const name = staticString(call.getArguments()[0]);
      if (name !== null && PROCESS_BINDINGS.has(name)) {
        return { severity: 'must-fix', confidence: 'SAFE', message: 'process.binding() with one of the six bindings async_wrap, crypto, http_parser, signal_wrap, url or v8: Node 24 no longer exposes them (v24.0.0 release notes: "lib: unexpose six process bindings"). They were runtime-deprecated since Node 16. Replace with the public API, or upgrade the code that needs it.' };
      }
    }
  }
  return null;
}

function enclosingScopeName(n: Node): string {
  const fn = n.getFirstAncestor((a) =>
    Node.isFunctionDeclaration(a) || Node.isMethodDeclaration(a) || Node.isClassDeclaration(a),
  );
  if (!fn) return 'top';
  if (Node.isFunctionDeclaration(fn) || Node.isClassDeclaration(fn)) return fn.getName() ?? 'anon';
  if (Node.isMethodDeclaration(fn)) return fn.getName();
  return 'top';
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function fingerprintSourceFindings(sf: SourceFile, file: string, findings: Finding[]): Map<string, string> {
  const result = new Map<string, string>();
  const lineScopes = new Map<number, string>();
  sf.forEachDescendant((n) => {
    const ln = n.getStartLineNumber();
    if (!lineScopes.has(ln)) lineScopes.set(ln, enclosingScopeName(n));
  });
  const scopeSeq = new Map<string, number>();
  for (const f of findings) {
    if (f.file !== file) continue;
    const scope = lineScopes.get(f.line) ?? 'top';
    const seqKey = `${f.ruleId}::${scope}`;
    const idx = (scopeSeq.get(seqKey) ?? 0) + 1;
    scopeSeq.set(seqKey, idx);
    result.set(`${f.ruleId}::${f.file}:${f.line}`, `fp-${fnv1aHex(`${file}::${f.ruleId}::${scope}::${idx}`)}`);
  }
  return result;
}

/** Rule hits and unprovable sites for one parsed file. Pure: no file system access. */
export function analyseSourceFile(sf: SourceFile, file: string): SourceAnalysis {
  const findings: Finding[] = [];
  const unproven: UnprovenSite[] = [];
  const push = (n: Node, rule: { id: string; severity: Severity; message: string; confidence: Confidence }, binding: Confidence) => {
    const start = n.getStart();
    const column = n.getSourceFile().getLineAndColumnAtPos(start).column;
    findings.push({ file, line: n.getStartLineNumber(), column, ruleId: rule.id, severity: rule.severity, message: rule.message, confidence: weaker(binding, rule.confidence) });
  };
  const noteUnproven = (n: Node, reason: UnprovenReason) => unproven.push({ file, line: n.getStartLineNumber(), reason });
  const pushMember = (n: Node, e: Entry, binding: Confidence) => {
    const refined = refineMember(e.rule, n);
    if (refined) push(n, { id: e.rule.id, ...refined }, binding);
    else push(n, e.rule, binding);
  };

  sf.forEachDescendant((n) => {
    // module.member access: crypto.createCipher, util.isArray, process.assert, require('crypto').createCipher, crypto['createCipher']
    if (Node.isPropertyAccessExpression(n) || Node.isElementAccessExpression(n)) {
      const member = Node.isPropertyAccessExpression(n) ? n.getName() : staticString(n.getArgumentExpression());
      if (member === null) return;
      if ((member === '_headers' || member === '_headerNames') && Node.isPropertyAccessExpression(n)) push(n, OUTGOING_HEADERS_RULE, 'SAFE');
      const m = moduleOfBase(resolveExpression(n.getExpression()));
      const entries = m ? memberRules.get(key(m.module, member)) : undefined;
      if (m && entries) for (const e of entries) pushMember(n, e, m.binding);
      return;
    }
    // named import, re-export or destructured require: import { createCipher } from 'crypto'; const { isArray } = require('util')
    if (Node.isImportSpecifier(n)) {
      const mod = n.getImportDeclaration().getModuleSpecifierValue().replace(/^node:/, '');
      for (const e of memberRules.get(key(mod, n.getNameNode().getText())) ?? []) push(n, e.rule, 'SAFE');
      return;
    }
    if (Node.isExportSpecifier(n)) {
      const spec = n.getExportDeclaration().getModuleSpecifierValue();
      if (spec) for (const e of memberRules.get(key(spec.replace(/^node:/, ''), n.getNameNode().getText())) ?? []) push(n, e.rule, 'SAFE');
      return;
    }
    if (Node.isBindingElement(n)) {
      const pattern = n.getParent();
      const decl = pattern ? pattern.getParent() : undefined;
      if (!pattern || !Node.isObjectBindingPattern(pattern) || !decl || !Node.isVariableDeclaration(decl) || n.getDotDotDotToken()) return;
      const init = decl.getInitializer();
      if (!init) return;
      const m = moduleOfBase(resolveExpression(init));
      if (!m) return;
      for (const e of memberRules.get(key(m.module, n.getPropertyNameNode()?.getText() ?? n.getNameNode().getText())) ?? []) push(n, e.rule, m.binding);
      return;
    }
    // import assertions in static and dynamic imports
    if (Node.isImportDeclaration(n) || Node.isExportDeclaration(n)) {
      const attrs = n.getAttributes();
      if (attrs && attrs.getText().trimStart().startsWith('assert')) push(n, IMPORT_ASSERT_RULE, 'SAFE');
      return;
    }
    if (Node.isCallExpression(n) || Node.isNewExpression(n)) {
      if (Node.isCallExpression(n) && n.getExpression().getKind() === SyntaxKind.ImportKeyword) {
        const opts = n.getArguments()[1];
        if (opts && Node.isObjectLiteralExpression(opts) && opts.getProperty('assert')) push(n, IMPORT_ASSERT_RULE, 'SAFE');
        return;
      }
      const target = calleeTarget(n.getExpression());
      if (!target) return;
      for (const e of callRules.get(key(target.module, target.member)) ?? []) {
        const outcome = runCheck(e.rule, n, target, e.check);
        if (outcome.kind === 'hit') push(n, { ...e.rule, severity: outcome.severity ?? e.rule.severity }, weaker(target.confidence, outcome.confidence));
        else if (outcome.kind === 'unproven') noteUnproven(n, 'unknown-arguments');
      }
    }
  });

  runExtraDetectors(sf, (node, rule, binding, cap, severity) =>
    push(node, { id: rule.id, severity: severity ?? rule.severity, message: rule.message, confidence: cap ?? rule.confidence }, binding));

  // T38: NX-R049 to NX-R060 (t38-checks.ts). A cap can only lower a rule's confidence.
  runT38Detectors(sf, (node, rule, binding, cap) =>
    push(node, { id: rule.id, severity: rule.severity, message: rule.message, confidence: weaker(cap ?? rule.confidence, rule.confidence) }, binding));

  for (const u of findUnproven(sf, { dynamicLoads: true, candidate })) noteUnproven(u.node, u.reason);
  findings.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  return { findings, unproven };
}

/** Findings only (rule hits). Kept for callers that do not need the unproven sites. */
export function detectInSourceFile(sf: SourceFile, file: string): Finding[] {
  return analyseSourceFile(sf, file).findings;
}

const newProject = newAnalysisProject;

export async function detectInDir(
  dir: string,
  opts: { cache?: DetectCache; includeFingerprints?: boolean; batchRunner?: AstBatchRunner; sourceMajor?: number | null; targetMajor?: number } = {},
): Promise<DetectReport> {
  const root = path.resolve(dir);
  const targetMajor = opts.targetMajor ?? TARGET_MAJOR;
  const sourceMajor = opts.sourceMajor ?? null;
  const files = await listSourceFiles(root);
  const unreadGenerated = await listUnreadGenerated(root);
  const configFiles = (await listMatching(root, [...CONFIG_GLOB, ...T38_CONFIG_GLOB], CONFIG_IGNORE)).filter((f) => !files.includes(f) || /ecosystem\.config\./.test(f));
  const findings: Finding[] = [];
  const unproven: UnprovenSite[] = [];
  const errors: DetectReport['errors'] = [];
  const skipped: SkippedFile[] = [];
  const statuses: FileStatus[] = [];
  const fpRecord: Record<string, string> = {};

  interface MissEntry { rel: string; text: string; bytes: Buffer }
  const misses: MissEntry[] = [];
  let singleProject = opts.batchRunner ? null : newProject();

  for (const rel of files) {
    try {
      const read = readSourceFile(path.join(root, rel));
      if (read.status === 'skipped') {
        skipped.push({ file: rel, reason: read.reason });
        statuses.push({ file: rel, status: 'skipped', reason: read.reason });
        continue;
      }
      const cached = opts.cache?.get(rel, read.bytes);
      if (cached) {
        findings.push(...cached.findings);
        unproven.push(...cached.unproven);
        statuses.push({ file: rel, status: 'ok' });
        if (opts.includeFingerprints && cached.findings.length > 0) {
          const fpProj = singleProject ?? newProject();
          const sf = fpProj.createSourceFile('/' + rel.replace(/\\/g, '/'), read.text, { overwrite: true });
          for (const [k, v] of fingerprintSourceFindings(sf, rel, cached.findings)) fpRecord[k] = v;
          fpProj.removeSourceFile(sf);
        }
        continue;
      }
      if (opts.batchRunner) {
        misses.push({ rel, text: read.text, bytes: read.bytes });
      } else {
        const sf = singleProject!.createSourceFile('/' + rel.replace(/\\/g, '/'), read.text, { overwrite: true });
        try {
          const a = analyseSourceFile(sf, rel);
          opts.cache?.set(rel, read.bytes, a);
          findings.push(...a.findings);
          unproven.push(...a.unproven);
          if (opts.includeFingerprints && a.findings.length > 0) {
            for (const [k, v] of fingerprintSourceFindings(sf, rel, a.findings)) fpRecord[k] = v;
          }
          statuses.push({ file: rel, status: 'ok' });
        } finally {
          singleProject!.removeSourceFile(sf);
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      errors.push({ file: rel, message });
      statuses.push({ file: rel, status: 'error', reason: message });
    }
  }

  const batchResults = opts.batchRunner && misses.length > 0 ? await opts.batchRunner(misses, Boolean(opts.includeFingerprints)) : null;
  if (batchResults) {
    const missBytesByRel = new Map(misses.map((m) => [m.rel, m.bytes]));
    const byRel = new Map(batchResults.map((r) => [r.rel, r]));
    for (const m of misses) {
      const r = byRel.get(m.rel);
      if (!r || r.error || !r.analysis) {
        const message = r?.error ?? 'Worker failed to return analysis';
        errors.push({ file: m.rel, message });
        statuses.push({ file: m.rel, status: 'error', reason: message });
        continue;
      }
      opts.cache?.set(m.rel, missBytesByRel.get(m.rel)!, r.analysis);
      findings.push(...r.analysis.findings);
      unproven.push(...r.analysis.unproven);
      if (r.fingerprints) {
        for (const [k, v] of r.fingerprints) fpRecord[k] = v;
      }
      statuses.push({ file: m.rel, status: 'ok' });
    }
  } else if (misses.length > 0) {
    singleProject = singleProject ?? newProject();
    for (const m of misses) {
      try {
        const sf = singleProject.createSourceFile('/' + m.rel.replace(/\\/g, '/'), m.text, { overwrite: true });
        try {
          const a = analyseSourceFile(sf, m.rel);
          opts.cache?.set(m.rel, m.bytes, a);
          findings.push(...a.findings);
          unproven.push(...a.unproven);
          if (opts.includeFingerprints && a.findings.length > 0) {
            for (const [k, v] of fingerprintSourceFindings(sf, m.rel, a.findings)) fpRecord[k] = v;
          }
          statuses.push({ file: m.rel, status: 'ok' });
        } finally {
          singleProject.removeSourceFile(sf);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        errors.push({ file: m.rel, message });
        statuses.push({ file: m.rel, status: 'error', reason: message });
      }
    }
  }
  // dist, build and coverage are not parsed. A source file there is still a file that was not read, so it cannot be CLEAN.
  for (const rel of unreadGenerated) {
    skipped.push({ file: rel, reason: 'generated directory' });
    statuses.push({ file: rel, status: 'skipped', reason: 'generated directory' });
  }
  // Configuration files: text rules. A file that cannot be read is reported like a source file, never ignored.
  let configRead = 0;
  const exists = (rel: string) => existsSync(path.join(root, rel));
  for (const rel of configFiles) {
    try {
      const read = readSourceFile(path.join(root, rel));
      if (read.status === 'skipped') { skipped.push({ file: rel, reason: read.reason }); continue; }
      configRead++;
      for (const c of [...analyseConfigText(rel, read.text, { exists }), ...analyseT38Config(rel, read.text)]) findings.push({ file: rel, line: c.line, ruleId: c.ruleId, severity: c.severity, message: c.message, confidence: c.confidence });
    } catch (e) {
      errors.push({ file: rel, message: e instanceof Error ? e.message : String(e) });
    }
  }
  findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  const annotated = annotateFindings(findings, { sourceMajor, targetMajor });
  const duplicatesCollapsed = annotated.duplicatesCollapsed;
  findings.length = 0;
  findings.push(...annotated.findings);
  const countsBySeverity = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, findings.filter((f) => f.severity === s).length])) as Record<Severity, number>;
  const totalFiles = files.length + configFiles.length + unreadGenerated.length;
  const coverage = buildCoverage(
    [...findings, ...unproven.map(() => ({ confidence: 'UNPROVEN' as Confidence }))],
    { total: totalFiles, analysed: totalFiles - skipped.length - errors.length, skipped: skipped.length, errored: errors.length },
  );
  const resolvedFindings = findings.filter((f) => f.confidence !== 'UNPROVEN').length;
  const unprovenCount = unproven.length + findings.length - resolvedFindings;
  const { verdict, complete } = decideVerdict({ resolvedFindings, unproven: unprovenCount, skipped: skipped.length, errored: errors.length });
  return {
    dir: root,
    filesScanned: files.length,
    configFilesScanned: configRead,
    findings,
    errors,
    skipped,
    countsBySeverity,
    unproven,
    coverage,
    verdict,
    complete,
    files: statuses,
    duplicatesCollapsed,
    stats: {
      filesDiscovered: files.length,
      parseFailures: errors.length,
    },
    ...(opts.includeFingerprints ? { fingerprints: fpRecord } : {}),
  };
}

export function detectInText(file: string, text: string): Finding[] {
  return analyseSourceFile(newProject().createSourceFile('/' + file, text), file).findings;
}

export function analyseText(file: string, text: string): SourceAnalysis {
  return analyseSourceFile(newProject().createSourceFile('/' + file, text), file);
}

/** Findings for one configuration file's text, for tests and tools. */
export function detectInConfigText(file: string, text: string, exists: (rel: string) => boolean = () => false): Finding[] {
  return [...analyseConfigText(file, text, { exists }), ...analyseT38Config(file, text)].map((c) => ({ file, line: c.line, ruleId: c.ruleId, severity: c.severity, message: c.message, confidence: c.confidence }));
}