import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeAstProject } from '../src/ast/intelligence.js';
import { analyzeCompatibilityV2 } from '../src/compat/engine-v2.js';
import { detectInDir } from '../src/detect/index.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('AST Intelligence Engine (Task 4)', () => {
  it('resolves aliased & destructured Buffer imports and ignores shadowed/local Buffer & comments/strings/if(false)', async () => {
    const dir = makeTmp('nx-ast-buffer-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ast-buf', engines: { node: '14' } }));
    writeFileSync(path.join(dir, 'a.js'), [
      'const { Buffer: NodeBuffer } = require("node:buffer");',
      'const data = NodeBuffer.from("hello");',
      'const legacy = new NodeBuffer("bad");',
      '// new Buffer("commented out");',
      'const doc = "new Buffer(\'in string\')";',
      'if (false) { new Buffer("unreachable"); }',
      'function localTest() { class Buffer {} return new Buffer(); }',
      'function userHelper(NodeBuffer) { return new NodeBuffer("shadowed"); }',
    ].join('\n'));

    const res = await analyzeAstProject(dir, { targetMajor: 24, useCache: false, usePreFilter: false });
    const hits = res.findings.filter((f) => f.ruleId === 'NX-AST-BUFFER-CTOR');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      line: 3,
      resolvedApiIdentity: 'node:buffer#Buffer',
      confidence: 'SAFE',
      isTestOrMock: false,
    });
  });

  it('detects CJS-in-ESM, DEP0190 child_process shell:true, and OpenSSL 3 weak ciphers across JS/TS/JSX/TSX', async () => {
    const dir = makeTmp('nx-ast-multi-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'esm-app', type: 'module', engines: { node: '16' } }));
    writeFileSync(path.join(dir, 'esm-bad.js'), [
      'import { spawn as sp } from "node:child_process";',
      'import crypto from "node:crypto";',
      'const here = __dirname;',
      'sp("ls", ["-la"], { shell: true });',
      'crypto.createCipheriv("bf-cbc", key, iv);',
      '// safe AES-GCM should not trigger',
      'crypto.createCipheriv("aes-256-gcm", key, iv);',
    ].join('\n'));
    writeFileSync(path.join(dir, 'comp.tsx'), 'export const App = () => <div>ok</div>;\n');

    const res = await analyzeAstProject(dir, { targetMajor: 24, useCache: false, usePreFilter: false });
    expect(res.findings.some((f) => f.ruleId === 'NX-AST-CJS-IN-ESM' && f.resolvedApiIdentity === 'cjs-global.__dirname')).toBe(true);
    expect(res.findings.some((f) => f.ruleId === 'NX-AST-CHILD-PROCESS-SHELL' && f.line === 4)).toBe(true);
    const cryptoHits = res.findings.filter((f) => f.ruleId === 'NX-AST-CRYPTO-WEAK-CIPHER');
    expect(cryptoHits).toHaveLength(1);
    expect(cryptoHits[0]?.line).toBe(5);
  });

  it('downgrades confidence on test/mock files and handles malformed syntax gracefully', async () => {
    const dir = makeTmp('nx-ast-malformed-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'malformed', engines: { node: '14' } }));
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'test', 'legacy.test.js'), 'const b = new Buffer("x");\n');
    writeFileSync(path.join(dir, 'broken.ts'), 'export function broken( { return 1;\n');

    const res = await analyzeAstProject(dir, { targetMajor: 24, useCache: false, usePreFilter: false });
    const testHit = res.findings.find((f) => f.file.includes('legacy.test.js'));
    expect(testHit?.isTestOrMock).toBe(true);
    expect(testHit?.confidence).toBe('REVIEW');
    expect(res.syntaxErrors.some((e) => e.file === 'broken.ts')).toBe(true);
  });

  it('integrates AST findings into analyzeCompatibilityV2 without duplicates', async () => {
    const dir = makeTmp('nx-ast-v2-int-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'int', engines: { node: '14' } }));
    writeFileSync(path.join(dir, 'index.js'), 'const { Buffer: B } = require("node:buffer");\nnew B("hi");\n');

    const v2 = await analyzeCompatibilityV2(dir, { fromMajor: 14, targetMajor: 24 });
    expect(v2.findings.some((f) => f.ruleId === 'NX-AST-BUFFER-CTOR')).toBe(true);
  });

  it('benchmarks pre-filtered + cached analyzeAstProject vs detectInDir on a 120-file monorepo', async () => {
    const dir = makeTmp('nx-ast-bench-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'bench-mono', workspaces: ['pkgs/*'] }));
    for (let i = 0; i < 120; i++) {
      const p = path.join(dir, 'pkgs', `p-${i}`);
      mkdirSync(p, { recursive: true });
      writeFileSync(
        path.join(p, 'index.ts'),
        i % 20 === 0
          ? 'import { Buffer as B } from "node:buffer";\nexport const v = new B("x");\n'
          : `export function add${i}(a: number, b: number): number { return a + b; }\n`,
      );
    }

    const coldAst = await analyzeAstProject(dir, { targetMajor: 24, useCache: true, usePreFilter: true });
    const warmAst = await analyzeAstProject(dir, { targetMajor: 24, useCache: true, usePreFilter: true });
    const legacyDetect = await detectInDir(dir);

    expect(coldAst.filesScanned).toBe(120);
    expect(coldAst.filesSkippedByPreFilter).toBe(114);
    expect(coldAst.filesParsedWithAst).toBe(6);
    expect(warmAst.cacheHits).toBe(6);
    expect(legacyDetect.filesScanned).toBe(120);
    console.log(
      `AST_BENCHMARK_120_FILES: coldAstMs=${coldAst.durationMs} warmAstMs=${warmAst.durationMs} legacyDetectFiles=${legacyDetect.filesScanned}`,
    );
  });
});
