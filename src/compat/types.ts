/**
 * Zod schemas for the Compatibility Intelligence Engine (Prompt 3).
 *
 * These types are a typed facade over the existing knowledge-base.json entries
 * and src/detect NX-R* rules — no data is duplicated or invented here.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// RuntimeVersion
// ---------------------------------------------------------------------------

export const RuntimeVersionSchema = z.object({
  /** Node.js major version number. */
  major: z.number().int().positive(),
  /** ISO-8601 release date string (approximate for odd/non-LTS releases). */
  releaseDate: z.string(),
  /** Whether this major has or had LTS status. */
  lts: z.boolean(),
  /** V8 engine major.minor (e.g. "11.3"). May be empty string when unresearched. */
  v8Version: z.string(),
  /** Bundled npm major version. May be 0 when unresearched. */
  npmMajor: z.number().int().nonnegative(),
  /** 'active' | 'maintenance' | 'eol' | 'current' | 'pending' */
  status: z.enum(['active', 'maintenance', 'eol', 'current', 'pending']),
});
export type RuntimeVersion = z.infer<typeof RuntimeVersionSchema>;

// ---------------------------------------------------------------------------
// CompatibilityRule
// ---------------------------------------------------------------------------

export const CompatibilityRuleCategorySchema = z.enum([
  'behaviour',
  'api-removal',
  'deprecation',
  'tooling',
  'platform',
  'security',
  'runtime',
  'module-system',
]);
export type CompatibilityRuleCategory = z.infer<typeof CompatibilityRuleCategorySchema>;

export const SeveritySchema = z.enum(['must-fix', 'requires-testing', 'verify', 'recommended']);
export type CompatSeverity = z.infer<typeof SeveritySchema>;

export const EvidenceSchema = z.enum(['verified', 'second-hand']);
export type Evidence = z.infer<typeof EvidenceSchema>;

export const CompatibilityRuleSchema = z.object({
  /**
   * Unique rule ID.
   * KB entries use "KB-nnn"; detect rules use "NX-Rnnn"; combined rules can use either.
   */
  ruleId: z.string().regex(/^(KB-\d+|NX-R\d+)$/),
  /** Human-readable title. */
  title: z.string().min(1),
  /** Longer description / action to take. */
  action: z.string(),
  /** Taxonomic category of the change. */
  category: CompatibilityRuleCategorySchema,
  /** How serious the impact is. Maps from KB classification: must-fix, requires-testing, verify, recommended. */
  severity: SeveritySchema,
  /**
   * Node.js major versions that introduced this rule (null for continuous-scope rules).
   * A rule with introducedIn=20 is relevant for any transition that crosses Node 20.
   */
  introducedIn: z.number().int().positive().nullable(),
  /** Scope of the rule: 'major' means it fires when introducedIn is crossed; 'continuous' always fires. */
  scope: z.enum(['major', 'continuous']),
  /** Official source URL(s). */
  sources: z.array(z.string().url()).min(1),
  /** Evidence quality. second-hand entries carry a warning. */
  evidence: EvidenceSchema,
  /** IDs of AST detect rules that surface this in source code (may be empty). */
  detectRuleIds: z.array(z.string()),
  /** Whether an automatic recipe fix is available for this rule. */
  autoFixAvailable: z.boolean(),
});
export type CompatibilityRule = z.infer<typeof CompatibilityRuleSchema>;

// ---------------------------------------------------------------------------
// APIChange
// ---------------------------------------------------------------------------

export const APIChangeSchema = z.object({
  /** Node.js built-in module name (e.g. 'crypto', 'fs', 'util'). */
  module: z.string().min(1),
  /** Symbol name within the module (e.g. 'createCipher', 'isArray'). */
  symbol: z.string().min(1),
  /** Short description of the old behaviour. */
  oldBehavior: z.string(),
  /** Short description of the new behaviour. */
  newBehavior: z.string(),
  /** Node.js major where this changed. */
  introducedIn: z.number().int().positive(),
  /** Node.js major where the symbol was deprecated (null = not deprecated separately). */
  deprecatedIn: z.number().int().positive().nullable(),
  /** Node.js major where the symbol was removed (null = not yet removed). */
  removedIn: z.number().int().positive().nullable(),
  /** Replacement API, if one exists. */
  replacement: z.string().nullable(),
  /** Migration instructions. */
  migrationNote: z.string(),
  /** Source KB or rule ID. */
  sourceRuleId: z.string(),
});
export type APIChange = z.infer<typeof APIChangeSchema>;

// ---------------------------------------------------------------------------
// MigrationRecommendation
// ---------------------------------------------------------------------------

export const RiskLevelSchema = z.enum(['Critical', 'High', 'Medium', 'Low', 'Informational']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const MigrationRecommendationSchema = z.object({
  /** Unique ID within a report (e.g. "REC-001"). */
  id: z.string(),
  /** The KB or detect rule that generated this recommendation. */
  ruleId: z.string(),
  /** Human-readable title. */
  title: z.string(),
  /** File path relative to the scanned directory, or null for project-level recommendations. */
  filePath: z.string().nullable(),
  /** Source line number within filePath, or null. */
  line: z.number().int().nonnegative().nullable(),
  /** Raw severity from the detect rule or KB classification. */
  severity: SeveritySchema,
  /** Composite risk level (severity × confidence). */
  riskLevel: RiskLevelSchema,
  /** Whether an automatic recipe fix is available. */
  autoFix: z.boolean(),
  /** What the engineer should do. */
  action: z.string(),
  /** Official reference URL. */
  source: z.string(),
  /** Evidence quality — second-hand entries show a warning. */
  evidence: EvidenceSchema,
});
export type MigrationRecommendation = z.infer<typeof MigrationRecommendationSchema>;

// ---------------------------------------------------------------------------
// CompatAnalysisResult — top-level output of analyzeCompatibility()
// ---------------------------------------------------------------------------

export const CompatAnalysisSummarySchema = z.object({
  critical: z.number().int().nonnegative(),
  high: z.number().int().nonnegative(),
  medium: z.number().int().nonnegative(),
  low: z.number().int().nonnegative(),
  informational: z.number().int().nonnegative(),
  autoFixable: z.number().int().nonnegative(),
  manualOnly: z.number().int().nonnegative(),
});
export type CompatAnalysisSummary = z.infer<typeof CompatAnalysisSummarySchema>;

export const CompatAnalysisResultSchema = z.object({
  schema: z.literal(1),
  dir: z.string(),
  fromMajor: z.number().int().positive(),
  toMajor: z.number().int().positive(),
  generatedAt: z.string(),
  rules: z.array(CompatibilityRuleSchema),
  findings: z.array(MigrationRecommendationSchema),
  recipes: z.array(z.string()),
  summary: CompatAnalysisSummarySchema,
});
export type CompatAnalysisResult = z.infer<typeof CompatAnalysisResultSchema>;
