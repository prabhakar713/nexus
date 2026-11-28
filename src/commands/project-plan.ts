import { scanProject } from '../scanner/index.js';
import { loadKnowledgeBase, planMigration, SUPPORTED_TARGET_MAJOR, type KbEntry, type KnowledgeBase } from '../kb/index.js';
import { ALL_RULES, type RuleMeta } from '../detect/rules.js';
import { resolveDeclared, type VersionClass } from '../core/node-version.js';

/**
 * Plan a project from what it declares (T17). Fail closed: when the current major cannot be established with certainty,
 * the status says so and no rungs are invented.
 * - ok: the current major is known and is 14 through 23; rungs run from current+1 to 24.
 * - already-target: the lowest declared major is 24 (nothing to climb).
 * - unknown: no Node.js version is declared anywhere NEXUS reads.
 * - ambiguous: at least one declared value cannot be resolved to a major (lts/*, latest, a variable, no lower bound, not a version).
 * - unsupported: the lowest declared major is below 14 or above 24.
 */
export type ProjectPlanStatus = 'ok' | 'already-target' | 'unknown' | 'ambiguous' | 'unsupported';

export interface DeclaredVersion {
  file: string;
  /** Where it was read: engines, nvmrc, node-version, tool-versions, dockerfile, compose or ci. */
  kind: string;
  declared: string;
  class: VersionClass;
  major: number | null;
  reason?: string;
}

export interface Rung {
  /** The Node.js major this step reaches. */
  major: number;
  kbEntries: string[];
  detectRules: string[];
  /** True when the knowledge base has no entry for this major. That is not a guarantee of no change. */
  noKnowledge: boolean;
}

export interface ProjectPlan {
  project: string;
  status: ProjectPlanStatus;
  reason: string;
  target: number;
  /** The lowest declared major, or null when it cannot be established. */
  current: number | null;
  sources: DeclaredVersion[];
  warnings: string[];
  rungs: Rung[];
  kbEntries: KbEntry[];
  continuous: KbEntry[];
  /** Detect rules whose sinceMajor is on the path (after current, up to the target). */
  detectRules: RuleMeta[];
  /** Detect rules for APIs deprecated at or before the current major. They still run in `detect`. */
  detectRulesAlreadyActive: RuleMeta[];
  checkedOn: string;
}

export const PLAN_EXIT_CODES = { ok: 0, 'already-target': 0, unknown: 2, ambiguous: 2, unsupported: 2 } as const;

export async function planProject(dir: string): Promise<ProjectPlan> {
  const scan = await scanProject(dir);
  const kb = loadKnowledgeBase();
  const sources: DeclaredVersion[] = [];
  const add = (file: string, kind: string, declared: string) => {
    const r = resolveDeclared(declared);
    sources.push({ file, kind, declared, class: r.class, major: r.major, ...(r.reason ? { reason: r.reason } : {}) });
  };
  for (const v of scan.nodeVersions) add(v.file, v.kind, v.declared);
  for (const c of scan.ci) {
    for (const v of c.versions) if (!v.startsWith('file:')) add(c.file, 'ci', v); // "file:" points at .nvmrc and the like, already read
  }
  const base = { project: dir, target: SUPPORTED_TARGET_MAJOR, sources, rungs: [] as Rung[], kbEntries: [] as KbEntry[], continuous: [] as KbEntry[], detectRules: [] as RuleMeta[], detectRulesAlreadyActive: [] as RuleMeta[], checkedOn: kb.checkedOn };
  const fail = (status: ProjectPlanStatus, reason: string, current: number | null = null, warnings: string[] = []): ProjectPlan => ({ ...base, status, reason, current, warnings });

  if (sources.length === 0) return fail('unknown', 'No Node.js version is declared in package.json, .nvmrc, .node-version, .tool-versions, a Dockerfile, a docker-compose file or a CI file that NEXUS reads. NEXUS does not guess.');
  const unusual = sources.filter((s) => s.major === null);
  if (unusual.length > 0) {
    return fail('ambiguous', `${unusual.length} declared value(s) cannot be resolved to a Node.js major (${[...new Set(unusual.map((s) => s.file))].join(', ')}). Pin an explicit major and run plan again.`);
  }
  const majors = sources.map((s) => s.major as number);
  const current = Math.min(...majors);
  const warnings = new Set(majors).size > 1 ? [`Declared sources name different majors (${[...new Set(majors)].sort((a, b) => a - b).join(', ')}). The lowest, ${current}, is used, which also covers the others.`] : [];
  if (current < 14) return fail('unsupported', `The lowest declared major is ${current}. NEXUS supports upgrades from 14 through 23 to ${SUPPORTED_TARGET_MAJOR}.`, current, warnings);
  if (current > SUPPORTED_TARGET_MAJOR) return fail('unsupported', `The lowest declared major is ${current}, above the target ${SUPPORTED_TARGET_MAJOR}. NEXUS supports upgrades from 14 through 23 to ${SUPPORTED_TARGET_MAJOR}.`, current, warnings);
  if (current === SUPPORTED_TARGET_MAJOR) return fail('already-target', `Every declared version is already Node ${SUPPORTED_TARGET_MAJOR}.`, current, warnings);

  const from = planFromMajor(current, kb);
  return {
    ...base, status: 'ok', reason: `Node ${current} to Node ${SUPPORTED_TARGET_MAJOR}: ${from.rungs.length} major(s) evaluated, one rung each.`, current, warnings,
    ...from,
  };
}

/**
 * The pure part of planProject (T51): the rungs, knowledge-base entries and detect rules for a service whose current major is known.
 * No file access. `planProject` calls it, so its output is unchanged; `nexus upgrade` calls it with an operator-given major.
 */
export function planFromMajor(current: number, kb: KnowledgeBase = loadKnowledgeBase()): Pick<ProjectPlan, 'rungs' | 'kbEntries' | 'continuous' | 'detectRules' | 'detectRulesAlreadyActive'> {
  const mp = planMigration(current, SUPPORTED_TARGET_MAJOR, kb);
  const rungs: Rung[] = mp.majorsEvaluated.map((major) => {
    const kbEntries = mp.entries.filter((e) => e.introducedIn === major).map((e) => e.id);
    return { major, kbEntries, detectRules: ALL_RULES.filter((r) => r.sinceMajor === major).map((r) => r.id), noKnowledge: kbEntries.length === 0 };
  });
  return {
    rungs, kbEntries: mp.entries, continuous: mp.continuous,
    detectRules: ALL_RULES.filter((r) => r.sinceMajor > current && r.sinceMajor <= SUPPORTED_TARGET_MAJOR),
    detectRulesAlreadyActive: ALL_RULES.filter((r) => r.sinceMajor <= current),
  };
}
