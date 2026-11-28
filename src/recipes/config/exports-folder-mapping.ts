import { ts } from 'ts-morph';
import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { baseName, ConfigSites } from './shared.js';
import { inner, objectValue, parseJsonDoc, propsNamed } from './json.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.exports-folder-mapping (T36): package.json "exports" and "imports" subpath FOLDER mappings ("./features/": "./src/features/")
 * were removed in Node 17 (DEP0148; they fail with ERR_PACKAGE_PATH_NOT_EXPORTED). The equivalent subpath pattern is
 * "./features/*": "./src/features/*". Only a key and a string target that both end in a slash and the target starts with ./ are rewritten
 * (a * is added to each). A conditional or array target, a target that is not a relative folder, a key that already holds a * and a pattern that
 * already exists next to the folder key are REVIEW. Only the top-level keys of exports / imports are read.
 */
export function analyseExportsFolderMapping(file: ConfigFile, _ctx?: RecipeContext): Site[] {
  if (baseName(file.path) !== 'package.json') return [];
  const doc = parseJsonDoc(file.text);
  if (!doc) return [];
  const b = new ConfigSites(file.text);
  for (const field of ['exports', 'imports']) {
    const holders = propsNamed(doc.root, field);
    if (holders.length !== 1) continue;
    const obj = objectValue(holders[0]!);
    if (!obj) continue;
    for (const p of obj.properties) {
      if (!ts.isPropertyAssignment(p) || !ts.isStringLiteral(p.name)) continue;
      const key = p.name.text;
      if (!key.endsWith('/') || key.includes('*')) continue;
      const at = p.getStart(doc.sf);
      const k = inner(doc, p.name);
      if (!k) { b.review('key-not-located', at, p.end); continue; }
      if (!ts.isStringLiteral(p.initializer)) { b.review('conditional-or-array-target', at, p.end); continue; }
      const v = inner(doc, p.initializer);
      if (!v || !v.raw.startsWith('./') || !v.raw.endsWith('/') || v.raw.includes('*')) { b.review('target-not-a-relative-folder', at, p.end); continue; }
      if (propsNamed(obj, key + '*').length > 0) { b.review('pattern-already-present', at, p.end); continue; }
      b.safe('folder-mapping-to-pattern', [{ start: k.end, end: k.end, text: '*' }, { start: v.end, end: v.end, text: '*' }]);
    }
  }
  return b.result();
}

export const exportsFolderMappingRecipe = defineConfigRecipe({
  id: 'nexus.cfg.exports-folder-mapping',
  description: 'package.json exports and imports subpath folder mappings ("./features/": "./src/features/") fail on Node 17 and later (DEP0148, ERR_PACKAGE_PATH_NOT_EXPORTED). Each becomes the equivalent subpath pattern ("./features/*": "./src/features/*"). A conditional or array target, a target that is not a relative folder, and a pattern that already exists are REVIEW and left unchanged. Dependency keys, nested conditions and every other field are not touched.',
  appliesTo: 17,
  risk: 'medium',
  bankingSensitive: false,
  outputFloor: '14.13.0',
  affects: [14, 16],
  files: ['**/package.json'],
}, analyseExportsFolderMapping);
