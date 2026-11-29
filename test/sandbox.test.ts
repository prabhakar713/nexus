import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { newAnalysisProject } from '../src/core/project.js';

/**
 * Static sandbox check (T24, enforced in CI because it is an ordinary test).
 * Every module under src/recipes and src/detect, and every module they import from this repository, must not:
 *  - import a write-capable node:fs API (only the read-only names below may be imported, and never the whole module);
 *  - import node:net, http, https, http2, tls, dgram, dns, child_process, cluster, worker_threads, vm, or a network client;
 *  - call fetch, XMLHttpRequest, WebSocket or EventSource;
 *  - use require() or a dynamic import() (a computed module name would defeat this check);
 *  - read a clock, a random number, the environment or the working directory (a recipe is a pure function of source text).
 * Modules under src/recipes (and what they import) may not read the file system at all.
 */
const root = path.resolve(import.meta.dirname, '..');

const READ_ONLY_FS = new Set(['readFileSync', 'existsSync', 'statSync', 'lstatSync', 'readdirSync', 'realpathSync', 'accessSync', 'readFile', 'readdir', 'stat', 'lstat', 'realpath', 'access']);
const FS_MODULES = new Set(['fs', 'fs/promises']);
const FORBIDDEN_MODULES = new Set(['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns', 'dns/promises', 'child_process', 'cluster', 'worker_threads', 'vm', 'inspector', 'undici', 'node-fetch', 'axios', 'got', 'ws', 'cross-fetch']);
const FORBIDDEN_GLOBALS = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']);
const IMPURE_MEMBERS = new Set(['Math.random', 'process.env', 'process.cwd', 'process.argv', 'process.hrtime', 'performance.now', 'Date.now', 'crypto.randomUUID', 'crypto.randomBytes']);

const norm = (m: string) => m.replace(/^node:/, '');

export function checkSource(text: string, opts: { file: string; noFs: boolean }): string[] {
  const out: string[] = [];
  const sf = newAnalysisProject().createSourceFile('/' + opts.file.replace(/\\/g, '/'), text, { overwrite: true });
  const bad = (n: Node, why: string) => out.push(`${opts.file}:${n.getStartLineNumber()} ${why}`);
  const checkModule = (n: Node, spec: string, named: string[] | null, whole: boolean) => {
    const m = norm(spec);
    if (FORBIDDEN_MODULES.has(m)) bad(n, `imports ${spec}`);
    if (FS_MODULES.has(m)) {
      if (opts.noFs) bad(n, `imports ${spec}, but recipes must not read the file system`);
      else if (whole || named === null) bad(n, `imports the whole ${spec} module; import only read-only names`);
      else for (const x of named) if (!READ_ONLY_FS.has(x)) bad(n, `imports ${x} from ${spec}, which is not on the read-only list`);
    }
  };
  for (const d of sf.getImportDeclarations()) {
    const named = d.getNamedImports().map((s) => s.getName());
    checkModule(d, d.getModuleSpecifierValue(), named, d.getDefaultImport() !== undefined || d.getNamespaceImport() !== undefined);
  }
  for (const d of sf.getExportDeclarations()) {
    const spec = d.getModuleSpecifierValue();
    if (spec) checkModule(d, spec, d.getNamedExports().map((s) => s.getName()), d.getNamedExports().length === 0);
  }
  sf.forEachDescendant((n) => {
    if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      if (callee.getKind() === SyntaxKind.ImportKeyword) bad(n, 'uses a dynamic import()');
      else if (Node.isIdentifier(callee) && callee.getText() === 'require') bad(n, 'uses require()');
      else if (Node.isIdentifier(callee) && FORBIDDEN_GLOBALS.has(callee.getText())) bad(n, `calls ${callee.getText()}`);
    }
    if (Node.isNewExpression(n)) {
      const callee = n.getExpression();
      if (Node.isIdentifier(callee) && (FORBIDDEN_GLOBALS.has(callee.getText()) || callee.getText() === 'Date')) bad(n, `constructs ${callee.getText()}`);
    }
    if (Node.isImportEqualsDeclaration(n)) bad(n, 'uses import = require()');
    if (Node.isPropertyAccessExpression(n)) {
      const t = n.getText().replace(/\s+/g, '');
      if (IMPURE_MEMBERS.has(t)) bad(n, `reads ${t} (a recipe is a pure function of source text)`);
    }
  });
  return out;
}

function listTs(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`.replace(/\\/g, '/');
    return e.isDirectory() ? listTs(rel) : e.name.endsWith('.ts') ? [rel] : [];
  });
}

function relativeImports(text: string, from: string): string[] {
  const sf = newAnalysisProject().createSourceFile('/x.ts', text, { overwrite: true });
  const specs = [...sf.getImportDeclarations().map((d) => d.getModuleSpecifierValue()), ...sf.getExportDeclarations().map((d) => d.getModuleSpecifierValue()).filter((s): s is string => !!s)];
  return specs.filter((s) => s.startsWith('.')).map((s) => path.posix.join(path.posix.dirname(from.replace(/\\/g, '/')), s.replace(/\.js$/, '.ts')));
}

function closure(entries: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    if (!existsSync(path.join(root, f))) throw new Error(`import of a missing module: ${f}`);
    queue.push(...relativeImports(readFileSync(path.join(root, f), 'utf8'), f));
  }
  return [...seen].sort();
}

describe('sandbox: recipes and detect rules are pure, offline and read-only (T24)', () => {
  const recipeEntries = listTs('src/recipes');
  const detectEntries = listTs('src/detect');
  it('there are modules to check (the test is not vacuous)', () => {
    expect(recipeEntries.length).toBeGreaterThanOrEqual(7);
    expect(detectEntries.length).toBeGreaterThanOrEqual(2);
  });
  it('T36: the walk covers the config recipes (src/recipes/config) and everything they import', () => {
    for (const f of ['src/recipes/config/index.ts', 'src/recipes/config/types.ts', 'src/recipes/config/node-flags.ts', 'src/recipes/config/container-node-tag.ts', 'src/recipes/all.ts']) expect(recipeEntries, f).toContain(f);
    const all = closure(recipeEntries);
    for (const f of ['src/core/runtime-bump.ts', 'src/core/node-version.ts', 'src/core/edit.ts']) expect(all, f).toContain(f);
    expect(all).not.toContain('src/core/runner.ts'); // the runner reads and writes files and is NOT reachable from a recipe
    expect(all).not.toContain('src/core/config-verify.ts');
  });
  it('every recipe module and everything it imports is pure: no file system, no network, no process, no clock', () => {
    const violations = closure(recipeEntries).flatMap((f) => checkSource(readFileSync(path.join(root, f), 'utf8'), { file: f, noFs: true }));
    expect(violations).toEqual([]);
  });
  it('every detect module and everything it imports has no write-capable fs API, no network, no child process', () => {
    const violations = closure(detectEntries).flatMap((f) => checkSource(readFileSync(path.join(root, f), 'utf8'), { file: f, noFs: false }));
    expect(violations).toEqual([]);
  });
  it('the files that the checks reach include the shared core modules (the walk follows imports)', () => {
    const all = closure([...recipeEntries, ...detectEntries]);
    for (const f of ['src/core/edit.ts', 'src/core/binding.ts', 'src/core/recipe.ts', 'src/core/files.ts']) expect(all, f).toContain(f);
    expect(closure(recipeEntries)).not.toContain('src/core/files.ts');
  });

  describe('the checker catches each violation (so a pass means something)', () => {
    const cases: Array<[string, string, RegExp, boolean]> = [
      ['write API', "import { writeFileSync } from 'node:fs';\n", /not on the read-only list/, false],
      ['rename', "import { renameSync as r } from 'fs';\n", /renameSync/, false],
      ['fs/promises write', "import { writeFile } from 'node:fs/promises';\n", /writeFile/, false],
      ['whole fs module', "import fs from 'node:fs';\n", /whole/, false],
      ['namespace fs', "import * as fs from 'fs';\n", /whole/, false],
      ['re-export of fs', "export * from 'fs';\n", /whole/, false],
      ['any fs in a recipe', "import { readFileSync } from 'node:fs';\n", /must not read the file system/, true],
      ['net', "import net from 'node:net';\n", /imports node:net/, false],
      ['http', "import { get } from 'http';\n", /imports http/, false],
      ['https', "import https from 'node:https';\n", /node:https/, false],
      ['child_process', "import { spawn } from 'node:child_process';\n", /child_process/, false],
      ['a network client', "import axios from 'axios';\n", /axios/, false],
      ['fetch', "await fetch('x');\n", /calls fetch/, false],
      ['require', "const x = require('fs');\n", /require\(\)/, false],
      ['dynamic import', "const m = await import(name);\n", /dynamic import/, false],
      ['import equals', "import fs = require('fs');\n", /import = require/, false],
      ['random', 'const n = Math.random();\n', /Math\.random/, false],
      ['environment', 'const v = process.env.X;\n', /process\.env/, false],
      ['working directory', 'const v = process.cwd();\n', /process\.cwd/, false],
      ['clock', 'const t = Date.now();\n', /Date\.now/, false],
      ['new Date', 'const t = new Date();\n', /constructs Date/, false],
    ];
    for (const [name, src, re, noFs] of cases) {
      it(name, () => expect(checkSource(src, { file: 'x.ts', noFs }).join('\n')).toMatch(re));
    }
    it('read-only fs names and ordinary code pass', () => {
      expect(checkSource("import { readFileSync, statSync } from 'node:fs';\nimport path from 'node:path';\nexport const f = (p: string) => readFileSync(path.join(p, 'x'), 'utf8').length + statSync(p).size;\n", { file: 'x.ts', noFs: false })).toEqual([]);
    });
  });
});
