/**
 * CompatibilityKnowledgeBase — typed, validated facade over data/knowledge-base.json.
 *
 * This module reads from the single source of truth (knowledge-base.json) at runtime
 * and exposes a typed query API.  No KB data is duplicated inside this file.
 *
 * The detect-rule cross-reference (NX-R* → KB entry) is derived from the
 * `detectRuleIds` array already stored on each KB entry.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  loadKnowledgeBase,
  planMigration,
  type KbEntry,
  type KnowledgeBase,
} from '../kb/index.js';
import {
  CompatibilityRuleSchema,
  RuntimeVersionSchema,
  APIChangeSchema,
  type CompatibilityRule,
  type RuntimeVersion,
  type APIChange,
} from './types.js';
import { classificationToSeverity } from './risk.js';

// ---------------------------------------------------------------------------
// Static Node.js version metadata (derived from KB researchedMajors + public docs)
// ---------------------------------------------------------------------------

/** Static version metadata for all researched majors. */
const VERSION_METADATA: RuntimeVersion[] = [
  { major: 14, releaseDate: '2020-04-21', lts: true,  v8Version: '8.4',  npmMajor: 6, status: 'eol' },
  { major: 15, releaseDate: '2020-10-20', lts: false, v8Version: '8.6',  npmMajor: 7, status: 'eol' },
  { major: 16, releaseDate: '2021-04-20', lts: true,  v8Version: '9.4',  npmMajor: 7, status: 'eol' },
  { major: 17, releaseDate: '2021-10-19', lts: false, v8Version: '9.5',  npmMajor: 8, status: 'eol' },
  { major: 18, releaseDate: '2022-04-19', lts: true,  v8Version: '10.2', npmMajor: 8, status: 'maintenance' },
  { major: 19, releaseDate: '2022-10-18', lts: false, v8Version: '10.7', npmMajor: 8, status: 'eol' },
  { major: 20, releaseDate: '2023-04-18', lts: true,  v8Version: '11.3', npmMajor: 9, status: 'active' },
  { major: 21, releaseDate: '2023-10-17', lts: false, v8Version: '11.8', npmMajor: 10, status: 'eol' },
  { major: 22, releaseDate: '2024-04-24', lts: true,  v8Version: '12.4', npmMajor: 10, status: 'active' },
  { major: 23, releaseDate: '2024-10-16', lts: false, v8Version: '12.9', npmMajor: 10, status: 'eol' },
  { major: 24, releaseDate: '2025-05-06', lts: false, v8Version: '13.6', npmMajor: 11, status: 'current' },
  { major: 25, releaseDate: '2025-10-14', lts: false, v8Version: '14.0', npmMajor: 11, status: 'pending' },
  { major: 26, releaseDate: '2026-04-21', lts: false, v8Version: '14.0', npmMajor: 11, status: 'pending' },
];
const VERSION_MAP = new Map<number, RuntimeVersion>(VERSION_METADATA.map((v) => [v.major, v]));

// ---------------------------------------------------------------------------
// Conversion helpers
// ---------------------------------------------------------------------------

function kbEntryToRule(entry: KbEntry, autoFixAvailable: boolean): CompatibilityRule {
  const severity = classificationToSeverity(entry.classification);
  const sources = [entry.source].filter(Boolean);
  return {
    ruleId: entry.id,
    title: entry.title,
    action: entry.action,
    category: entry.category as CompatibilityRule['category'],
    severity,
    introducedIn: entry.introducedIn,
    scope: entry.scope,
    sources: sources.length > 0 ? sources : ['https://nodejs.org/en/blog/'],
    evidence: entry.evidence,
    detectRuleIds: entry.detectRuleIds ?? [],
    autoFixAvailable,
  };
}

// ---------------------------------------------------------------------------
// API change extraction helpers
// ---------------------------------------------------------------------------

const API_CHANGE_PATTERNS: Array<{
  kbIdPattern: RegExp;
  module: string;
  symbol: string;
  oldBehavior: string;
  newBehavior: string;
  deprecatedIn: number | null;
  removedIn: number | null;
  replacement: string | null;
}> = [
  {
    kbIdPattern: /KB-00[89]|KB-01[0-9]|KB-02[0-9]/,
    module: 'crypto',
    symbol: 'createCipher',
    oldBehavior: 'createCipher(algorithm, password) accepted legacy key derivation',
    newBehavior: 'Removed in Node 24; use createCipheriv with explicit IV',
    deprecatedIn: 10,
    removedIn: 24,
    replacement: 'crypto.createCipheriv',
  },
];

/** Build a minimal APIChange from a KB entry if it describes an API change. */
function entryToAPIChange(entry: KbEntry): APIChange | null {
  if (!['api-removal', 'deprecation'].includes(entry.category)) return null;
  if (entry.introducedIn === null) return null;

  // Try to extract module and symbol from the title (heuristic)
  // e.g. "crypto.createCipher removed" -> module=crypto, symbol=createCipher
  const moduleSymbolMatch = entry.title.match(/^(\w+)\.(\w+)/);
  if (!moduleSymbolMatch) return null;

  const [, mod, sym] = moduleSymbolMatch;
  return {
    module: mod!,
    symbol: sym!,
    oldBehavior: `Used in Node.js before ${entry.introducedIn}`,
    newBehavior: entry.action,
    introducedIn: entry.introducedIn,
    deprecatedIn: null,
    removedIn: entry.category === 'api-removal' ? entry.introducedIn : null,
    replacement: null,
    migrationNote: entry.action,
    sourceRuleId: entry.id,
  };
}

// ---------------------------------------------------------------------------
// CompatibilityKnowledgeBase singleton
// ---------------------------------------------------------------------------

export class CompatibilityKnowledgeBase {
  private readonly kb: KnowledgeBase;
  /** Set of recipe IDs known to provide auto-fix. Populated lazily. */
  private autoFixIds: Set<string> = new Set();

  constructor(kb?: KnowledgeBase) {
    this.kb = kb ?? loadKnowledgeBase();
  }

  /** Register the set of recipe IDs that provide automatic fixes. */
  registerAutoFixRecipeIds(ids: string[]): void {
    this.autoFixIds = new Set(ids);
  }

  /**
   * Returns every CompatibilityRule relevant to the transition [fromMajor → toMajor].
   *
   * Reuses planMigration() hop logic so there is a single source of truth for
   * which entries apply to which hop.
   */
  getRules(fromMajor: number, toMajor: number): CompatibilityRule[] {
    const plan = planMigration(fromMajor, toMajor, this.kb);
    const rules: CompatibilityRule[] = [];

    for (const entry of [...plan.entries, ...plan.continuous]) {
      const hasAutoFix = entry.detectRuleIds.some((id) => this.autoFixIds.has(id));
      rules.push(kbEntryToRule(entry, hasAutoFix));
    }

    return rules;
  }

  /**
   * Explain a single rule by ID.
   * Accepts both "KB-nnn" and "NX-Rnnn" identifiers.
   * Returns undefined if the ID is not found.
   */
  explainRule(id: string): CompatibilityRule | undefined {
    // KB-nnn direct lookup
    const byKbId = this.kb.entries.find((e) => e.id === id);
    if (byKbId) return kbEntryToRule(byKbId, false);

    // NX-Rnnn: find KB entries that reference this detect rule
    const byDetectId = this.kb.entries.find((e) => e.detectRuleIds.includes(id));
    if (byDetectId) return kbEntryToRule(byDetectId, false);

    return undefined;
  }

  /**
   * Returns API changes (api-removal or deprecation entries) for the given module
   * within the version range [fromMajor → toMajor].
   */
  getAPIChanges(module: string, fromMajor: number, toMajor: number): APIChange[] {
    const plan = planMigration(fromMajor, toMajor, this.kb);
    const changes: APIChange[] = [];

    for (const entry of plan.entries) {
      if (!['api-removal', 'deprecation'].includes(entry.category)) continue;
      const change = entryToAPIChange(entry);
      if (!change) continue;
      if (change.module.toLowerCase() !== module.toLowerCase()) continue;
      changes.push(change);
    }

    return changes;
  }

  /**
   * Returns static version metadata for a Node.js major, or undefined if unresearched.
   */
  getVersionMetadata(major: number): RuntimeVersion | undefined {
    return VERSION_MAP.get(major);
  }

  /**
   * Validates every KB entry against CompatibilityRuleSchema.
   * Used in tests and dev-mode startup.
   */
  validateAll(): { valid: number; invalid: number; errors: string[] } {
    let valid = 0;
    let invalid = 0;
    const errors: string[] = [];

    for (const entry of this.kb.entries) {
      const result = CompatibilityRuleSchema.safeParse(kbEntryToRule(entry, false));
      if (result.success) {
        valid++;
      } else {
        invalid++;
        const issues = result.error.issues.map((i) => `  [${entry.id}] ${i.path.join('.')}: ${i.message}`);
        errors.push(...issues);
      }
    }

    return { valid, invalid, errors };
  }

  /**
   * Returns a string warning for second-hand evidence entries.
   * Used by explainRule() output and the CLI explain command.
   */
  evidenceWarning(rule: CompatibilityRule): string | null {
    if (rule.evidence === 'second-hand') {
      return `⚠  Evidence is SECOND-HAND for ${rule.ruleId}. This entry has not been verified against official Node.js release notes. A human must confirm it before relying on it.`;
    }
    return null;
  }

  /** All researched major versions. */
  researchedMajors(): number[] {
    return this.kb.researchedMajors;
  }

  /** The date the KB was last checked. */
  checkedOn(): string {
    return this.kb.checkedOn;
  }
}

// Singleton instance for use by CLI and analyzer
let _instance: CompatibilityKnowledgeBase | null = null;
export function getCompatKB(): CompatibilityKnowledgeBase {
  if (!_instance) _instance = new CompatibilityKnowledgeBase();
  return _instance;
}
