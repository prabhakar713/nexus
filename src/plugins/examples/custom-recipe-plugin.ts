/**
 * Example Plugin 2: Custom Migration Recipe Plugin (Task 16).
 *
 * Uses Nexus `defineRecipe` AST infrastructure to rewrite `legacyBufferAlloc(n)`
 * into `Buffer.alloc(n)` while preserving comments and skipping locally shadowed declarations.
 */

import { Node } from 'ts-morph';
import { SiteBuilder } from '../../core/edit.js';
import { defineRecipe } from '../../core/recipe.js';
import type { PluginManifest } from '../manager.js';

export const CUSTOM_RECIPE_PLUGIN_MANIFEST: PluginManifest = {
  id: 'org.buffer-alloc-recipe',
  name: 'Custom Buffer Alloc Migration Recipe',
  version: '1.0.0',
  description: 'Rewrites legacyBufferAlloc(n) calls into Buffer.alloc(n) safely.',
  author: 'platform-eng',
  category: 'recipe',
  supportedEngineRange: '>=1.0.0',
  supportedNodeMajors: [14, 16, 18, 20, 22, 24],
  capabilities: ['ast-transform'],
  permissions: ['read-fs', 'ast-transform'],
  entry: './custom-recipe-plugin.js',
};

export const customBufferAllocRecipe = defineRecipe(
  {
    id: 'org.legacy-buffer-alloc',
    description: 'Rewrite legacyBufferAlloc(n) -> Buffer.alloc(n) when not locally shadowed.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  },
  (sf) => {
    const b = new SiteBuilder(sf.getFullText());
    const locallyDeclared = sf.getFunctions().some((f) => f.getName() === 'legacyBufferAlloc');
    sf.forEachDescendant((n) => {
      if (!Node.isCallExpression(n)) return;
      const expr = n.getExpression();
      if (!Node.isIdentifier(expr) || expr.getText() !== 'legacyBufferAlloc') return;
      if (locallyDeclared) {
        b.left('REVIEW', 'locally-shadowed', n);
        return;
      }
      b.safe('legacy-buffer-alloc', [{ start: expr.getStart(), end: expr.getEnd(), text: 'Buffer.alloc' }]);
    });
    return b.sites;
  },
);
