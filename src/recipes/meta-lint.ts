/**
 * Recipe registry metadata meta-linter (adapted from OpenRewrite rewrite-rewrite).
 */

export interface RecipeMetaLike {
  id: string;
  description: string;
  appliesTo: number;
}

export type MetaLintCode =
  | 'DUPLICATE_RECIPE_ID'
  | 'EMPTY_DESCRIPTION'
  | 'DESCRIPTION_NO_PERIOD'
  | 'INVALID_APPLIES_TO';

export interface MetaLintIssue {
  id: string;
  code: MetaLintCode;
  message: string;
}

export interface MetaLintResult {
  checked: number;
  issues: MetaLintIssue[];
}

export function lintRecipeRegistry(recipes: readonly RecipeMetaLike[]): MetaLintResult {
  const seen = new Set<string>();
  const issues: MetaLintIssue[] = [];

  for (const r of recipes) {
    if (seen.has(r.id)) {
      issues.push({ id: r.id, code: 'DUPLICATE_RECIPE_ID', message: `Duplicate recipe id: ${r.id}` });
    }
    seen.add(r.id);

    const desc = (r.description ?? '').trim();
    if (desc.length === 0) {
      issues.push({ id: r.id, code: 'EMPTY_DESCRIPTION', message: `Recipe ${r.id} has an empty description` });
    } else if (!desc.endsWith('.')) {
      issues.push({ id: r.id, code: 'DESCRIPTION_NO_PERIOD', message: `Recipe ${r.id} description should end with a period` });
    }

    if (!Number.isInteger(r.appliesTo) || r.appliesTo < 1 || r.appliesTo > 99) {
      issues.push({ id: r.id, code: 'INVALID_APPLIES_TO', message: `Recipe ${r.id} has invalid appliesTo: ${r.appliesTo}` });
    }
  }

  return { checked: recipes.length, issues };
}
