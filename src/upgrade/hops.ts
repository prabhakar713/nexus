/**
 * The hop table of `nexus upgrade` (T52, UX design 01 section 7). COMPUTED from the live rule and recipe lists, never hard-coded:
 * a new detect rule or recipe changes the table by itself.
 *
 * A hop is the unit `upgrade` plans, applies, tests and commits. It ends at an even (LTS) major, or at 24:
 * 14 gives 14-16, 16-18, 18-20, 20-22, 22-24; 17 gives 17-18, 18-20, ...; 22 and 23 give one hop (to 24).
 * `jump` mode is one hop from the start to 24.
 *
 * Which recipes run on a hop: appliesTo above the hop start and up to the hop end. On the FIRST hop there is no lower bound: an API that
 * was already removed or deprecated at or before the start major (appliesTo <= from) is still in force on the way to 24 and the code
 * must be fixed before the service runs on 24, so those recipes belong to hop 1 (the same treatment as "already in force" detect rules).
 * A recipe marked bankingSensitive is never selected: it is listed in `manualRecipes` as "needs a person".
 */
import { ALL_RULES, type RuleMeta } from '../detect/rules.js';
import { RECIPES } from '../recipes/index.js';
import { TARGET_MAJOR } from '../core/target.js';

export { TARGET_MAJOR };

export interface Hop {
  index: number;
  from: number;
  to: number;
  /** Every Node major this hop crosses (from+1 .. to). */
  majors: number[];
  /** Detect rules whose sinceMajor lies on this hop. */
  detectRules: string[];
  /** Detect rules in force before the service's own major. Shown on hop 1 only. */
  alreadyInForce: string[];
  /** SAFE recipes `upgrade` runs on this hop. */
  recipes: string[];
  /** Recipes on this hop that are never run automatically (bankingSensitive). */
  manualRecipes: string[];
}

export interface HopSources { rules?: RuleMeta[]; recipes?: Array<{ id: string; appliesTo: number; bankingSensitive?: boolean }> }

/** The majors a hop can end at, starting from a major: every even major up to targetMajor - 2, then targetMajor. */
export function hopEnds(from: number, targetMajor: number = TARGET_MAJOR): number[] {
  const ends: number[] = [];
  for (let m = from + 1; m <= targetMajor - 2; m++) if (m % 2 === 0) ends.push(m);
  if (from < targetMajor) ends.push(targetMajor);
  return ends;
}

export function buildHops(
  from: number,
  mode: 'stepwise' | 'jump' = 'stepwise',
  sources: HopSources = {},
  targetMajor: number = TARGET_MAJOR,
): Hop[] {
  if (!Number.isInteger(from) || from < 1 || from >= targetMajor) throw new Error(`cannot build hops from Node ${from}`);
  const rules = sources.rules ?? ALL_RULES;
  const recipes = sources.recipes ?? RECIPES;
  const ends = mode === 'jump' ? [targetMajor] : hopEnds(from, targetMajor);
  const hops: Hop[] = [];
  let start = from;
  ends.forEach((to, i) => {
    const first = i === 0;
    const onHop = (r: { appliesTo: number }) => r.appliesTo <= to && (first || r.appliesTo > start);
    const hopRecipes = recipes.filter(onHop);
    hops.push({
      index: i + 1,
      from: start,
      to,
      majors: Array.from({ length: to - start }, (_, k) => start + 1 + k),
      detectRules: rules.filter((r) => r.sinceMajor > start && r.sinceMajor <= to).map((r) => r.id).sort(),
      alreadyInForce: first ? rules.filter((r) => r.sinceMajor <= from).map((r) => r.id).sort() : [],
      recipes: hopRecipes.filter((r) => r.bankingSensitive !== true).map((r) => r.id).sort(),
      manualRecipes: hopRecipes.filter((r) => r.bankingSensitive === true).map((r) => r.id).sort(),
    });
    start = to;
  });
  return hops;
}

/** "18 to 20, 20 to 22, 22 to 24" */
export function describeHops(hops: Hop[]): string {
  return hops.map((h) => `${h.from} to ${h.to}`).join(', ');
}
