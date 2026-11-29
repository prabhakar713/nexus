/**
 * Migration Coverage Explorer (Phase 10 Stage F).
 *
 * Explains honestly what NEXUS can migrate automatically, what is partial or
 * manual-only, and what is unsupported across Node versions, frameworks,
 * package managers, languages, module systems, and risk levels.
 */

import { allRecipeMetas, selectRecipesForTransition, type RecipeListing } from '../recipes/all.js';
import { ECOSYSTEM_COMPAT_MATRIX, type EcosystemCompatEntry } from './ecosystem-matrix.js';
import { resolveVersionTransition, type VersionTransitionAssessment } from './version-model.js';

export interface CoverageExplorerFilters {
  fromMajor?: number;
  toMajor?: number;
  framework?: string;
  packageManager?: 'npm' | 'yarn' | 'pnpm' | 'bun' | string;
  language?: 'js' | 'ts';
  moduleSystem?: 'commonjs' | 'esm' | 'hybrid';
  risk?: 'low' | 'medium' | 'high';
}

export interface MigrationCoverageReport {
  versionTransition: VersionTransitionAssessment;
  packageManagerSupported: boolean;
  automatedRecipes: RecipeListing[];
  ecosystemAutomated: EcosystemCompatEntry[];
  manualOrPartialEcosystem: EcosystemCompatEntry[];
  unsupportedScenarios: string[];
  knownLimitations: string[];
}

const SUPPORTED_PACKAGE_MANAGERS = new Set(['npm', 'yarn', 'pnpm']);

export function exploreMigrationCoverage(filters: CoverageExplorerFilters = {}): MigrationCoverageReport {
  const fromMajor = filters.fromMajor ?? 18;
  const toMajor = filters.toMajor ?? 24;
  const versionTransition = resolveVersionTransition(fromMajor, toMajor);
  const pm = (filters.packageManager ?? 'npm').toLowerCase();
  const packageManagerSupported = SUPPORTED_PACKAGE_MANAGERS.has(pm);

  const allMetas = allRecipeMetas();
  let selectedIds: Set<string>;
  if (versionTransition.supported) {
    selectedIds = new Set(
      selectRecipesForTransition(fromMajor, toMajor, { includeConfig: true, includeDeprecated: true }).map((r) => r.id),
    );
  } else {
    selectedIds = new Set();
  }

  let automatedRecipes = allMetas.filter((m) => selectedIds.has(m.id));
  if (filters.risk) {
    automatedRecipes = automatedRecipes.filter((r) => r.risk === filters.risk);
  }
  if (filters.framework) {
    const fw = filters.framework.toLowerCase();
    automatedRecipes = automatedRecipes.filter(
      (r) => r.frameworks?.some((f) => f.toLowerCase().includes(fw)) || r.id.toLowerCase().includes(fw),
    );
  }

  let eco = ECOSYSTEM_COMPAT_MATRIX;
  if (filters.framework) {
    const fw = filters.framework.toLowerCase();
    eco = eco.filter((e) => e.name.toLowerCase().includes(fw));
  }

  const ecosystemAutomated = eco.filter((e) => Boolean(e.recipeId));
  const manualOrPartialEcosystem = eco.filter((e) => !e.recipeId);

  const unsupportedScenarios: string[] = [];
  if (!versionTransition.supported && versionTransition.unsupportedReason) {
    unsupportedScenarios.push(versionTransition.unsupportedReason);
  }
  if (!packageManagerSupported) {
    unsupportedScenarios.push(`Package manager "${pm}" is unsupported (supported: npm, yarn, pnpm).`);
  }

  return {
    versionTransition,
    packageManagerSupported,
    automatedRecipes,
    ecosystemAutomated,
    manualOrPartialEcosystem,
    unsupportedScenarios,
    knownLimitations: [
      'Complex runtime behavior changes (e.g., OpenSSL 3 cipher policy, native C++ V8 ABI addons) require runtime verification and manual review.',
      'Koa and Next.js recipes emit REVIEW diagnostics rather than rewriting application routing.',
    ],
  };
}
