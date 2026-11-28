import { describe, expect, it } from 'vitest';
import { ALL_RULES } from '../src/detect/rules.js';
import { RECIPES } from '../src/recipes/index.js';
import { buildHops, describeHops, hopEnds, TARGET_MAJOR } from '../src/upgrade/hops.js';

describe('hop table (computed, never hard-coded)', () => {
  it('14 goes 14-16-18-20-22-24', () => {
    expect(describeHops(buildHops(14))).toBe('14 to 16, 16 to 18, 18 to 20, 20 to 22, 22 to 24');
  });
  it('an odd start ends the first hop at the next even major', () => {
    expect(describeHops(buildHops(17))).toBe('17 to 18, 18 to 20, 20 to 22, 22 to 24');
    expect(hopEnds(15)).toEqual([16, 18, 20, 22, 24]);
  });
  it('22 and 23 are one hop to 24; jump is one hop from any start', () => {
    expect(describeHops(buildHops(22))).toBe('22 to 24');
    expect(describeHops(buildHops(23))).toBe('23 to 24');
    expect(describeHops(buildHops(14, 'jump'))).toBe('14 to 24');
  });
  it('refuses a start that is not below 24', () => {
    expect(() => buildHops(24)).toThrow();
    expect(() => buildHops(0)).toThrow();
  });
  it('indexes, majors and edges are consistent', () => {
    const hops = buildHops(14);
    expect(hops.map((h) => h.index)).toEqual([1, 2, 3, 4, 5]);
    expect(hops[0]!.majors).toEqual([15, 16]);
    expect(hops[4]!.to).toBe(TARGET_MAJOR);
    for (let i = 1; i < hops.length; i++) expect(hops[i]!.from).toBe(hops[i - 1]!.to);
  });
  it('every detect rule is on exactly one hop (or already in force on hop 1)', () => {
    const hops = buildHops(14);
    for (const r of ALL_RULES) {
      const onHops = hops.filter((h) => h.detectRules.includes(r.id)).length;
      const inForce = hops[0]!.alreadyInForce.includes(r.id) ? 1 : 0;
      expect(onHops + inForce, r.id).toBe(1);
    }
  });
  it('a new rule or recipe changes the table by itself (sources are injectable)', () => {
    const hops = buildHops(18, 'stepwise', { rules: [{ ...ALL_RULES[0]!, id: 'NX-R999', sinceMajor: 21 }], recipes: [{ id: 'nexus.fake', appliesTo: 21 }] });
    expect(hops.find((h) => h.detectRules.includes('NX-R999'))?.to).toBe(22);
    expect(hops.find((h) => h.recipes.includes('nexus.fake'))?.to).toBe(22);
    expect(hops.flatMap((h) => h.recipes)).toEqual(['nexus.fake']);
  });
  it('a recipe that is bankingSensitive is never selected, only listed for a person', () => {
    const hops = buildHops(18, 'stepwise', { rules: [], recipes: [{ id: 'nexus.risky', appliesTo: 22, bankingSensitive: true }, { id: 'nexus.safe', appliesTo: 22 }] });
    expect(hops.flatMap((h) => h.recipes)).toEqual(['nexus.safe']);
    expect(hops.flatMap((h) => h.manualRecipes)).toEqual(['nexus.risky']);
  });
  it('first-hop recipes have no lower bound: an API already removed on the start major is fixed on hop 1', () => {
    const hops = buildHops(22);
    expect(hops[0]!.recipes).toContain('nexus.util-is-array');
  });
  it('every real recipe lands on a hop when walking from 14', () => {
    const placed = new Set(buildHops(14).flatMap((h) => [...h.recipes, ...h.manualRecipes]));
    for (const r of RECIPES) expect(placed.has(r.id), r.id).toBe(true);
  });
});
