import { resolveRecipes, type ResolvedRecipes } from './all.js';

export interface RecipeBom {
  id: string;
  displayName: string;
  description: string;
  recipes: string[];
}

export const RECIPE_BOMS: RecipeBom[] = [
  {
    id: 'nexus.bom.node24-core',
    displayName: 'Node.js 14–23 to 24 Core API BOM',
    description: 'Curated core Node.js API migration recipes for Node 24.',
    recipes: [
      'nexus.util-is-array',
      'nexus.import-assertions-to-attributes',
      'nexus.fs-access-constants',
      'nexus.util-extend',
      'nexus.slowbuffer',
      'nexus.util-is-buffer',
      'nexus.util-is-typeof',
      'nexus.url-parse',
    ],
  },
  {
    id: 'nexus.bom.esm-readiness',
    displayName: 'ESM & Strict-Mode Readiness BOM',
    description: 'Recipes preparing Node.js / TypeScript services for native ESM on Node 24.',
    recipes: [
      'nexus.import-assertions-to-attributes',
      'nexus.modernize-octal-literals',
      'nexus.modernize-octal-escape-sequences',
      'nexus.export-assignment-to-export-default',
      'nexus.node-protocol',
    ],
  },
  {
    id: 'nexus.bom.ci-cd-node24',
    displayName: 'CI/CD Node 24 Upgrade BOM',
    description: 'GitLab CI and GitHub Actions Node 24 configuration recipes.',
    recipes: [
      'nexus.config.gitlab-ci-node-image',
      'nexus.config.github-action-node-runtime',
    ],
  },
];

export function getRecipeBom(id: string): RecipeBom | undefined {
  return RECIPE_BOMS.find((b) => b.id === id);
}

export function resolveRecipeBom(id: string): ResolvedRecipes {
  const bom = getRecipeBom(id);
  if (!bom) {
    throw new Error(`Unknown recipe BOM: ${id}`);
  }
  return resolveRecipes(bom.recipes);
}
