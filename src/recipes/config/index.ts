import type { ConfigRecipe } from './types.js';
import { containerNodeTagRecipe } from './container-node-tag.js';
import { enginesNodeRecipe } from './engines-node.js';
import { nodeVersionFileRecipe } from './node-version-file.js';
import { nodeFlagsRecipe } from './node-flags.js';
import { githubSetupNodeRecipe } from './github-setup-node.js';
import { exportsFolderMappingRecipe } from './exports-folder-mapping.js';
import { exactPinFilesRecipe } from './exact-pin-files.js';
import { nodeFlagsHygieneRecipe } from './node-flags-hygiene.js';

export type { ConfigRecipe, ConfigFile, ConfigRecipeMeta } from './types.js';
export { defineConfigRecipe } from './types.js';

/** The T36 config recipes (non-code files). Ids all start with nexus.cfg. */
export const CONFIG_RECIPES: ConfigRecipe[] = [
  containerNodeTagRecipe,
  enginesNodeRecipe,
  nodeVersionFileRecipe,
  nodeFlagsRecipe,
  githubSetupNodeRecipe,
  exportsFolderMappingRecipe,
  exactPinFilesRecipe,
  nodeFlagsHygieneRecipe,
];

export const CONFIG_RECIPE_PREFIX = 'nexus.cfg.';

export function isConfigRecipeId(id: string): boolean {
  return CONFIG_RECIPES.some((r) => r.id === id);
}

export function getConfigRecipe(id: string): ConfigRecipe {
  const r = CONFIG_RECIPES.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown recipe: ${id}. Run "nexus recipes" to list available recipes.`);
  return r;
}
