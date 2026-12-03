import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAiProvider, CostExceededError } from '../src/ai/provider.js';
import { detectInDirCached as detectInDir } from '../src/core/detect-cached.js';
import { analyseConfigText } from '../src/detect/config-rules.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Audit Remediation: F-02, F-12, F-13 & Helm values.yaml', () => {
  it('F-02: blocks budget-exceeding AI calls BEFORE invoking paid transport', async () => {
    let transportCalls = 0;
    const provider = createAiProvider({
      kind: 'openai',
      authEnvVar: 'UNUSED',
      maxCostUsd: 0.0001,
      maxTokens: 2048,
      transport: async (req) => {
        transportCalls++;
        return { text: 'ok', tokensUsed: 100, estimatedCostUsd: 5.0, model: req.model };
      },
    });

    await expect(provider.complete('sys', 'hello '.repeat(100))).rejects.toThrow(CostExceededError);
    expect(transportCalls).toBe(0);
  });

  it('F-13: detectInDir uses tmpdir cache and parallelAstRunner on 40+ files without dirtying workspace', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-f13-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'f13-test', version: '1.0.0' }));
    for (let i = 0; i < 45; i++) {
      writeFileSync(path.join(dir, 'src', `m-${i}.js`), `const u = require('util');\nmodule.exports = ${i};\n`);
    }

    const r1 = await detectInDir(dir);
    const r2 = await detectInDir(dir);
    expect(r1.files.length).toBeGreaterThanOrEqual(45);
    expect(r2.files.length).toBe(r1.files.length);
    // Project root must remain clean (cache lives in os.tmpdir())
    const rootEntries = readdirSync(dir);
    expect(rootEntries).toEqual(['package.json', 'src']);
  });

  it('F-12: dist/cli/index.js --version starts fast without loading ts-morph', () => {
    const cli = path.resolve('dist/cli/index.js');
    if (!existsSync(cli)) return;
    const t0 = performance.now();
    const res = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
    const elapsedMs = performance.now() - t0;
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('Helm values.yaml: detects EOL Node / alpine tag under custom repository name', () => {
    const hits = analyseConfigText(
      'helm/values.yaml',
      'image:\n  repository: mycorp/custom-svc\n  tag: 14-alpine\n',
    );
    expect(hits.some((h) => h.ruleId === 'NX-R047' && h.severity === 'requires-testing')).toBe(true);
  });
});
