import type { Site } from '../../core/edit.js';
import { applyOutputFloor, type Risk, type RecipeContext } from '../../core/recipe.js';

/**
 * Config recipes (T36): non-code files (Dockerfile, package.json, .nvmrc, YAML pipelines) are edited by ordinary recipes
 * that obey the same guards as code recipes. A config recipe is a PURE function of (file path, file text, project context):
 * it returns sites with range-bounded edits against the ORIGINAL text, so CRLF, quoting, comments and key order stay byte-identical.
 * It never reads or writes a file (test/sandbox.test.ts scans src/recipes/config too). The runner lists the files, reads them,
 * strips a byte-order mark, verifies and writes.
 */
export interface ConfigFile {
  /** Project-relative path. May use backslashes (Windows): a recipe normalises it itself. */
  path: string;
  /** The file text WITHOUT a byte-order mark. Offsets in the returned edits refer to this text. */
  text: string;
}

export interface ConfigRecipe {
  id: string;
  description: string;
  /** Node.js major in which the old setting stopped working (informational; same meaning as Recipe.appliesTo). */
  appliesTo: number;
  risk: Risk;
  bankingSensitive: boolean;
  /** Lowest Node semver on which the REPLACEMENT works; below it every SAFE site becomes REVIEW (output-floor-not-met). */
  outputFloor?: string;
  /** Source majors on which the old setting can occur (informational). */
  affects?: number[];
  /** Globs (fast-glob syntax, matched with dotfiles included, forward slashes) that route project files to this recipe. */
  files: string[];
  /** Every place the recipe looked at. Only SAFE sites carry edits. Never throws on a file it does not understand: it returns no site. */
  analyse(file: ConfigFile, ctx?: RecipeContext): Site[];
}

export type ConfigRecipeMeta = Omit<ConfigRecipe, 'analyse'>;

/** Build a config recipe; the output floor is applied exactly as for code recipes. */
export function defineConfigRecipe(meta: ConfigRecipeMeta, analyse: (file: ConfigFile, ctx?: RecipeContext) => Site[]): ConfigRecipe {
  return {
    ...meta,
    analyse(file: ConfigFile, ctx?: RecipeContext): Site[] { return applyOutputFloor(meta, analyse(file, ctx), ctx); },
  };
}
