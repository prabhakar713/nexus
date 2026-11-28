/**
 * Evidence-Based Migration Path Comparator (Prompt 11 Section 12).
 *
 * Compares sequential (LTS-by-LTS) vs direct (jump) migration paths using
 * buildHops(), compatibility findings, native module classification, and
 * dependency plans, explaining why the recommended path is preferred.
 */

import path from 'node:path';
import { analyzeCompatibility } from '../compat/analyzer.js';
import { planDependencyUpgrade } from '../deps/planner.js';
import { buildHops, type Hop } from '../upgrade/hops.js';

export interface PathOptionSummary {
  mode: 'sequential' | 'direct';
  hops: Array<{ from: number; to: number; recipes: string[]; manualRecipes: string[] }>;
  hopCount: number;
  estimatedValidationRuns: number;
}

export interface PathComparisonReport {
  schema: 1;
  dir: string;
  fromMajor: number;
  toMajor: number;
  recommendedMode: 'sequential' | 'direct';
  rationale: string[];
  sequential: PathOptionSummary;
  direct: PathOptionSummary;
}

function summarizeHops(mode: 'sequential' | 'direct', hops: Hop[]): PathOptionSummary {
  return {
    mode,
    hops: hops.map((h) => ({
      from: h.from,
      to: h.to,
      recipes: h.recipes,
      manualRecipes: h.manualRecipes,
    })),
    hopCount: hops.length,
    estimatedValidationRuns: hops.length + 1,
  };
}

export async function compareMigrationPaths(
  dir: string,
  fromMajor = 18,
  toMajor = 24,
): Promise<PathComparisonReport> {
  const absDir = path.resolve(dir);
  const compat = await analyzeCompatibility(absDir, fromMajor, toMajor);
  const depPlan = await planDependencyUpgrade(absDir, { fromMajor, toMajor, strategy: 'recommended' });

  const seqHops = fromMajor < 24 ? buildHops(fromMajor, 'stepwise') : [];
  const dirHops = fromMajor < 24 ? buildHops(fromMajor, 'jump') : [];

  const rationale: string[] = [];
  let preferSequential = false;

  if (fromMajor <= 16) {
    preferSequential = true;
    rationale.push(`Source Node ${fromMajor} crosses OpenSSL 3 (Node 17) and multiple runtime transitions; sequential LTS checkpoints isolate failures.`);
  }
  if (depPlan.nativeModules.requiresRebuildCount > 0) {
    preferSequential = true;
    rationale.push(`${depPlan.nativeModules.requiresRebuildCount} V8-ABI native module(s) detected; sequential validation isolates ABI breaks.`);
  }
  if (compat.summary.critical > 0 || depPlan.graphSummary.peerConflicts > 0) {
    preferSequential = true;
    rationale.push(`${compat.summary.critical} critical compat finding(s) and ${depPlan.graphSummary.peerConflicts} peer conflict(s) favour stepwise verification.`);
  }

  if (!preferSequential) {
    rationale.push(`Clean transition from Node ${fromMajor} -> ${toMajor} with 0 critical findings and 0 V8-ABI rebuilds; direct jump reduces validation overhead.`);
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    recommendedMode: preferSequential ? 'sequential' : 'direct',
    rationale,
    sequential: summarizeHops('sequential', seqHops),
    direct: summarizeHops('direct', dirHops),
  };
}
