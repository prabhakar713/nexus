import { describe, it, expect } from 'vitest';
import { detectVendoredOrBundled } from '../src/core/vendored.js';
import { parallelAstRunner } from '../src/core/ast-pool.js';

describe('Phase 1A: vendored/bundled guard and bounded worker recovery', () => {
  it('detects vendored paths and minified/bundled filenames', () => {
    expect(detectVendoredOrBundled('vendor/jquery.js', 'const a = 1;').vendored).toBe(true);
    expect(detectVendoredOrBundled('public/app.min.js', 'const a = 1;').vendored).toBe(true);
    expect(detectVendoredOrBundled('assets/main.bundle.mjs', 'const a = 1;').vendored).toBe(true);
    expect(detectVendoredOrBundled('bower_components/x/index.js', 'const a = 1;').vendored).toBe(true);
  });

  it('detects sourceMappingURL trailers and minified single-line bundles', () => {
    const withSourceMap = 'const a = 1;\n//# sourceMappingURL=app.js.map\n';
    expect(detectVendoredOrBundled('src/app.js', withSourceMap).vendored).toBe(true);

    const minified = 'var a=1;' + 'function f(x){return x+1;}'.repeat(100);
    expect(detectVendoredOrBundled('src/lib.js', minified).vendored).toBe(true);
  });

  it('leaves normal application JS/TS files untouched', () => {
    const normal = [
      "import { readFileSync } from 'node:fs';",
      'export function loadConfig(p: string): string {',
      '  return readFileSync(p, "utf8");',
      '}',
    ].join('\n');
    expect(detectVendoredOrBundled('src/config.ts', normal).vendored).toBe(false);
  });

  it('parallelAstRunner recovers gracefully on worker timeout and returns per-item errors', async () => {
    const runner = parallelAstRunner({ workers: 1, timeoutMs: 1, maxOldGenerationSizeMb: 64 });
    const items = [
      { rel: 'a.js', text: 'const a = 1;\n' },
      { rel: 'b.js', text: 'const b = 2;\n' },
    ];
    const results = await runner(items, false);
    if (results !== null) {
      expect(results).toHaveLength(2);
      for (const r of results) {
        expect(typeof r.rel).toBe('string');
        expect(r.analysis !== undefined || typeof r.error === 'string').toBe(true);
      }
    }
  });
});
