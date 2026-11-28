import semver from 'semver';
import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { planVersionLiteral } from '../../core/runtime-bump.js';
import { baseName, ConfigSites, pinOf, stageOf, targetOf } from './shared.js';
import { inner, objectValue, parseJsonDoc, propsNamed } from './json.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.engines-node (T36): package.json "engines.node" is the LAST thing to change, so it is edited only at stage 'final'
 * (at a rung the would-be edit is a REVIEW site with reason stage-not-final).
 *  - the narrow forms of `nexus bump-runtime` give the same result: >=N -> >=24, N / N.x / vN -> 24 / 24.x, ^N -> ^24, ^N.m.p -> ^24.0.0;
 *    an exact version moves only to ctx.pin, else REVIEW;
 *  - T36 delta: a range with `||` alternations or an upper bound is rewritten to >=24 when EVERY comparator set is open-ended upward or lies
 *    wholly below 24 (^18 || ^20, >=18 <22, ~18.19.0). A range that has an upper bound at or above 24 (>=18 <26, ^24) is REVIEW: it is a policy choice;
 *  - a range that cannot be parsed, has no lower bound (*, <22) or sits in a duplicated key is REVIEW.
 */
export function analyseEnginesNode(file: ConfigFile, ctx?: RecipeContext): Site[] {
  if (baseName(file.path) !== 'package.json') return [];
  const b = new ConfigSites(file.text);
  const doc = parseJsonDoc(file.text);
  if (!doc) return [];
  const target = targetOf(ctx);
  const enginesProps = propsNamed(doc.root, 'engines');
  if (enginesProps.length === 0) return [];
  const engines = enginesProps.length === 1 ? objectValue(enginesProps[0]!) : null;
  if (enginesProps.length > 1) {
    for (const e of enginesProps) { const o = objectValue(e); if (o && propsNamed(o, 'node').length > 0) b.review('engines-not-located', e.getStart(doc.sf), e.end); }
    return b.result();
  }
  if (!engines) return [];
  const nodeProps = propsNamed(engines, 'node');
  if (nodeProps.length === 0) return [];
  const prop = nodeProps[0]!;
  const here = prop.initializer.getStart(doc.sf);
  if (nodeProps.length > 1 || !('text' in prop.initializer)) { b.review('engines-not-located', here, prop.initializer.end); return b.result(); }
  const lit = inner(doc, prop.initializer);
  if (!lit) { b.review('engines-not-located', here, prop.initializer.end); return b.result(); }
  const decided = decide(lit.raw, target, pinOf(ctx));
  if (decided === null) return b.result();
  if ('review' in decided) { b.review(decided.review, here, prop.initializer.end); return b.result(); }
  if (stageOf(ctx) !== 'final') { b.review('stage-not-final', here, prop.initializer.end); return b.result(); }
  b.safe(decided.reason, [{ start: lit.start, end: lit.end, text: decided.replacement }]);
  return b.result();
}

type Decision = { replacement: string; reason: string } | { review: string } | null;

function decide(raw: string, target: number, pin: string | null): Decision {
  const v = raw.trim();
  // the narrow forms of bump-runtime
  const ge = /^>=\s*v?(\d+)((?:\.\d+){0,2})$/.exec(v);
  const caret = /^\^v?(\d+)((?:\.\d+){0,2})$/.exec(v);
  const bare = /^v?(\d+)((?:\.(?:\d+|x)){0,2})$/.exec(v);
  if (ge) return Number(ge[1]) < target ? { replacement: `>=${target}`, reason: 'engines-node' } : null;
  if (caret) return Number(caret[1]) < target ? { replacement: caret[2] === '' ? `^${target}` : `^${target}.0.0`, reason: 'engines-node' } : null;
  if (bare) {
    const p = planVersionLiteral(v, pin, target);
    if (p === null) return null;
    if ('review' in p) return { review: 'exact-pin-needs-approved-version' };
    return { replacement: p.replacement.replace(/^v/, ''), reason: 'engines-node' };
  }
  // T36 delta: alternations and bounded ranges
  const valid = semver.validRange(v);
  if (valid === null) return { review: 'range-not-parseable' };
  const min = semver.minVersion(v);
  if (!min || (min.major === 0 && min.minor === 0 && min.patch === 0)) return { review: 'no-lower-bound' };
  if (min.major >= target) return null;
  let sets: semver.Comparator[][];
  try { sets = new semver.Range(v).set as semver.Comparator[][]; } catch { return { review: 'range-not-parseable' }; }
  const floor = `>=${target}.0.0`;
  for (const set of sets) {
    const openEnded = !set.some((c) => c.operator === '<' || c.operator === '<=');
    if (openEnded) continue;
    const text = set.map((c) => c.value).join(' ');
    if (semver.intersects(text, floor)) return { review: 'upper-bound-reaches-24' };
  }
  return { replacement: `>=${target}`, reason: 'raise-lower-bound' };
}

export const enginesNodeRecipe = defineConfigRecipe({
  id: 'nexus.cfg.engines-node',
  description: 'package.json engines.node moves to Node 24, at the final stage only (it is the last edit, after validation passes). >=N becomes >=24, N / N.x becomes 24 / 24.x, ^N becomes ^24; ranges with || or an upper bound that lie wholly below 24 (^18 || ^20, >=18 <22) become >=24; an exact version becomes the bank-approved pin only when one is given. A range with an upper bound that reaches 24 (>=18 <26), a range that cannot be parsed or has no lower bound, and every run before the final stage are REVIEW and left unchanged. Only the string inside the quotes changes; key order, indentation, CRLF and a BOM are kept.',
  appliesTo: 24,
  risk: 'medium',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: ['**/package.json'],
}, analyseEnginesNode);
