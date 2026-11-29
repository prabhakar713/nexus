/**
 * Pre-flight recipe conflict detector (Prompt 4 Section 9).
 *
 * Detects:
 *   1. Unknown recipe IDs
 *   2. Duplicate recipe selections
 *   3. Circular composite recipe dependencies
 *   4. AST edit-range collisions when a project directory is supplied
 */

import path from 'node:path';
import { getRecipeCatalog } from '../recipes/catalog.js';
import { resolveRecipes } from '../recipes/all.js';
import { listSourceFiles, readSourceFile } from './files.js';
import { newAnalysisProject } from './project.js';
import { evaluatePreconditions, safeEdits } from './recipe.js';

export type ConflictKind =
  | 'unknown-recipe'
  | 'duplicate-recipe'
  | 'circular-dependency'
  | 'mutual-exclusion'
  | 'precondition-failed'
  | 'edit-overlap';

export interface RecipeConflict {
  kind: ConflictKind;
  recipes: string[];
  file?: string;
  line?: number;
  message: string;
}

export interface ConflictReport {
  recipeIds: string[];
  expandedIds: string[];
  conflicts: RecipeConflict[];
  hasConflicts: boolean;
}

export async function detectRecipeConflicts(recipeIds: string[], dir?: string): Promise<ConflictReport> {
  const catalog = getRecipeCatalog();
  const conflicts: RecipeConflict[] = [];
  const seen = new Set<string>();
  const expandedIds: string[] = [];

  for (const id of recipeIds) {
    if (seen.has(id)) {
      conflicts.push({
        kind: 'duplicate-recipe',
        recipes: [id],
        message: `Recipe "${id}" was selected more than once.`,
      });
      continue;
    }
    seen.add(id);

    try {
      const leaves = catalog.expandComposite(id);
      for (const leaf of leaves) {
        if (!expandedIds.includes(leaf)) expandedIds.push(leaf);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      conflicts.push({
        kind: msg.includes('Circular') ? 'circular-dependency' : 'unknown-recipe',
        recipes: [id],
        message: msg,
      });
    }
  }

  if (expandedIds.length > 0 && conflicts.every((c) => c.kind === 'duplicate-recipe')) {
    const { code } = resolveRecipes(expandedIds);
    // Check mutual exclusion (`conflictsWith`) among selected code recipes
    const selectedSet = new Set(code.map((r) => r.id));
    for (const r of code) {
      for (const excl of r.conflictsWith ?? []) {
        if (selectedSet.has(excl)) {
          conflicts.push({
            kind: 'mutual-exclusion',
            recipes: [r.id, excl],
            message: `Recipe "${r.id}" conflicts with "${excl}" (mutually exclusive).`,
          });
        }
      }
    }
    if (dir && code.length > 1) {
      const absDir = path.resolve(dir);
      const files = await listSourceFiles(absDir);
      const project = newAnalysisProject();
      for (const rel of files) {
        const read = readSourceFile(path.join(absDir, rel));
        if (read.status !== 'ok') continue;
        const sf = project.createSourceFile(rel, read.text, { overwrite: true });
        const spans: Array<{ recipeId: string; start: number; end: number; line: number }> = [];
        for (const r of code) {
          const sites = r.analyse(sf);
          for (const s of sites) {
            if (s.confidence !== 'SAFE') continue;
            for (const ed of s.edits) {
              spans.push({ recipeId: r.id, start: ed.start, end: ed.end, line: s.startLine });
            }
          }
        }
        spans.sort((a, b) => a.start - b.start || a.end - b.end);
        for (let i = 1; i < spans.length; i++) {
          const prev = spans[i - 1]!;
          const cur = spans[i]!;
          if (cur.start < prev.end && prev.recipeId !== cur.recipeId) {
            conflicts.push({
              kind: 'edit-overlap',
              recipes: [prev.recipeId, cur.recipeId],
              file: rel,
              line: cur.line,
              message: `Recipes "${prev.recipeId}" and "${cur.recipeId}" produce overlapping edits in ${rel}:${cur.line}.`,
            });
          }
        }
      }
    }
  }

  return {
    recipeIds,
    expandedIds,
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}
