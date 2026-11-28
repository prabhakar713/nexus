import { readFileSync } from 'node:fs';
import { TARGET_MAJOR } from '../core/target.js';

export type Classification = 'must-fix' | 'requires-testing' | 'recommended' | 'no-action';
export interface KbEntry {
  id: string; title: string; introducedIn: number | null; scope: 'major' | 'continuous';
  category: string; classification: Classification; evidence: 'verified' | 'second-hand';
  source: string; detectRuleIds: string[]; action: string;
}
export interface KnowledgeBase { schema: number; checkedOn: string; researchedMajors: number[]; note: string; entries: KbEntry[] }

export function loadKnowledgeBase(): KnowledgeBase {
  return JSON.parse(readFileSync(new URL('../../data/knowledge-base.json', import.meta.url), 'utf8')) as KnowledgeBase;
}

/** Optional per-entry research detail (T26): official wording, detect pattern, rewrite safety, unconfirmed points. */
export interface KbDetail {
  key: string; title: string;
  firstSeenInMajor?: number | null; affectsSourceMajors?: number[];
  officialWording: string; landedIn?: string;
  staticallyDetectable?: string; detectPattern?: string;
  autoRewriteSafe?: string; autoRewriteNote?: string;
  unconfirmed?: string[]; deprecationCodes?: string[];
  relatedExistingKb?: string[]; flagOrDeploymentDependent?: string;
  supportingSources?: string[]; promotesExistingKb?: string[]; beyondTarget24?: boolean;
}
export interface KbDetails { schema: number; checkedOn: string; note: string; entries: Record<string, KbDetail> }

export function loadKbDetails(): KbDetails {
  return JSON.parse(readFileSync(new URL('../../data/knowledge-base-details.json', import.meta.url), 'utf8')) as KbDetails;
}

/** Every major a service may be on today and still have a supported path to Node 24. Includes 14, 16, 18, 20 and 22. */
export const SUPPORTED_SOURCE_MAJORS: number[] = [14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
export const SUPPORTED_TARGET_MAJOR = TARGET_MAJOR;

export interface UpgradeSupport {
  supported: boolean;
  sources: number[];
  target: number;
  note: string;
}

export function upgradeSupport(from: number, to: number): UpgradeSupport {
  const supported = SUPPORTED_SOURCE_MAJORS.includes(from) && to === SUPPORTED_TARGET_MAJOR;
  return {
    supported,
    sources: SUPPORTED_SOURCE_MAJORS,
    target: SUPPORTED_TARGET_MAJOR,
    note: supported
      ? `Node ${from} to Node ${to} is a supported upgrade. Every major from ${from + 1} through ${to} is evaluated, so a jump across 16, 18, 20 or 22 is not skipped.`
      : `Supported upgrades are from Node ${SUPPORTED_SOURCE_MAJORS.join(', ')} to Node ${SUPPORTED_TARGET_MAJOR}.`,
  };
}

export interface MigrationPlan {
  from: number; to: number;
  majorsEvaluated: number[];
  entries: KbEntry[];
  continuous: KbEntry[];
  /** Majors in the range that have no knowledge-base entry. They are not guaranteed to be change-free. */
  majorsWithoutEntries: number[];
  /** Majors above the researched range; never guessed. */
  unresearchedMajors: number[];
  checkedOn: string;
  upgrade: UpgradeSupport;
}

/**
 * Evaluate every major after `from`, up to and including `to`.
 * A service on 14, 16, 18, 20 or 22 (or any major from 14 through 23) targeting 24
 * evaluates every major in between, not only the two endpoints. 18 to 24 is 19 through 24.
 */
export function planMigration(from: number, to: number, kb: KnowledgeBase = loadKnowledgeBase()): MigrationPlan {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to <= from) throw new Error('from and to must be integers with to greater than from');
  const majorsEvaluated: number[] = [];
  for (let m = from + 1; m <= to; m++) majorsEvaluated.push(m);
  const maxResearched = Math.max(...kb.researchedMajors);
  const entries = kb.entries.filter((e) => e.scope === 'major' && e.introducedIn !== null && e.introducedIn > from && e.introducedIn <= to);
  const continuous = kb.entries.filter((e) => e.scope === 'continuous');
  const majorsWithEntries = new Set(entries.map((e) => e.introducedIn));
  return {
    from, to, majorsEvaluated, entries, continuous,
    majorsWithoutEntries: majorsEvaluated.filter((m) => m <= maxResearched && !majorsWithEntries.has(m)),
    unresearchedMajors: majorsEvaluated.filter((m) => m > maxResearched),
    checkedOn: kb.checkedOn,
    upgrade: upgradeSupport(from, to),
  };
}
