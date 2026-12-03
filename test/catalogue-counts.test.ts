import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_RULES } from '../src/detect/rules.js';
import { CONFIG_RECIPES } from '../src/recipes/config/index.js';
import { RECIPES } from '../src/recipes/index.js';
import { SUGGESTIONS } from '../src/recipes/suggest/index.js';

describe('catalogue counts cited by the docs', () => {
  it('matches SPEC.md and the README test-file count', () => {
    const kb = JSON.parse(readFileSync('data/knowledge-base.json', 'utf8')) as { entries: unknown[] };
    expect(ALL_RULES).toHaveLength(65);
    expect(kb.entries).toHaveLength(121);
    expect(RECIPES).toHaveLength(25);
    expect(CONFIG_RECIPES).toHaveLength(8);
    expect(SUGGESTIONS).toHaveLength(12);
    const spec = readFileSync('docs/SPEC.md', 'utf8');
    expect(spec).toContain('65 rules NX-R001 to NX-R065');
    expect(spec).toContain('121 entries when loaded');
    expect(spec).toContain('25 code recipes in `RECIPES`');
    const files = readdirSync('test').filter((name) => name.endsWith('.test.ts')).length;
    expect(readFileSync('README.md', 'utf8')).toContain(`${files} / ${files} test files`);
  });
});
