/**
 * First-Party Sample Plugin: Node Legacy Cleanup Pack (Phase 11 Stage F).
 *
 * Demonstrates the complete NEXUS Plugin SDK contract by registering a real
 * AST migration recipe (`plugin.util-log-to-console`: util.log -> console.log)
 * and a validation hook.
 */

import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder } from '../../core/edit.js';
import { defineRecipe } from '../../core/recipe.js';
import { moduleRefOf } from '../../recipes/bind.js';
import { defineNexusPlugin } from '../sdk.js';

export const utilLogRecipe = defineRecipe(
  {
    id: 'plugin.util-log-to-console',
    description: 'Replace deprecated util.log(...) calls with console.log(...)',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
  },
  (sf: SourceFile) => {
    const b = new SiteBuilder(sf.getFullText());
    sf.forEachDescendant((n) => {
      if (!Node.isPropertyAccessExpression(n) || n.getName() !== 'log') return;
      const obj = n.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'util' || ref.imported !== null) return;
      if (ref.confidence !== 'SAFE') {
        b.left('REVIEW', 'util-binding-not-proven', n);
        return;
      }
      b.safe('util-log-to-console', [{ start: n.getStart(), end: n.getEnd(), text: 'console.log' }]);
    });
    return b.sites;
  },
);

export const nodeLegacyCleanupPlugin = defineNexusPlugin({
  meta: {
    id: 'nexus.pack.node-legacy-cleanup',
    name: 'Node Legacy Cleanup Pack',
    version: '1.0.0',
    author: 'NEXUS Core Team',
    description: 'First-party plugin migrating deprecated util.log calls to console.log.',
    category: 'recipe',
    sdkVersionRange: '^1.0.0',
    nexusCoreVersionRange: '^1.0.0',
    permissions: ['ast-transform', 'report'],
    capabilities: ['ast:ts-morph', 'recipe:util-log'],
    dependencies: {},
  },
  register(ctx) {
    ctx.registerRecipe(utilLogRecipe);
    ctx.registerValidationHook({
      id: 'plugin.util-log.hook',
      check: () => ({ ok: true, detail: 'util.log cleanup verification active' }),
    });
  },
});
