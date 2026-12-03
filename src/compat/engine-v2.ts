/**
 * Next-Generation Version-Aware Compatibility Intelligence Engine (Task 3).
 *
 * Combines:
 *  - Repository Scanner (`scanProject`)
 *  - AST & Config Detection (`detectInDirCached` + `--type-aware`)
 *  - Dependency & Native Intelligence (`analyzeDependencyIntelligence`, `classifyNativeModules`)
 *  - Structured Rule Registry (`CompatRuleRegistry`)
 *
 * Evaluates intermediate hops (14 -> 16 -> 18 -> 20 -> 22 -> 24) without
 * assuming Node 20 package compatibility implies Node 22 or 24 support.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import semver from 'semver';
import { scanProject, type ScanReport } from '../scanner/index.js';
import { detectInDirCached } from '../core/detect-cached.js';
import { applyTypeAwarePass } from '../detect/type-aware.js';
import { TARGET_MAJOR } from '../core/target.js';
import { hopEnds } from '../upgrade/hops.js';
import { resolveDeclared } from '../core/node-version.js';
import { analyzeDependencyIntelligence, type DependencyIntelligenceReport } from '../deps/intelligence.js';
import { classifyNativeModules } from '../deps/native.js';
import { analyzeAstProject } from '../ast/intelligence.js';
import type { Severity } from '../detect/rules.js';
import { DEFAULT_COMPAT_REGISTRY, type CompatRuleRegistry, type RuleDomain } from './rule-registry.js';

export interface CompatibilityV2Options {
  fromMajor?: number;
  targetMajor?: number;
  typeAware?: boolean;
  excludeGlobs?: string[];
  signal?: AbortSignal;
  registry?: CompatRuleRegistry;
}

export interface IntelligentFinding {
  findingId: string;
  ruleId: string;
  file: string;
  line: number;
  column: number;
  detected: string;
  currentNode: number;
  targetNode: number;
  domain: RuleDomain;
  severity: Severity | 'error' | 'warning' | 'info';
  confidence: 'SAFE' | 'REVIEW' | 'UNPROVEN';
  confidenceScore: number;
  explanation: string;
  recommendation: string;
  autoFixAvailable: boolean;
  recipeIds: string[];
  evidenceSource: string;
}

export interface CompatibilityReportV2 {
  schema: 2;
  projectDir: string;
  currentNode: number;
  targetNode: number;
  intermediateHops: Array<{ from: number; to: number }>;
  scan: ScanReport;
  dependencies: DependencyIntelligenceReport;
  findings: IntelligentFinding[];
  stats: {
    durationMs: number;
    rulesEvaluated: number;
    totalFindings: number;
    autoFixableFindings: number;
    cancelled: boolean;
  };
}

function makeFindingId(ruleId: string, file: string, line: number, column: number, detected: string): string {
  return 'NXF-' + createHash('sha256')
    .update(`${ruleId}|${file}|${line}|${column}|${detected}`)
    .digest('hex')
    .slice(0, 12);
}

function resolveCurrentNode(scan: ScanReport, explicitFrom?: number): number {
  if (explicitFrom !== undefined && Number.isInteger(explicitFrom) && explicitFrom >= 1) return explicitFrom;
  const majors = scan.nodeVersions
    .map((v) => resolveDeclared(v.declared).major)
    .filter((m): m is number => m !== null);
  if (majors.length > 0) return Math.min(...majors);
  return 18;
}

export async function analyzeCompatibilityV2(
  projectDir: string,
  opts: CompatibilityV2Options = {},
): Promise<CompatibilityReportV2> {
  const started = performance.now();
  const absDir = path.resolve(projectDir);
  if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');

  const registry = opts.registry ?? DEFAULT_COMPAT_REGISTRY;
  const targetNode = opts.targetMajor ?? TARGET_MAJOR;

  const scan = await scanProject(absDir, {
    ...(opts.excludeGlobs ? { excludeGlobs: opts.excludeGlobs } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');

  const currentNode = resolveCurrentNode(scan, opts.fromMajor);
  const ends = currentNode < targetNode ? hopEnds(currentNode, targetNode) : [targetNode];
  const intermediateHops = ends.map((to, i) => ({
    from: i === 0 ? currentNode : ends[i - 1]!,
    to,
  }));

  const rawDetect = await detectInDirCached(absDir, { targetMajor: targetNode });
  if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');

  const detect = opts.typeAware ? applyTypeAwarePass(absDir, rawDetect) : rawDetect;
  const astAnalysis = await analyzeAstProject(absDir, {
    targetMajor: targetNode,
    ...(opts.excludeGlobs ? { excludeGlobs: opts.excludeGlobs } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const dependencies = await analyzeDependencyIntelligence(absDir, currentNode, targetNode);
  const nativeReport = classifyNativeModules(dependencies.graph, targetNode);

  const findings: IntelligentFinding[] = [];
  const seenKeys = new Set<string>();

  const pushFinding = (f: Omit<IntelligentFinding, 'findingId'>): void => {
    const dedupKey = `${f.ruleId}|${f.file}|${f.line}|${f.column}|${f.detected}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    findings.push({
      findingId: makeFindingId(f.ruleId, f.file, f.line, f.column, f.detected),
      ...f,
    });
  };

  // 1. AST & Config Findings mapped through CompatRuleRegistry
  for (const hit of detect.findings) {
    const rule = registry.getRule(hit.ruleId);
    const intro = rule?.targetMajor ?? targetNode;
    if (intro <= currentNode || intro > targetNode) continue;

    pushFinding({
      ruleId: hit.ruleId,
      file: hit.file,
      line: hit.line,
      column: hit.column ?? 1,
      detected: hit.message,
      currentNode,
      targetNode: intro,
      domain: rule?.domain ?? 'api',
      severity: hit.severity,
      confidence: hit.confidence,
      confidenceScore: rule?.confidenceScore ?? (hit.confidence === 'SAFE' ? 0.95 : hit.confidence === 'REVIEW' ? 0.65 : 0.4),
      explanation: rule?.explanation ?? hit.message,
      recommendation: rule?.suggestedFix ?? `Review ${hit.ruleId} for Node ${intro}+ compatibility.`,
      autoFixAvailable: rule?.autoFixAvailable ?? false,
      recipeIds: rule?.recipeIds ?? [],
      evidenceSource: rule?.evidence.source ?? 'https://nodejs.org/api/deprecations.html',
    });
  }

  // 1b. Next-Gen AST Intelligence Findings (aliased imports, CJS-in-ESM, DEP0190 shell, weak OpenSSL 3 ciphers)
  for (const af of astAnalysis.findings) {
    if (af.affectedNodeVersion > targetNode) continue;
    pushFinding({
      ruleId: af.ruleId,
      file: af.file,
      line: af.line,
      column: af.column,
      detected: af.snippet,
      currentNode,
      targetNode: af.affectedNodeVersion,
      domain: 'api',
      severity: af.status === 'removed' ? 'must-fix' : 'requires-testing',
      confidence: af.confidence,
      confidenceScore: af.confidence === 'SAFE' ? 0.95 : af.confidence === 'REVIEW' ? 0.65 : 0.4,
      explanation: af.explanation,
      recommendation: af.recommendedFix,
      autoFixAvailable: false,
      recipeIds: [],
      evidenceSource: af.compatibilityEvidence,
    });
  }

  // 2. Runtime Version Conflicts
  for (const conflict of scan.versionConflicts ?? []) {
    const primary = conflict.sources[0];
    if (!primary) continue;
    const rule = registry.getRule('NX-COMP-VERSION-CONFLICT')!;
    pushFinding({
      ruleId: rule.ruleId,
      file: primary.file,
      line: primary.line ?? 1,
      column: 1,
      detected: `Conflicting Node majors: ${conflict.majors.join(', ')}`,
      currentNode,
      targetNode,
      domain: 'runtime',
      severity: 'warning',
      confidence: 'REVIEW',
      confidenceScore: rule.confidenceScore,
      explanation: rule.explanation,
      recommendation: rule.suggestedFix,
      autoFixAvailable: false,
      recipeIds: [],
      evidenceSource: conflict.sources.map((s) => `${s.file}=${s.declared}`).join('; '),
    });
  }

  // 3. Dependency Engine & Compatibility Checks (strict: Node 20 support does NOT imply 22 or 24)
  const depRule = registry.getRule('NX-COMP-DEP-ENGINE')!;
  const lockfilePath = scan.lockfiles[0]?.file ?? 'package.json';
  for (const node of Object.values(dependencies.graph.nodes)) {
    const ver = node.installedVersions[0] ?? node.declaredRange ?? 'unknown';
    if (node.enginesNode) {
      const range = semver.validRange(node.enginesNode);
      if (range && !semver.intersects(range, `${targetNode}.x`)) {
        pushFinding({
          ruleId: depRule.ruleId,
          file: lockfilePath,
          line: 1,
          column: 1,
          detected: `${node.name}@${ver} (engines.node: ${node.enginesNode})`,
          currentNode,
          targetNode,
          domain: 'dependency',
          severity: 'error',
          confidence: 'SAFE',
          confidenceScore: 0.92,
          explanation: `${node.name}@${ver} restricts engines.node to "${node.enginesNode}", which excludes Node ${targetNode}.`,
          recommendation: `Upgrade ${node.name} to a version whose engines.node supports Node ${targetNode}.`,
          autoFixAvailable: false,
          recipeIds: [],
          evidenceSource: `${lockfilePath}#${node.name}`,
        });
      }
    }
  }
  for (const rep of dependencies.replacementRequired) {
    pushFinding({
      ruleId: depRule.ruleId,
      file: lockfilePath,
      line: 1,
      column: 1,
      detected: `${rep.name} (replacement required)`,
      currentNode,
      targetNode,
      domain: 'dependency',
      severity: 'warning',
      confidence: 'SAFE',
      confidenceScore: 0.9,
      explanation: `${rep.name} requires replacement or migration for Node ${targetNode}: ${rep.reasons.join('; ')}`,
      recommendation: `Replace or upgrade ${rep.name} for Node ${targetNode} compatibility.`,
      autoFixAvailable: false,
      recipeIds: [],
      evidenceSource: `${lockfilePath}#${rep.name}`,
    });
  }

  // 4. Native Addon Risk Detection
  const nativeRule = registry.getRule('NX-COMP-NATIVE-ABI')!;
  for (const mod of nativeReport.modules) {
    const isHigh = mod.abiKind === 'v8-abi';
    pushFinding({
      ruleId: nativeRule.ruleId,
      file: lockfilePath,
      line: 1,
      column: 1,
      detected: `${mod.name}@${mod.version ?? 'unknown'} (${mod.abiKind})`,
      currentNode,
      targetNode,
      domain: 'native',
      severity: isHigh ? 'error' : 'warning',
      confidence: 'REVIEW',
      confidenceScore: nativeRule.confidenceScore,
      explanation: `${mod.name} uses native bindings / install scripts (${mod.abiKind} on Node ${targetNode}).`,
      recommendation: mod.action,
      autoFixAvailable: false,
      recipeIds: [],
      evidenceSource: `${lockfilePath}#${mod.name}`,
    });
  }

  const rulesEvaluated = registry.getRulesForTransition(currentNode, targetNode).length;
  return {
    schema: 2,
    projectDir: absDir,
    currentNode,
    targetNode,
    intermediateHops,
    scan,
    dependencies,
    findings,
    stats: {
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      rulesEvaluated,
      totalFindings: findings.length,
      autoFixableFindings: findings.filter((f) => f.autoFixAvailable).length,
      cancelled: false,
    },
  };
}
