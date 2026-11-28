import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildDependencyGraph, impactOf } from '../src/deps/graph.js';
import { classifyNativeModules } from '../src/deps/native.js';
import { evaluateBankingProfile } from '../src/deps/banking-profile.js';
import { detectFrameworksAndTooling } from '../src/deps/frameworks.js';
import { planDependencyUpgrade } from '../src/deps/planner.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

function makeFixture(pkg: Record<string, unknown>, lock?: Record<string, unknown>, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-deps-eng-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  if (lock) writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock, null, 2), 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('Prompt 5 Dependency & Framework Engine', () => {
  it('buildDependencyGraph detects duplicates, peer conflicts, cycles, missing entries, and transitive impact', () => {
    const dir = makeFixture(
      {
        name: 'graph-svc',
        version: '1.0.0',
        dependencies: { a: '^1.0.0', 'missing-pkg': '^1.0.0', 'git-pkg': 'github:org/repo#main' },
      },
      {
        name: 'graph-svc',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'graph-svc', version: '1.0.0', dependencies: { a: '^1.0.0', 'missing-pkg': '^1.0.0', 'git-pkg': 'github:org/repo#main' } },
          'node_modules/a': { version: '1.0.0', dependencies: { b: '^1.0.0' }, peerDependencies: { react: '^18.0.0' } },
          'node_modules/b': { version: '1.0.0', dependencies: { a: '^1.0.0', shared: '^1.0.0' } },
          'node_modules/shared': { version: '1.0.0' },
          'node_modules/a/node_modules/shared': { version: '2.0.0' },
        },
      },
    );

    try {
      const g = buildDependencyGraph(dir);
      expect(g.duplicates).toEqual([{ name: 'shared', versions: ['1.0.0', '2.0.0'] }]);
      expect(g.peerConflicts).toEqual([
        { consumer: 'a', peer: 'react', requiredRange: '^18.0.0', installedVersion: null, reason: 'missing' },
      ]);
      expect(g.cycles.length).toBeGreaterThan(0);
      expect(g.missingFromLockfile.some((m) => m.name === 'missing-pkg')).toBe(true);
      expect(g.nonRegistrySpecifiers).toEqual([{ name: 'git-pkg', range: 'github:org/repo#main', kind: 'git' }]);
      expect(impactOf(g, 'shared')).toEqual(expect.arrayContaining(['a', 'b']));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('classifyNativeModules distinguishes napi vs v8-abi vs platform-binary', () => {
    const dir = makeFixture(
      { name: 'native-svc', version: '1.0.0', dependencies: { sharp: '^0.33.0', 'legacy-addon': '^1.0.0', esbuild: '^0.20.0' } },
      {
        name: 'native-svc',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'native-svc', version: '1.0.0' },
          'node_modules/sharp': { version: '0.33.0', dependencies: { 'node-addon-api': '^7.0.0' } },
          'node_modules/legacy-addon': { version: '1.0.0', hasInstallScript: true, dependencies: { nan: '^2.18.0' } },
          'node_modules/esbuild': { version: '0.20.0', os: ['darwin'], cpu: ['arm64'] },
        },
      },
    );

    try {
      const g = buildDependencyGraph(dir);
      const rep = classifyNativeModules(g, 24);
      expect(rep.modules.find((m) => m.name === 'sharp')?.abiKind).toBe('napi');
      expect(rep.modules.find((m) => m.name === 'legacy-addon')?.abiKind).toBe('v8-abi');
      expect(rep.modules.find((m) => m.name === 'esbuild')?.abiKind).toBe('platform-binary');
      expect(rep.requiresRebuildCount).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('evaluateBankingProfile and detectFrameworksAndTooling link to NEXUS recipes', async () => {
    const dir = makeFixture(
      { name: 'fw-svc', version: '1.0.0', dependencies: { express: '^4.18.2', jsonwebtoken: '^9.0.0', pg: '^8.11.0', kafkajs: '^2.2.0' } },
      {
        name: 'fw-svc',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'fw-svc', version: '1.0.0' },
          'node_modules/express': { version: '4.18.2' },
          'node_modules/jsonwebtoken': { version: '9.0.0' },
          'node_modules/pg': { version: '8.11.0' },
          'node_modules/kafkajs': { version: '2.2.0' },
        },
      },
      { 'src/index.js': "const express = require('express');\n" },
    );

    try {
      const g = buildDependencyGraph(dir);
      const bank = evaluateBankingProfile(g);
      expect(bank.domainsDetected).toEqual(['auth', 'database', 'messaging']);

      const fw = await detectFrameworksAndTooling(dir, 18, 24, g);
      const exp = fw.detected.find((d) => d.packageName === 'express');
      expect(exp?.importedInSource).toBe(true);
      expect(exp?.linkedRecipes).toContain('nexus.express-5');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('planDependencyUpgrade supports strategies and CLI commands deps-graph, deps-plan, frameworks detect', async () => {
    const dir = makeFixture(
      { name: 'plan-svc', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.2', 'continuation-local-storage': '^3.2.1' } },
      {
        name: 'plan-svc',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'plan-svc', version: '1.0.0' },
          'node_modules/express': { version: '4.18.2' },
          'node_modules/continuation-local-storage': { version: '3.2.1' },
        },
      },
    );

    try {
      const minimal = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 24, strategy: 'minimal', bankingProfile: true });
      const rec = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 24, strategy: 'recommended', bankingProfile: true });
      expect(minimal.dryRunManifestPatch.enginesNode).toBe('>=24');
      expect(rec.recommendations.some((r) => r.packageName === 'express')).toBe(true);

      const gOut = execFileSync(process.execPath, [CLI_PATH, 'deps-graph', dir, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(gOut).schema).toBe(1);

      const pOut = execFileSync(process.execPath, [CLI_PATH, 'deps-plan', dir, '--from', '18', '--to', '24', '--strategy', 'recommended', '--json'], { encoding: 'utf8' });
      expect(JSON.parse(pOut).strategy).toBe('recommended');

      const fOut = execFileSync(process.execPath, [CLI_PATH, 'frameworks', 'detect', dir, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(fOut).detected.some((d: { packageName: string }) => d.packageName === 'express')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('planDependencyUpgrade recommends paired @fastify/* plugin upgrades when Fastify 4 -> 5 is triggered', async () => {
    const dir = makeFixture(
      { name: 'fastify-plug-svc', version: '1.0.0', dependencies: { fastify: '^4.26.0', '@fastify/cors': '^9.0.0', '@fastify/helmet': '^11.1.1' } },
      {
        name: 'fastify-plug-svc',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'fastify-plug-svc', version: '1.0.0' },
          'node_modules/fastify': { version: '4.26.0' },
          'node_modules/@fastify/cors': { version: '9.0.1' },
          'node_modules/@fastify/helmet': { version: '11.1.1' },
        },
      },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 24, strategy: 'recommended' });
      expect(plan.recommendations.some((r) => r.packageName === '@fastify/cors' && r.linkedRecipes.includes('nexus.fastify-5'))).toBe(true);
      expect(plan.recommendations.some((r) => r.packageName === '@fastify/helmet' && r.linkedRecipes.includes('nexus.fastify-5'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
