import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planDependencyUpgrade } from '../src/deps/planner.js';

function makeScenario(pkg: Record<string, unknown>, lock: Record<string, unknown>, files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-p5-sc-'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock, null, 2), 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('Prompt 5 Realistic Dependency & Framework Scenarios (A-E)', () => {
  it('Scenario A: Express microservice (18 -> 24, TS, MongoDB, JWT, Jest)', async () => {
    const dir = makeScenario(
      { name: 'sc-a', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.0', mongodb: '^6.3.0', jsonwebtoken: '^9.0.0' }, devDependencies: { typescript: '^5.3.0', jest: '^29.7.0' } },
      {
        name: 'sc-a', version: '1.0.0', lockfileVersion: 3,
        packages: {
          '': { name: 'sc-a', version: '1.0.0' },
          'node_modules/express': { version: '4.18.2' },
          'node_modules/mongodb': { version: '6.3.0' },
          'node_modules/jsonwebtoken': { version: '9.0.0' },
          'node_modules/typescript': { version: '5.3.3' },
          'node_modules/jest': { version: '29.7.0' },
        },
      },
      { 'src/app.ts': "import express from 'express';\nexport const app = express();\n" },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 24, strategy: 'recommended', bankingProfile: true });
      expect(plan.frameworks.detected.map((d) => d.packageName)).toEqual(expect.arrayContaining(['express', 'typescript', 'jest']));
      expect(plan.bankingProfile?.domainsDetected).toEqual(expect.arrayContaining(['auth', 'database']));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Scenario B: NestJS microservice (20 -> 24, TS, PostgreSQL, Redis, Jest)', async () => {
    const dir = makeScenario(
      { name: 'sc-b', version: '1.0.0', engines: { node: '>=20' }, dependencies: { '@nestjs/core': '^10.3.0', pg: '^8.11.0', ioredis: '^5.3.0' }, devDependencies: { typescript: '^5.4.0', jest: '^29.7.0' } },
      {
        name: 'sc-b', version: '1.0.0', lockfileVersion: 3,
        packages: {
          '': { name: 'sc-b', version: '1.0.0' },
          'node_modules/@nestjs/core': { version: '10.3.0' },
          'node_modules/pg': { version: '8.11.0' },
          'node_modules/ioredis': { version: '5.3.2' },
          'node_modules/typescript': { version: '5.4.2' },
          'node_modules/jest': { version: '29.7.0' },
        },
      },
      { 'src/main.ts': "import { NestFactory } from '@nestjs/core';\n" },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 20, toMajor: 24, strategy: 'recommended', bankingProfile: true });
      const nest = plan.frameworks.detected.find((d) => d.packageName === '@nestjs/core');
      expect(nest?.linkedRecipes).toContain('nexus.nestjs-upgrade');
      expect(plan.bankingProfile?.hits.some((h) => h.packageName === 'pg')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Scenario C: Fastify ESM service (18 -> 22, Kafka, native dependency)', async () => {
    const dir = makeScenario(
      { name: 'sc-c', version: '1.0.0', type: 'module', engines: { node: '>=18' }, dependencies: { fastify: '^4.26.0', kafkajs: '^2.2.4', bcrypt: '^5.1.1' } },
      {
        name: 'sc-c', version: '1.0.0', lockfileVersion: 3,
        packages: {
          '': { name: 'sc-c', version: '1.0.0' },
          'node_modules/fastify': { version: '4.26.0' },
          'node_modules/kafkajs': { version: '2.2.4' },
          'node_modules/bcrypt': { version: '5.1.1', dependencies: { 'node-addon-api': '^5.0.0' } },
        },
      },
      { 'src/server.mjs': "import Fastify from 'fastify';\n" },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 22, strategy: 'recommended', bankingProfile: true });
      expect(plan.nativeModules.modules.some((m) => m.name === 'bcrypt' && m.abiKind === 'napi')).toBe(true);
      expect(plan.recommendations.some((r) => r.packageName === 'fastify' && r.linkedRecipes.includes('nexus.fastify-5'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Scenario D: Legacy CommonJS application (14 -> 20, lockfileVersion 1)', async () => {
    const dir = makeScenario(
      { name: 'sc-d', version: '1.0.0', engines: { node: '>=14' }, dependencies: { express: '^4.17.1', 'body-parser': '^1.19.0' } },
      {
        name: 'sc-d', version: '1.0.0', lockfileVersion: 1,
        dependencies: {
          express: { version: '4.17.3', requires: { 'body-parser': '1.19.2' } },
          'body-parser': { version: '1.19.2' },
        },
      },
      { 'index.js': "const express = require('express');\n" },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 14, toMajor: 20, strategy: 'minimal' });
      expect(plan.graphSummary.totalPackages).toBeGreaterThanOrEqual(2);
      expect(plan.dryRunManifestPatch.enginesNode).toBe('>=20');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Scenario E: Banking-style service (18 -> 24, auth, DB, messaging, telemetry, approval gates)', async () => {
    const dir = makeScenario(
      { name: 'sc-e', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.2', jose: '^5.2.0', oracledb: '^6.3.0', amqplib: '^0.10.3', pino: '^8.19.0' } },
      {
        name: 'sc-e', version: '1.0.0', lockfileVersion: 3,
        packages: {
          '': { name: 'sc-e', version: '1.0.0' },
          'node_modules/express': { version: '4.18.2' },
          'node_modules/jose': { version: '5.2.0' },
          'node_modules/oracledb': { version: '6.3.0', hasInstallScript: true },
          'node_modules/amqplib': { version: '0.10.3' },
          'node_modules/pino': { version: '8.19.0' },
        },
      },
      { 'src/server.ts': "import express from 'express';\n" },
    );
    try {
      const plan = await planDependencyUpgrade(dir, { fromMajor: 18, toMajor: 24, strategy: 'security', bankingProfile: true });
      expect(plan.bankingProfile?.domainsDetected).toEqual(['auth', 'database', 'messaging', 'observability']);
      expect(plan.approvalGates.length).toBeGreaterThanOrEqual(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
