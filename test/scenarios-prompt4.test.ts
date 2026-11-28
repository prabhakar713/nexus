import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { selectRecipesForTransition } from '../src/recipes/all.js';
import { runRecipes } from '../src/core/runner.js';
import { analyzeCompatibility } from '../src/compat/analyzer.js';

function makeScenarioRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-sc-p4-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

describe('Prompt 4 Realistic Migration Scenarios (A-D)', () => {
  it('Scenario A (18 -> 20): TypeScript Express + Jest + Docker service', async () => {
    const dir = makeScenarioRepo({
      'package.json': JSON.stringify({ name: 'svc-a', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.0' }, devDependencies: { jest: '^29.0.0' } }, null, 2),
      'Dockerfile': 'FROM node:18-alpine\n',
      'src/app.ts': `import express from 'express';\nconst app = express();\napp.get('/health', (_req, res) => res.json({ ok: true }));\n`,
    });
    try {
      const compat = await analyzeCompatibility(dir, 18, 20);
      expect(compat.fromMajor).toBe(18);
      expect(compat.toMajor).toBe(20);
      expect(compat.rules.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('Scenario B (20 -> 22): Fastify ESM + TypeScript + CI service', async () => {
    const dir = makeScenarioRepo({
      'package.json': JSON.stringify({ name: 'svc-b', version: '1.0.0', type: 'module', engines: { node: '>=20' }, dependencies: { fastify: '^4.26.0' } }, null, 2),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext' } }),
      'src/server.ts': `import Fastify from 'fastify';\nconst fastify = Fastify();\nfastify.get('/ip', (req, _reply) => ({ ip: req.connection.remoteAddress }));\nfastify.listen(3000, '0.0.0.0');\n`,
    });
    try {
      const selected = selectRecipesForTransition(20, 22).map((r) => r.id);
      expect(selected).toContain('nexus.fastify-5');
      const res = await runRecipes(dir, ['nexus.fastify-5'], { write: true });
      expect(res.totalEdits).toBe(2);
      const updated = readFileSync(path.join(dir, 'src/server.ts'), 'utf8');
      expect(updated).toContain('req.socket.remoteAddress');
      expect(updated).toContain("fastify.listen({ port: 3000, host: '0.0.0.0' })");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('Scenario C (22 -> 24): NestJS + native lockfile + Jest + Docker service', async () => {
    const dir = makeScenarioRepo({
      'package.json': JSON.stringify({ name: 'svc-c', version: '1.0.0', engines: { node: '>=22' }, dependencies: { '@nestjs/core': '^10.0.0', '@nestjs/common': '^10.0.0' } }, null, 2),
      'package-lock.json': JSON.stringify({ name: 'svc-c', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'svc-c', version: '1.0.0' }, 'node_modules/sharp': { version: '0.33.0' } } }),
      'src/main.ts': `import { NestFactory } from '@nestjs/core';\nimport { CacheModule } from '@nestjs/common';\nCacheModule.register();\nNestFactory.create({});\n`,
    });
    try {
      const compat = await analyzeCompatibility(dir, 22, 24);
      expect(compat.findings.some((f) => f.ruleId === 'NX-DEP-NATIVE' && f.title.includes('sharp'))).toBe(true);
      const res = await runRecipes(dir, ['nexus.nestjs-upgrade'], { write: false });
      expect(res.totalEdits).toBe(1);
      expect(res.confidenceCounts.REVIEW).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('Scenario D (18 -> 24): Banking-style Express microservice end-to-end', async () => {
    const dir = makeScenarioRepo({
      'package.json': JSON.stringify({ name: 'bank-gateway', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.0' } }, null, 2),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'commonjs', strict: true } }),
      'src/gateway.ts': [
        `import express from 'express';`,
        `import url from 'node:url';`,
        `import util from 'node:util';`,
        `const app = express();`,
        `app.del('/session', (_req, res) => {`,
        `  const target = url.parse('https://auth.bank.internal/v1');`,
        `  const tags: unknown = ['jwt'];`,
        `  if (util.isArray(tags)) res.json(200, { href: target.href });`,
        `});`,
      ].join('\n') + '\n',
    });
    try {
      const selected = selectRecipesForTransition(18, 24).map((r) => r.id);
      const res = await runRecipes(dir, selected, { write: true, typeAware: true });
      expect(res.totalEdits).toBeGreaterThanOrEqual(4);
      const out = readFileSync(path.join(dir, 'src/gateway.ts'), 'utf8');
      expect(out).toContain("app.delete('/session'");
      expect(out).toContain("new URL('https://auth.bank.internal/v1')");
      expect(out).toContain('Array.isArray(tags)');
      expect(out).toContain('res.status(200).json({ href: target.href })');

      // Idempotency check
      const again = await runRecipes(dir, selected, { write: false, typeAware: true });
      expect(again.totalEdits).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 25_000);
});
