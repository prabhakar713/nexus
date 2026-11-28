import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newAnalysisProject } from '../src/core/project.js';
import { getRecipeCatalog } from '../src/recipes/catalog.js';
import { detectRecipeConflicts } from '../src/core/recipe-conflicts.js';
import { runOnText as runProcessAssert, analyseProcessAssert } from '../src/recipes/process-assert.js';
import { runOnText as runUrlParse, analyseUrlParse } from '../src/recipes/url-parse.js';
import { analyseNestJsUpgrade } from '../src/recipes/nestjs-11.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 4 Recipe Library: Catalog, Conflicts & New Recipes', () => {
  it('RecipeCatalog lists, searches, explains, and expands composite recipes', () => {
    const cat = getRecipeCatalog();
    const all = cat.list();
    expect(all.length).toBeGreaterThanOrEqual(36); // 24 code + 8 config + 4 composites

    const expressMatches = cat.search('express');
    expect(expressMatches.some((r) => r.id === 'nexus.express-5')).toBe(true);
    expect(expressMatches.some((r) => r.id === 'nexus.composite.express-5-stack')).toBe(true);

    const explained = cat.explain('nexus.url-parse');
    expect(explained?.detectRuleIds).toContain('NX-R003');
    expect(explained?.docsUrl).toContain('nodejs.org');

    const leaves = cat.expandComposite('nexus.composite.express-5-stack');
    expect(leaves).toEqual(['nexus.express-5', 'nexus.cfg.engines-node']);
  });

  it('detectRecipeConflicts flags duplicate and unknown recipes and detects clean transitions', async () => {
    const dup = await detectRecipeConflicts(['nexus.util-is-array', 'nexus.util-is-array']);
    expect(dup.hasConflicts).toBe(true);
    expect(dup.conflicts.some((c) => c.kind === 'duplicate-recipe')).toBe(true);

    const unk = await detectRecipeConflicts(['nexus.does-not-exist']);
    expect(unk.hasConflicts).toBe(true);
    expect(unk.conflicts.some((c) => c.kind === 'unknown-recipe')).toBe(true);

    const clean = await detectRecipeConflicts(['nexus.util-is-array', 'nexus.express-5']);
    expect(clean.hasConflicts).toBe(false);
  });

  it('nexus.process-assert rewrites when assert is bound and flags REVIEW when unbound', () => {
    const withAssert = `import assert from 'node:assert';\nprocess.assert(x > 0, 'positive');\n`;
    const r1 = runProcessAssert('a.js', withAssert);
    expect(r1.edits).toBe(1);
    expect(r1.text).toContain("assert.ok(x > 0, 'positive')");
    expect(runProcessAssert('a.js', r1.text).edits).toBe(0);

    const withoutAssert = `process.assert(x > 0);\n`;
    const p = newAnalysisProject();
    const sf = p.createSourceFile('b.js', withoutAssert);
    const sites = analyseProcessAssert(sf);
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason.includes('process-assert-no-binding'))).toBe(true);
  });

  it('nexus.url-parse rewrites literal http(s) URLs and keeps dynamic/2-arg calls REVIEW', () => {
    const literal = `const url = require('node:url');\nconst u = url.parse('https://example.com/a?b=1');\n`;
    const r = runUrlParse('u.js', literal);
    expect(r.edits).toBe(1);
    expect(r.text).toContain("new URL('https://example.com/a?b=1')");
    expect(runUrlParse('u.js', r.text).edits).toBe(0);

    const dynamic = `import { parse } from 'url';\nconst u = parse(inputUrl, true);\n`;
    const p = newAnalysisProject();
    const sf = p.createSourceFile('dyn.js', dynamic);
    const sites = analyseUrlParse(sf);
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason.includes('url-parse-review'))).toBe(true);
  });

  it('nexus.nestjs-upgrade rewrites CacheModule import & flags NestFactory.create while ignoring lookalikes', () => {
    const nestCode = `import { CacheModule } from '@nestjs/common';\nimport { NestFactory } from '@nestjs/core';\nCacheModule.register();\nNestFactory.create(AppModule);\n`;
    const fakeCode = `const CacheModule = { register() {} };\nCacheModule.register();\n`;
    const p = newAnalysisProject();
    const nestSites = analyseNestJsUpgrade(p.createSourceFile('nest.ts', nestCode));
    expect(nestSites.some((s) => s.confidence === 'SAFE' && s.reason === 'nestjs-cache-module-import')).toBe(true);
    expect(nestSites.filter((s) => s.confidence === 'REVIEW')).toHaveLength(2);
    const fakeSites = analyseNestJsUpgrade(p.createSourceFile('fake.ts', fakeCode));
    expect(fakeSites).toHaveLength(0);
  });

  it('CLI nexus recipes list|search|explain|conflicts work and bare nexus recipes stays JSON', () => {
    const bare = execFileSync(process.execPath, [CLI_PATH, 'recipes'], { encoding: 'utf8' });
    const parsedBare = JSON.parse(bare);
    expect(Array.isArray(parsedBare)).toBe(true);

    const search = execFileSync(process.execPath, [CLI_PATH, 'recipes', 'search', '--query', 'fastify', '--json'], { encoding: 'utf8' });
    expect(JSON.parse(search).matches.some((m: { id: string }) => m.id === 'nexus.fastify-5')).toBe(true);

    const explain = execFileSync(process.execPath, [CLI_PATH, 'recipes', 'explain', 'nexus.jest-upgrade', '--json'], { encoding: 'utf8' });
    expect(JSON.parse(explain).recipe.moduleOrFramework).toBe('jest');

    const dir = mkdtempSync(path.join(tmpdir(), 'nx-rec-cli-'));
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'index.js'), 'export const x = 1;\n', 'utf8');
    const conflicts = execFileSync(process.execPath, [CLI_PATH, 'recipes', 'conflicts', dir, '--from', '18', '--to', '24', '--json'], { encoding: 'utf8' });
    expect(JSON.parse(conflicts).hasConflicts).toBe(false);
  });
});
