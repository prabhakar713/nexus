import type { SourceFile } from 'ts-morph';
import { defineRecipe } from '../core/recipe.js';
import { transformImportToNodeProtocol } from '../core/ast-transforms.js';
import { rewriteText } from '../core/recipe.js';

export const nodeProtocolRecipe = defineRecipe(
  {
    id: 'nexus.node-protocol',
    name: 'Node Protocol Prefix',
    description: 'Rewrites bare Node.js built-in module imports and static requires (e.g. "fs", "path") to explicit "node:" protocol specifiers.',
    appliesTo: 18,
    sourceVersions: [16, 18, 20, 22],
    targetVersions: [24],
    outputFloor: '16.0.0',
    risk: 'low',
    bankingSensitive: false,
    priority: 10,
    fixTier: 'safe-auto',
  },
  (sf: SourceFile) => transformImportToNodeProtocol(sf),
);

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(nodeProtocolRecipe.analyse, file, text);
  return { text: r.text, edits: r.edits };
}
