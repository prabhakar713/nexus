import type { Site } from '../../core/edit.js';
import type { RecipeContext } from '../../core/recipe.js';
import { inner, objectValue, parseJsonDoc, propsNamed } from './json.js';
import { baseName, ConfigSites } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.tsconfig-nodenext (opt-in):
 * Upgrades legacy `compilerOptions.moduleResolution` ("node" / "node10") to "NodeNext"
 * in `tsconfig*.json` files for Node.js 20+ / 24 ESM & package exports compatibility.
 *
 * If `compilerOptions.module` is explicitly "commonjs", "amd", or "umd", emits a REVIEW
 * site instead of a SAFE edit so CommonJS projects are not broken silently.
 */
export function analyseTsconfigNodeNext(file: ConfigFile, _ctx?: RecipeContext): Site[] {
  const name = baseName(file.path).toLowerCase();
  if (!name.startsWith('tsconfig') || !name.endsWith('.json')) return [];

  const b = new ConfigSites(file.text);
  const doc = parseJsonDoc(file.text);
  if (!doc) return [];

  const coProps = propsNamed(doc.root, 'compilerOptions');
  if (coProps.length !== 1) return [];
  const co = objectValue(coProps[0]!);
  if (!co) return [];

  const mrProps = propsNamed(co, 'moduleResolution');
  if (mrProps.length === 0) return [];
  const mrProp = mrProps[0]!;
  const mrLit = inner(doc, mrProp.initializer);
  if (!mrLit) return [];

  const current = mrLit.raw.trim().toLowerCase();
  if (current !== 'node' && current !== 'node10') return [];

  const modProps = propsNamed(co, 'module');
  if (modProps.length === 1) {
    const modLit = inner(doc, modProps[0]!.initializer);
    const modVal = modLit?.raw.trim().toLowerCase();
    if (modVal === 'commonjs' || modVal === 'amd' || modVal === 'umd' || modVal === 'system') {
      b.review('tsconfig-module-mismatch', mrProp.initializer.getStart(doc.sf), mrProp.initializer.end);
      return b.result();
    }
  }

  b.safe('tsconfig-module-resolution-nodenext', [{ start: mrLit.start, end: mrLit.end, text: 'NodeNext' }]);
  return b.result();
}

export const tsconfigNodeNextRecipe = defineConfigRecipe(
  {
    id: 'nexus.cfg.tsconfig-nodenext',
    description: 'Upgrade compilerOptions.moduleResolution from legacy "node"/"node10" to "NodeNext" in tsconfig*.json.',
    appliesTo: 20,
    risk: 'medium',
    bankingSensitive: false,
    files: ['**/tsconfig*.json'],
  },
  analyseTsconfigNodeNext,
);
