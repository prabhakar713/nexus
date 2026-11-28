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
