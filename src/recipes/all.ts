import { RECIPES, getRecipe } from './index.js';
import { CONFIG_RECIPES, getConfigRecipe, isConfigRecipeId } from './config/index.js';
import { tsconfigNodeNextRecipe } from './config/tsconfig-nodenext.js';
import { eslintFlatConfigRecipe } from './config/eslint-flat-config.js';
import { gitlabCiNodeImageRecipe } from './config/gitlab-ci-node-image.js';
import { githubActionNodeRuntimeRecipe } from './config/github-action-node-runtime.js';
import { jenkinsfileNodeImageRecipe } from './config/jenkinsfile-node-image.js';
import { nodeProtocolRecipe } from './node-protocol.js';
import { addParseIntRadixRecipe } from './add-parse-int-radix.js';
import { modernizeOctalLiteralsRecipe } from './modernize-octal-literals.js';
import { modernizeOctalEscapeSequencesRecipe } from './modernize-octal-escape-sequences.js';
import { exportAssignmentToExportDefaultRecipe } from './export-assignment-to-export-default.js';
import { preferOptionalChainRecipe } from './prefer-optional-chain.js';
import { useObjectPropertyShorthandRecipe } from './use-object-property-shorthand.js';
import { removeDuplicateObjectKeysRecipe } from './remove-duplicate-object-keys.js';
import { orderImportsRecipe } from './order-imports.js';
import { indexOfToIncludesRecipe } from './indexof-to-includes.js';
import { booleanChecksNotInvertedRecipe } from './boolean-checks-not-inverted.js';
import { removeRedundantElseRecipe } from './remove-redundant-else.js';
import { allBranchesIdenticalRecipe } from './all-branches-identical.js';
import { mergeCollapsibleIfRecipe } from './merge-collapsible-if.js';
import { simplifyIfReturnBoolRecipe } from './simplify-if-return-bool.js';
import { utilLogToConsoleLogRecipe } from './util-log-to-console-log.js';
import { fsRmdirRecursiveRecipe } from './fs-rmdir-recursive.js';
import type { Recipe, Risk, SemanticFixTier } from '../core/recipe.js';
import type { ConfigRecipe } from './config/types.js';

const OPT_IN_RECIPES: Recipe[] = [
  nodeProtocolRecipe,
  addParseIntRadixRecipe,
  modernizeOctalLiteralsRecipe,
  modernizeOctalEscapeSequencesRecipe,
  exportAssignmentToExportDefaultRecipe,
  preferOptionalChainRecipe,
  useObjectPropertyShorthandRecipe,
  removeDuplicateObjectKeysRecipe,
  orderImportsRecipe,
  indexOfToIncludesRecipe,
  booleanChecksNotInvertedRecipe,
  removeRedundantElseRecipe,
  allBranchesIdenticalRecipe,
  mergeCollapsibleIfRecipe,
  simplifyIfReturnBoolRecipe,
  utilLogToConsoleLogRecipe,
  fsRmdirRecursiveRecipe,
];
const OPT_IN_CONFIG_RECIPES: ConfigRecipe[] = [
  tsconfigNodeNextRecipe,
  eslintFlatConfigRecipe,
  gitlabCiNodeImageRecipe,
  githubActionNodeRuntimeRecipe,
  jenkinsfileNodeImageRecipe,
];

/**
 * Code recipes (src/recipes/index.ts) and config recipes (src/recipes/config) in one place (T36).
 * RECIPES stays the code list; this module is what the runner and the `recipes` command use to resolve any id.
 */
export interface RecipeListing {
  id: string;
  description: string;
  appliesTo: number;
  risk: Risk;
  bankingSensitive: boolean;
  /** 'code' for a recipe that rewrites source files, 'config' for one that rewrites Dockerfile, package.json, .nvmrc, YAML pipelines. */
  kind: 'code' | 'config';
  outputFloor?: string;
  frameworks?: string[];
  dependsOn?: string[];
  conflictsWith?: string[];
  priority?: number;
  fixTier?: SemanticFixTier;
}

/** Metadata of every recipe, code first then config, each group in registry order. */
export function allRecipeMetas(): RecipeListing[] {
  const code = RECIPES.map((r): RecipeListing => ({
    id: r.id,
    description: r.description,
    appliesTo: r.appliesTo,
    risk: r.risk,
    bankingSensitive: r.bankingSensitive,
    kind: 'code',
    ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}),
    ...(r.frameworks ? { frameworks: r.frameworks } : {}),
    ...(r.dependsOn ? { dependsOn: r.dependsOn } : {}),
    ...(r.conflictsWith ? { conflictsWith: r.conflictsWith } : {}),
    ...(r.priority !== undefined ? { priority: r.priority } : {}),
    ...(r.fixTier ? { fixTier: r.fixTier } : {}),
  }));
  const config = CONFIG_RECIPES.map((r): RecipeListing => ({ id: r.id, description: r.description, appliesTo: r.appliesTo, risk: r.risk, bankingSensitive: r.bankingSensitive, kind: 'config', ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}) }));
  return [...code, ...config];
}

/** Opt-in advanced recipes (not in the frozen T36 core list, but resolvable by ID). */
export function optInRecipeMetas(): RecipeListing[] {
  const code = OPT_IN_RECIPES.map((r): RecipeListing => ({
    id: r.id,
    description: r.description,
    appliesTo: r.appliesTo,
    risk: r.risk,
    bankingSensitive: r.bankingSensitive,
    kind: 'code',
    ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}),
    ...(r.frameworks ? { frameworks: r.frameworks } : {}),
    ...(r.dependsOn ? { dependsOn: r.dependsOn } : {}),
    ...(r.conflictsWith ? { conflictsWith: r.conflictsWith } : {}),
    ...(r.priority !== undefined ? { priority: r.priority } : {}),
    ...(r.fixTier ? { fixTier: r.fixTier } : {}),
  }));
  const config = OPT_IN_CONFIG_RECIPES.map((r): RecipeListing => ({
    id: r.id,
    description: r.description,
    appliesTo: r.appliesTo,
    risk: r.risk,
    bankingSensitive: r.bankingSensitive,
    kind: 'config',
    ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}),
  }));
  return [...code, ...config];
}

export function allRecipeIds(): string[] {
  return allRecipeMetas().map((m) => m.id);
}

export interface SelectedRecipe {
  id: string;
  kind: 'code' | 'config';
  appliesTo: number;
  reason: string;
}

/**
 * Select and order recipes for an arbitrary Node.js version transition (`from -> to`), explaining why each was chosen.
 */
export function selectRecipesForTransition(
  from: number,
  to: number,
  opts: { includeConfig?: boolean; includeDeprecated?: boolean } = {},
): SelectedRecipe[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from) {
    throw new Error('from and to must be integers with to greater than from');
  }
  const selected: SelectedRecipe[] = [];
  for (const r of RECIPES) {
    if (r.appliesTo > from && r.appliesTo <= to) {
      selected.push({ id: r.id, kind: 'code', appliesTo: r.appliesTo, reason: `Applies at Node ${r.appliesTo} (within ${from} -> ${to})` });
    } else if (r.affects?.includes(from)) {
      selected.push({ id: r.id, kind: 'code', appliesTo: r.appliesTo, reason: `Affects Node ${from} services upgrading to ${to}` });
    } else if (opts.includeDeprecated && r.appliesTo <= to) {
      selected.push({ id: r.id, kind: 'code', appliesTo: r.appliesTo, reason: `Deprecated-API sweep for Node <= ${to} (from ${from} -> ${to})` });
    }
  }
  if (opts.includeConfig) {
    for (const c of CONFIG_RECIPES) {
      if (c.appliesTo > from && c.appliesTo <= to) {
        selected.push({ id: c.id, kind: 'config', appliesTo: c.appliesTo, reason: `Config target Node ${c.appliesTo} (within ${from} -> ${to})` });
      }
    }
  }
  return selected.sort((a, b) => a.appliesTo - b.appliesTo || a.id.localeCompare(b.id));
}

export interface ResolvedRecipes { code: Recipe[]; config: ConfigRecipe[] }

/**
 * Topologically order recipes respecting `dependsOn` edges, breaking ties by `priority` (desc), `appliesTo` (asc), and `id`.
 * Throws on circular dependencies among the provided recipes.
 */
export function orderRecipesByDependency<T extends { id: string; dependsOn?: string[]; priority?: number; appliesTo?: number }>(recipes: T[]): T[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const r of recipes) {
    inDegree.set(r.id, 0);
    adj.set(r.id, []);
  }
  for (const r of recipes) {
    for (const dep of r.dependsOn ?? []) {
      if (!byId.has(dep)) continue;
      adj.get(dep)!.push(r.id);
      inDegree.set(r.id, (inDegree.get(r.id) ?? 0) + 1);
    }
  }
  const cmp = (a: T, b: T) =>
    (b.priority ?? 0) - (a.priority ?? 0) ||
    (a.appliesTo ?? 0) - (b.appliesTo ?? 0) ||
    a.id.localeCompare(b.id);
  const queue = recipes.filter((r) => (inDegree.get(r.id) ?? 0) === 0).sort(cmp);
  const ordered: T[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    ordered.push(cur);
    for (const nextId of adj.get(cur.id) ?? []) {
      const deg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) {
        queue.push(byId.get(nextId)!);
        queue.sort(cmp);
      }
    }
  }
  if (ordered.length !== recipes.length) {
    const remaining = recipes.filter((r) => !ordered.includes(r)).map((r) => r.id);
    throw new Error(`Circular recipe dependency detected involving: ${remaining.join(', ')}`);
  }
  return ordered;
}

/** Resolve ids that may mix code, opt-in advanced, and config recipes. Throws "Unknown recipe" before anything runs. Order of each group follows the ids. */
export function resolveRecipes(ids: string[]): ResolvedRecipes {
  const code: Recipe[] = [];
  const config: ConfigRecipe[] = [];
  for (const id of ids) {
    if (isConfigRecipeId(id)) {
      config.push(getConfigRecipe(id));
    } else {
      const optInCfg = OPT_IN_CONFIG_RECIPES.find((r) => r.id === id);
      if (optInCfg) {
        config.push(optInCfg);
      } else {
        const optIn = OPT_IN_RECIPES.find((r) => r.id === id);
        code.push(optIn ?? getRecipe(id));
      }
    }
  }
  return { code, config };
}
