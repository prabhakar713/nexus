import { describe, it, expect } from 'vitest';
import { rewriteText, type Recipe } from '../src/core/recipe.js';
import { optInRecipeMetas } from '../src/recipes/all.js';
import { utilLogToConsoleLogRecipe } from '../src/recipes/util-log-to-console-log.js';
import { fsRmdirRecursiveRecipe } from '../src/recipes/fs-rmdir-recursive.js';

function apply(recipe: Recipe, code: string) {
  return rewriteText(recipe.analyse, 'sample.ts', code);
}

describe('v22-to-v24 opt-in recipes (userland-migrations parity)', () => {
  it('registers both recipes in optInRecipeMetas', () => {
    const ids = optInRecipeMetas().map((m) => m.id);
    expect(ids).toContain('nexus.util-log-to-console-log');
    expect(ids).toContain('nexus.fs-rmdir-recursive');
  });

  it('nexus.util-log-to-console-log rewrites proven node:util log calls and is idempotent', () => {
    const src = "import util from 'node:util';\nutil.log('server started');\n";
    const first = apply(utilLogToConsoleLogRecipe, src);
    expect(first.edits).toBe(1);
    expect(first.text).toBe("import util from 'node:util';\nconsole.log(new Date().toISOString(), 'server started');\n");
    const second = apply(utilLogToConsoleLogRecipe, first.text);
    expect(second.edits).toBe(0);
    expect(second.text).toBe(first.text);
  });

  it('nexus.util-log-to-console-log supports named import and marks spread/unproven as non-SAFE', () => {
    const named = apply(utilLogToConsoleLogRecipe, "import { log } from 'util';\nlog('hi', 123);\n");
    expect(named.edits).toBe(1);
    expect(named.text).toContain("console.log(new Date().toISOString(), 'hi', 123)");

    const spread = apply(utilLogToConsoleLogRecipe, "import util from 'util';\nutil.log(...args);\n");
    expect(spread.edits).toBe(0);
    expect(spread.sites.some((s) => s.confidence === 'REVIEW' && s.reason === 'spread-arguments')).toBe(true);

    const unproven = apply(utilLogToConsoleLogRecipe, "util.log('no import');\n");
    expect(unproven.edits).toBe(0);
    expect(unproven.sites.some((s) => s.confidence === 'UNPROVEN')).toBe(true);
  });

  it('nexus.fs-rmdir-recursive rewrites recursive rmdir/rmdirSync/promises.rmdir and leaves plain rmdir untouched', () => {
    const src = [
      "import fs from 'node:fs';",
      "fs.rmdir('/tmp/a', { recursive: true }, cb);",
      "fs.rmdirSync('/tmp/b', { recursive: true, force: true });",
      "fs.promises.rmdir('/tmp/c', { recursive: true });",
      "fs.rmdir('/tmp/plain', cb);",
      "fs.rmdir('/tmp/false', { recursive: false }, cb);",
    ].join('\n');
    const res = apply(fsRmdirRecursiveRecipe, src);
    expect(res.edits).toBe(3);
    expect(res.text).toContain("fs.rm('/tmp/a', { recursive: true }, cb);");
    expect(res.text).toContain("fs.rmSync('/tmp/b', { recursive: true, force: true });");
    expect(res.text).toContain("fs.promises.rm('/tmp/c', { recursive: true });");
    expect(res.text).toContain("fs.rmdir('/tmp/plain', cb);");
    expect(res.text).toContain("fs.rmdir('/tmp/false', { recursive: false }, cb);");

    const second = apply(fsRmdirRecursiveRecipe, res.text);
    expect(second.edits).toBe(0);
  });

  it('nexus.fs-rmdir-recursive leaves dynamic options as REVIEW without rewriting', () => {
    const src = "import fs from 'fs';\nfs.rmdir('/tmp/x', opts, cb);\n";
    const res = apply(fsRmdirRecursiveRecipe, src);
    expect(res.edits).toBe(0);
    expect(res.sites.some((s) => s.confidence === 'REVIEW' && s.reason === 'non-literal-options')).toBe(true);
  });
});
