import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { resolveDeclared } from '../../core/node-version.js';
import { planVersionLiteral } from '../../core/runtime-bump.js';
import { baseName, ConfigSites, physicalLines, pinOf, targetOf } from './shared.js';
import { inner, objectValue, parseJsonDoc, propsNamed } from './json.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.exact-pin-files (T36): files that pin Node to an exact version, which only the bank-approved release can replace.
 *  - .tool-versions (asdf, mise): the nodejs / node line. A major literal (18) becomes 24 as `nexus bump-runtime` does; an exact version
 *    (18.19.0) becomes ctx.pin, or REVIEW without one. A line that lists several versions (a fallback list) is REVIEW.
 *  - package.json "volta": { "node": "18.19.0" }: the Volta toolchain pin (npm and yarn pins are another recipe's business and are untouched).
 */
function analyseToolVersions(text: string, ctx: RecipeContext | undefined): Site[] {
  const b = new ConfigSites(text);
  const target = targetOf(ctx);
  const pin = pinOf(ctx);
  for (const line of physicalLines(text)) {
    const m = /^(\s*(?:nodejs|node)\s+)(\S+)(\s*)((?:#.*)?)$/.exec(line.raw.replace(/^\uFEFF/, ''));
    if (!m) {
      const multi = /^\s*(?:nodejs|node)\s+(\S+)\s+\S/.exec(line.raw);
      if (multi && !/^\s*(?:nodejs|node)\s+\S+\s+#/.test(line.raw)) { const r = resolveDeclared(multi[1]!); if (r.major !== null && r.major < target) b.review('version-list', line.start, line.end); }
      continue;
    }
    const lead = line.raw.length - line.raw.replace(/^\uFEFF/, '').length;
    const start = line.start + lead + m[1]!.length;
    const end = start + m[2]!.length;
    const p = planVersionLiteral(m[2]!, pin, target);
    if (p === null) {
      const r = resolveDeclared(m[2]!);
      if (r.major !== null && r.major < target) b.review('not-a-plain-literal', start, end);
      continue;
    }
    if ('review' in p) b.review('exact-pin-needs-approved-version', start, end);
    else b.safe('tool-versions', [{ start, end, text: p.replacement }]);
  }
  return b.result();
}

function analyseVolta(text: string, ctx: RecipeContext | undefined): Site[] {
  const b = new ConfigSites(text);
  const doc = parseJsonDoc(text);
  if (!doc) return [];
  const voltas = propsNamed(doc.root, 'volta');
  if (voltas.length === 0) return [];
  const volta = voltas.length === 1 ? objectValue(voltas[0]!) : null;
  if (!volta) { if (voltas.length > 1) b.review('volta-not-located', voltas[1]!.getStart(doc.sf), voltas[1]!.end); return b.result(); }
  const nodes = propsNamed(volta, 'node');
  if (nodes.length === 0) return [];
  const node = nodes[0]!;
  const at = node.initializer.getStart(doc.sf);
  const lit = nodes.length === 1 ? inner(doc, node.initializer) : null;
  if (!lit) { b.review('volta-not-located', at, node.initializer.end); return b.result(); }
  const major = /^(\d+)(?:\.|$)/.exec(lit.raw);
  if (!major || Number(major[1]) >= targetOf(ctx)) return [];
  if (!/^\d+\.\d+\.\d+$/.test(lit.raw)) { b.review('volta-needs-exact-version', at, node.initializer.end); return b.result(); }
  const pin = pinOf(ctx);
  if (!pin) b.review('exact-pin-needs-approved-version', at, node.initializer.end);
  else b.safe('exact-pin', [{ start: lit.start, end: lit.end, text: pin }]);
  return b.result();
}

export function analyseExactPinFiles(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const base = baseName(file.path);
  if (base === '.tool-versions') return analyseToolVersions(file.text, ctx);
  if (base === 'package.json') return analyseVolta(file.text, ctx);
  return [];
}

export const exactPinFilesRecipe = defineConfigRecipe({
  id: 'nexus.cfg.exact-pin-files',
  description: 'Files that pin an exact Node version: .tool-versions (asdf, mise: the nodejs or node line) and the Volta pin package.json volta.node. An exact version becomes the bank-approved release only when one is given (the pin option); without it the site is REVIEW and nothing is invented. A major literal in .tool-versions becomes 24 (as nexus bump-runtime does). A fallback list of several versions and a non-exact Volta value are REVIEW. The volta npm and yarn pins and other tools in .tool-versions are not touched.',
  appliesTo: 24,
  risk: 'low',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: ['**/.tool-versions', '**/package.json'],
}, analyseExactPinFiles);
