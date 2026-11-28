import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import { parseYamlBounded } from '../core/yaml-parse.js';
import { redactSecrets } from '../core/egress.js';
import { compileDeclarativeRecipe, DeclarativeRecipeSchema } from '../declarative/index.js';
import { lintRecipeFile, runRecipeFixtureTests, scaffoldRecipeFiles } from '../sdk/index.js';

export function cmdRecipeNew(id: string, opts: { out: string }): CommandResult {
  try {
    const sc = scaffoldRecipeFiles(id);
    const outDir = path.resolve(opts.out);
    const recipePath = path.join(outDir, sc.recipeFile);
    const testPath = path.join(outDir, sc.testFile);
    writeOutputAtomic(recipePath, sc.recipeSource);
    writeOutputAtomic(testPath, sc.testSource);
    return {
      exitCode: 0,
      stdout: { id, recipeFile: recipePath, testFile: testPath },
      summary: {},
    };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}

export function cmdRecipeLint(file: string): CommandResult {
  try {
    const res = lintRecipeFile(file);
    return {
      exitCode: res.ok ? 0 : 1,
      stdout: res,
      ...(res.ok ? {} : { stderr: res.errors }),
      summary: {},
    };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}

export function cmdRecipeTest(specFile: string): CommandResult {
  try {
    const abs = path.resolve(specFile);
    const rawText = readFileSync(abs, 'utf8');
    const parsed = abs.endsWith('.json') ? JSON.parse(rawText) : parseYamlBounded(rawText);
    const spec = DeclarativeRecipeSchema.parse(parsed);
    const recipe = compileDeclarativeRecipe(spec);
    const outcome = runRecipeFixtureTests(recipe, spec.fixtures ?? []);
    return {
      exitCode: outcome.passed ? 0 : 1,
      stdout: { id: spec.id, ...outcome },
      summary: {},
    };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}
