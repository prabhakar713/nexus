import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  analyzeFrameworkAndTsIntelligence,
  filterFrameworkFindings,
} from '../src/intelligence/framework-intelligence.js';
import { runCli } from './cli-harness.js';
import { registerIntelligence } from '../src/cli/register-intelligence.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Framework-Aware & TypeScript-Aware Migration Intelligence (Task 13)', () => {
  it('detects Express + TypeScript + Jest + ts-node from manifests/configs and avoids false-positive framework hits', async () => {
    const dir = makeTmp('nx-fw-ts-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'express-ts-svc',
      type: 'module',
      dependencies: { express: '^4.19.2' },
      devDependencies: { typescript: '^5.6.0', '@types/node': '^18.0.0', 'ts-node': '^10.9.2', jest: '^29.7.0' },
    }));
    writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
    }));
    writeFileSync(path.join(dir, 'app.ts'), [
      "import express from 'express';",
      'const app = express();',
      'app.use((_req, _res, next) => next());',
      'export default app;',
    ].join('\n'));
    // Unrelated file mentioning fastify/koa in a comment must NOT trigger framework detection
    writeFileSync(path.join(dir, 'notes.js'), '// fastify koa nestjs mentioned in comment only\nexport const n = 1;\n');

    const report = await analyzeFrameworkAndTsIntelligence(dir, 24);
    expect(report.language).toBe('mixed');
    expect(report.frameworks.map((f) => f.name)).toEqual(['express']);
    expect(report.buildTools.map((b) => b.name)).toContain('typescript');
    expect(report.buildTools.map((b) => b.name)).toContain('ts-node');
    expect(report.testingTools.map((t) => t.name)).toContain('jest');
    expect(report.typescript.found).toBe(true);
    expect(report.typescript.strict).toBe(true);
    expect(report.astPatterns.some((p) => p.framework === 'express' && p.pattern === 'express.use()')).toBe(true);
    expect(report.validationProfiles.some((v) => v.technology === 'express')).toBe(true);
    expect(report.validationProfiles.some((v) => v.technology === 'typescript')).toBe(true);

    // Domain filtering separates typescript vs framework vs build-tool
    expect(filterFrameworkFindings(report.findings, 'typescript').every((f) => f.domain === 'typescript')).toBe(true);
    expect(filterFrameworkFindings(report.findings, 'framework').some((f) => f.id === 'FW-EXPRESS-4')).toBe(true);
    expect(filterFrameworkFindings(report.findings, 'build-tool').some((f) => f.id === 'BT-TSNODE')).toBe(true);
  });

  it('detects NestJS decorators & Fastify hooks and exposes nexus tech-stack CLI', async () => {
    const dir = makeTmp('nx-fw-nest-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'nest-svc',
      dependencies: { '@nestjs/core': '^10.0.0', fastify: '^4.26.0' },
      scripts: { test: 'node --test' },
    }));
    writeFileSync(path.join(dir, 'mod.ts'), [
      "import { Module } from '@nestjs/common';",
      '@Module({})',
      'export class AppModule {}',
    ].join('\n'));
    writeFileSync(path.join(dir, 'fast.js'), [
      "const fastify = require('fastify')();",
      "fastify.addHook('onRequest', async () => {});",
    ].join('\n'));

    const report = await analyzeFrameworkAndTsIntelligence(dir, 24);
    expect(report.frameworks.map((f) => f.name)).toEqual(['fastify', 'nestjs']);
    expect(report.testingTools.map((t) => t.name)).toContain('node:test');
    expect(report.astPatterns.some((p) => p.framework === 'nestjs' && p.pattern === '@Module')).toBe(true);
    expect(report.astPatterns.some((p) => p.framework === 'fastify' && p.pattern === 'fastify.addHook()')).toBe(true);

    const cli = await runCli(registerIntelligence, ['tech-stack', dir, '--to', '24', '--json']);
    expect(cli.exitCode).toBe(0);
    const parsed = JSON.parse(cli.stdout) as { frameworks: Array<{ name: string }> };
    expect(parsed.frameworks.map((f) => f.name)).toContain('nestjs');
  });
});
