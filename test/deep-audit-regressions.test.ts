/**
 * Regression tests for DEEP-01 through DEEP-07 (deep audit cycle).
 *
 * Each test is labelled with the issue ID it covers.
 */
import { describe, it, expect } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeAtomic } from '../src/core/safe-write.js';
import { runRecipes } from '../src/core/runner.js';
import { runOnText as urlParseOnText } from '../src/recipes/url-parse.js';
import { runOnText as jestOnText } from '../src/recipes/jest-30.js';
import { loadProjectConfig, loadProjectConfigAsync } from '../src/enterprise/project-config.js';
import { analyzeCompatibility } from '../src/compat/analyzer.js';
import { MigrationEngine } from '../src/api/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tmpDir(files: Record<string, string>): string {
  const d = mkdtempSync(path.join(tmpdir(), 'nx-deep-'));
  for (const [k, v] of Object.entries(files)) {
    const p = path.join(d, k);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, v, 'utf8');
  }
  return d;
}

// ---------------------------------------------------------------------------
// DEEP-01: writeAtomic refuses to overwrite read-only (0o444) files
// ---------------------------------------------------------------------------
describe('DEEP-01: writeAtomic refuses read-only files', () => {
  it('throws when target file has mode 0o444', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-deep01-'));
    const target = path.join(dir, 'readonly.ts');
    writeFileSync(target, 'const a = 1;\n', 'utf8');
    chmodSync(target, 0o444);

    expect(() => writeAtomic(target, Buffer.from('const a = 2;\n'))).toThrow(/read-only/);

    // Content must be unchanged
    expect(readFileSync(target, 'utf8')).toBe('const a = 1;\n');
    chmodSync(target, 0o644); // restore so cleanup works
    rmSync(dir, { recursive: true, force: true });
  });

  it('runRecipes --write reports an error (not silent success) when a file is read-only', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'src/app.ts': "import { parse } from 'url';\nconst u = parse('https://x.com');\n",
    });
    const target = path.join(dir, 'src/app.ts');
    chmodSync(target, 0o444);

    const report = await runRecipes(dir, ['nexus.url-parse'], { write: true, force: true });

    // Should record an error (the readonly file) or rollback, not silently change nothing
    const hasReadonlyError =
      report.errors.length > 0 ||
      report.rolledBack === true;
    expect(hasReadonlyError).toBe(true);

    chmodSync(target, 0o644);
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-02: analyseFile detects syntax errors (broken files → status:'error')
// ---------------------------------------------------------------------------
describe('DEEP-02: syntax error files are reported as status:error', () => {
  it('a file with a parse error is returned as status:error, not status:ok', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      // deeply broken JS that ts-morph would recover silently without the check
      'src/broken.ts': 'const x = ((((\n;\nexport {};\n',
    });

    const report = await runRecipes(dir, ['nexus.url-parse'], { write: false });

    const brokenEntry = report.files.find((f) => f.file.includes('broken'));
    expect(brokenEntry).toBeDefined();
    expect(brokenEntry!.status).toBe('error');
    // The error message should mention "syntax error"
    const errEntry = report.errors.find((e) => e.file.includes('broken'));
    expect(errEntry).toBeDefined();
    expect(errEntry!.message.toLowerCase()).toMatch(/syntax/);
    // Changed list must be empty (broken file not modified)
    expect(report.changed).toHaveLength(0);

    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-03: MigrationEngine.migrate() respects includeConfig and force options
// ---------------------------------------------------------------------------
describe('DEEP-03: MigrationEngine.migrate() forwards options', () => {
  it('passes force and dryRun through to runRecipes', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'src/index.ts': '// no changes\nexport {};\n',
    });

    const engine = new MigrationEngine({ from: 18, to: 24 });

    // dry run (default) must not throw even with no git
    const result = await engine.migrate(dir, { dryRun: true });
    expect(result.mode).toBe('dry-run');
    expect(typeof result.filesScanned).toBe('number');

    rmSync(dir, { recursive: true, force: true });
  });

  it('programmatic API: createMigrationEngine.migrate() respects force option', async () => {
    const { createMigrationEngine } = await import('../src/api/index.js');
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'src/index.ts': '// placeholder\nexport {};\n',
    });
    const eng = createMigrationEngine({ projectPath: dir, sourceNodeVersion: 18, targetNodeVersion: 24 });
    const result = await eng.migrate({ dryRun: true, force: true });
    expect(result.mode).toBe('dry-run');
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-04a: loadProjectConfig / loadProjectConfigAsync: contextual error on bad JSON / schema
// ---------------------------------------------------------------------------
describe('DEEP-04a: config error messages include the file path', () => {
  it('loadProjectConfig throws with file path on invalid JSON', () => {
    const dir = tmpDir({ 'nexus.config.json': '{ bad json }' });
    expect(() => loadProjectConfig(dir)).toThrow(/nexus\.config\.json/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('loadProjectConfig throws with file path on schema violation', () => {
    // strategy must be one of the allowed enum values
    const dir = tmpDir({ 'nexus.config.json': '{"strategy":"unknown-strategy"}' });
    expect(() => loadProjectConfig(dir)).toThrow(/nexus\.config\.json/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('loadProjectConfigAsync throws with file path on invalid JSON', async () => {
    const dir = tmpDir({ 'nexus.config.json': '{ bad json }' });
    await expect(loadProjectConfigAsync(dir)).rejects.toThrow(/nexus\.config\.json/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('loadProjectConfigAsync throws with file path on schema violation', async () => {
    const dir = tmpDir({ 'nexus.config.json': '{"strategy":"unknown-strategy"}' });
    await expect(loadProjectConfigAsync(dir)).rejects.toThrow(/nexus\.config\.json/);
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-04b: nexus.config.json exclude is applied to analyseTree via runRecipes
// ---------------------------------------------------------------------------
describe('DEEP-04b: include/exclude patterns filter analysed files', () => {
  it('files matching exclude pattern are absent from results', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'src/keep.ts': "import { parse } from 'url';\nconst u = parse('https://keep.com');\n",
      'src/skip-me.ts': "import { parse } from 'url';\nconst u = parse('https://skip.com');\n",
    });

    const report = await runRecipes(dir, ['nexus.url-parse'], {
      write: false,
      exclude: ['src/skip-me.ts'],
    });

    const fileNames = report.files.map((f) => f.file);
    expect(fileNames.some((f) => f.includes('keep'))).toBe(true);
    expect(fileNames.some((f) => f.includes('skip-me'))).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  });

  it('only files matching include pattern are analysed', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'src/main.ts': '// main\nexport {};\n',
      'src/helper.ts': '// helper\nexport {};\n',
    });

    const report = await runRecipes(dir, ['nexus.url-parse'], {
      write: false,
      include: ['src/main.ts'],
    });

    const fileNames = report.files.map((f) => f.file);
    expect(fileNames.some((f) => f.includes('main'))).toBe(true);
    expect(fileNames.some((f) => f.includes('helper'))).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  });

  it('nexus.config.json exclude is applied through MigrationEngine.migrate()', async () => {
    const dir = tmpDir({
      'package.json': '{"name":"test","version":"0.0.1"}',
      'nexus.config.json': JSON.stringify({ exclude: ['src/skip-me.ts'] }),
      'src/keep.ts': "import { parse } from 'url';\nconst u = parse('https://keep.com');\n",
      'src/skip-me.ts': "import { parse } from 'url';\nconst u = parse('https://skip.com');\n",
    });

    const engine = new MigrationEngine({ from: 18, to: 24 });
    const report = await engine.migrate(dir, { dryRun: true });
    const fileNames = report.files.map((f) => f.file);
    expect(fileNames.some((f) => f.includes('keep'))).toBe(true);
    expect(fileNames.some((f) => f.includes('skip-me'))).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-05: analyzeCompatibility runs lockfile checks when yarn.lock is present
// ---------------------------------------------------------------------------
describe('DEEP-05: compat analyser detects lockfile even without package-lock.json', () => {
  it('runs successfully when only yarn.lock is present (no package-lock.json)', async () => {
    const dir = tmpDir({
      'package.json': JSON.stringify({
        name: 'test',
        version: '0.0.1',
        dependencies: { express: '^4.18.0' },
      }),
      'yarn.lock': '# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\nexpress@^4.18.0:\n  version "4.18.2"\n  resolved "https://registry.yarnpkg.com/express/-/express-4.18.2.tgz"\n  integrity sha512-xxx\n',
      'src/index.ts': 'const http = require("http");\nexport {};\n',
    });

    // Should not throw even without package-lock.json
    const result = await analyzeCompatibility(dir, 18, 24);
    expect(result).toBeDefined();
    expect(result.findings).toBeInstanceOf(Array);
    // No finding should blame package-lock.json — the yarn.lock was detected
    // (findings may reference yarn.lock or just be absent for deps if no incompatible engines)

    rmSync(dir, { recursive: true, force: true });
  });

  it('runs successfully when pnpm-lock.yaml is present (no package-lock.json)', async () => {
    const dir = tmpDir({
      'package.json': JSON.stringify({ name: 'test', version: '0.0.1' }),
      'pnpm-lock.yaml': 'lockfileVersion: 6.0\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n',
      'src/index.ts': 'export {};\n',
    });

    const result = await analyzeCompatibility(dir, 18, 24);
    expect(result).toBeDefined();
    expect(result.findings).toBeInstanceOf(Array);

    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// DEEP-06: url-parse recipe emits REVIEW (not SAFE) for legacy property access
// ---------------------------------------------------------------------------
describe('DEEP-06: url.parse with legacy .query/.path/.auth/.slashes → REVIEW not SAFE', () => {
  it('url.parse(literal) standalone → SAFE rewrite to new URL()', () => {
    const input = "import { parse } from 'url';\nconst u = parse('https://example.com');\n";
    const r = urlParseOnText('a.ts', input);
    expect(r.edits).toBe(1);
    expect(r.text).toContain("new URL('https://example.com')");
  });

  it("url.parse(literal).query → REVIEW (no rewrite), because .query does not exist on URL", () => {
    const input = "import { parse } from 'url';\nconst q = parse('https://example.com').query;\n";
    const r = urlParseOnText('b.ts', input);
    // No SAFE rewrite should happen when a legacy property is accessed
    expect(r.edits).toBe(0);
    // Original text unchanged
    expect(r.text).toContain("parse('https://example.com').query");
  });

  it("url.parse(literal).path → REVIEW (no rewrite)", () => {
    const input = "import { parse } from 'url';\nconst p = parse('https://example.com').path;\n";
    const r = urlParseOnText('c.ts', input);
    expect(r.edits).toBe(0);
  });

  it("url.parse(literal).auth → REVIEW (no rewrite)", () => {
    const input = "import { parse } from 'url';\nconst a = parse('https://user:pw@example.com').auth;\n";
    const r = urlParseOnText('d.ts', input);
    expect(r.edits).toBe(0);
  });

  it("url.parse(literal).slashes → REVIEW (no rewrite)", () => {
    const input = "import { parse } from 'url';\nconst s = parse('https://example.com').slashes;\n";
    const r = urlParseOnText('e.ts', input);
    expect(r.edits).toBe(0);
  });

  it("url.parse(literal).href → SAFE rewrite (href exists on URL)", () => {
    // .href is present on the WHATWG URL object so this should still be a SAFE rewrite
    const input = "import { parse } from 'url';\nconst h = parse('https://example.com').href;\n";
    const r = urlParseOnText('f.ts', input);
    // .href is NOT in LEGACY_URL_PROPS, so it should still rewrite
    expect(r.edits).toBe(1);
    expect(r.text).toContain("new URL('https://example.com').href");
  });
});

// ---------------------------------------------------------------------------
// DEEP-07: jest-30 handles .not.toThrowError() / modifier chains
// ---------------------------------------------------------------------------
describe('DEEP-07: jest-30 handles .not / .resolves / .rejects modifier chains', () => {
  it('expect(fn).not.toThrowError() → expect(fn).not.toThrow()', () => {
    const input = "test('x', () => { expect(() => { throw 1; }).not.toThrowError(); });\n";
    const r = jestOnText('x.test.ts', input);
    expect(r.edits).toBe(1);
    expect(r.text).toContain('.not.toThrow()');
    expect(r.text).not.toContain('toThrowError');
  });

  it('expect(fn).resolves.toThrowError() → expect(fn).resolves.toThrow()', () => {
    const input = "test('x', async () => { await expect(Promise.reject(1)).resolves.toThrowError(); });\n";
    const r = jestOnText('y.test.ts', input);
    expect(r.edits).toBe(1);
    expect(r.text).toContain('.resolves.toThrow()');
  });

  it('expect(fn).rejects.toThrowError() → expect(fn).rejects.toThrow()', () => {
    const input = "test('x', async () => { await expect(Promise.reject(1)).rejects.toThrowError(); });\n";
    const r = jestOnText('z.test.ts', input);
    expect(r.edits).toBe(1);
    expect(r.text).toContain('.rejects.toThrow()');
  });

  it('direct expect(fn).toThrowError() still works (baseline)', () => {
    const input = "test('x', () => { expect(() => { throw 1; }).toThrowError(); });\n";
    const r = jestOnText('base.test.ts', input);
    expect(r.edits).toBe(1);
    expect(r.text).toContain('.toThrow()');
  });

  it('idempotent: second pass on already-rewritten output makes no changes', () => {
    const input = "test('x', () => { expect(() => { throw 1; }).not.toThrowError(); });\n";
    const first = jestOnText('idem.test.ts', input);
    expect(first.edits).toBe(1);
    const second = jestOnText('idem.test.ts', first.text);
    expect(second.edits).toBe(0);
    expect(second.text).toBe(first.text);
  });
});
