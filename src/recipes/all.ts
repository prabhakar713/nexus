import { RECIPES, getRecipe } from './index.js';
import { CONFIG_RECIPES, getConfigRecipe, isConfigRecipeId } from './config/index.js';
import type { Recipe, Risk } from '../core/recipe.js';
import type { ConfigRecipe } from './config/types.js';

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
}

/** Metadata of every recipe, code first then config, each group in registry order. */
export function allRecipeMetas(): RecipeListing[] {
  const code = RECIPES.map((r): RecipeListing => ({ id: r.id, description: r.description, appliesTo: r.appliesTo, risk: r.risk, bankingSensitive: r.bankingSensitive, kind: 'code', ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}) }));
  const config = CONFIG_RECIPES.map((r): RecipeListing => ({ id: r.id, description: r.description, appliesTo: r.appliesTo, risk: r.risk, bankingSensitive: r.bankingSensitive, kind: 'config', ...(r.outputFloor ? { outputFloor: r.outputFloor } : {}) }));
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
  opts: { includeConfig?: boolean } = {},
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

/** Resolve ids that may mix code and config recipes. Throws "Unknown recipe" before anything runs. Order of each group follows the ids. */
export function resolveRecipes(ids: string[]): ResolvedRecipes {
  const code: Recipe[] = [];
  const config: ConfigRecipe[] = [];
  for (const id of ids) {
    if (isConfigRecipeId(id)) config.push(getConfigRecipe(id));
    else code.push(getRecipe(id));
  }
  return { code, config };
}
