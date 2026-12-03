import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectInDir } from '../src/detect/index.js';
import { applyTypeAwarePass } from '../src/detect/type-aware.js';
import { buildDependencyGraph } from '../src/deps/graph.js';
import { classifyNativeModules } from '../src/deps/native.js';
import { analyzeDependencyIntelligence } from '../src/deps/intelligence.js';
import { discoverEnterpriseInventory } from '../src/enterprise/multi-service.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';
import { analyzeDatabaseCloudAndApis, compareApiInventories } from '../src/intelligence/infra-db-analyzer.js';
import { buildEnterpriseRecommendations } from '../src/intelligence/recommendation-engine.js';
import { runValidationPipeline } from '../src/healing/validation-pipeline.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function buildLockfilePackages(count: number, extra: Record<string, Record<string, unknown>> = {}) {
  const packages: Record<string, Record<string, unknown>> = {
    '': { name: 'stress-app', version: '1.0.0', dependencies: {} as Record<string, string> },
  };
  const rootDeps = packages['']!.dependencies as Record<string, string>;
  for (let i = 0; i < count; i++) {
    const name = `ent-pkg-${i}`;
    rootDeps[name] = '1.0.0';
    packages[`node_modules/${name}`] = { version: '1.0.0', engines: { node: '>=18' } };
  }
  for (const [k, v] of Object.entries(extra)) {
    packages[k] = v;
  }
  return { name: 'stress-app', version: '1.0.0', lockfileVersion: 3, packages };
}

function generateRouteFile(filePath: string, count: number, offset = 0, useTs = false) {
  const lines = [
    useTs ? "import express from 'express';" : "const express = require('express');",
    'const router = express.Router();',
    'const auth = (req, res, next) => next();',
  ];
  for (let i = 0; i < count; i++) {
    const id = offset + i;
    const method = i % 2 === 0 ? 'get' : 'post';
    lines.push(`router.${method}('/api/v1/resource-${id}', auth, (req, res) => res.json({ ok: true, id: ${id} }));`);
  }
  lines.push(useTs ? 'export default router;' : 'module.exports = router;');
  writeFileSync(filePath, lines.join('\n') + '\n');
}

describe('Phase 7 Enterprise Stress Tests (Tests A–E)', () => {
  it('Test A: Medium Express + MongoDB project (75 deps, 25 REST APIs)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-stress-a-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const lock = buildLockfilePackages(73, {
      'node_modules/express': { version: '4.19.2' },
      'node_modules/mongoose': { version: '7.6.0' },
    });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'stress-test-a',
      version: '1.0.0',
      engines: { node: '18.x' },
      dependencies: { ...(lock.packages['']!.dependencies as Record<string, string>), express: '^4.19.2', mongoose: '^7.6.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    generateRouteFile(path.join(dir, 'src', 'routes.js'), 25);
    writeFileSync(path.join(dir, 'src', 'db.js'), "const mongoose = require('mongoose');\nasync function init() { await mongoose.connect(process.env.MONGO_URL, { useNewUrlParser: true, useUnifiedTopology: true }); }\nmodule.exports = { init };\n");

    const t0 = performance.now();
    const graph = buildDependencyGraph(dir);
    const apiInfra = await analyzeDatabaseCloudAndApis(dir);
    const detect = await detectInDir(dir);
    const elapsedMs = Math.round(performance.now() - t0);

    expect(Object.keys(graph.nodes).length).toBeGreaterThanOrEqual(75);
    expect(apiInfra.routes.length).toBe(25);
    expect(apiInfra.clients).toContain('mongoose');
    expect(apiInfra.findings.some((f) => f.category === 'mongodb')).toBe(true);
    expect(detect.filesScanned).toBe(2);
    expect(elapsedMs).toBeLessThan(15000);
  });

  it('Test B: Large TypeScript backend (350 deps, 110 REST APIs, Redis + PostgreSQL)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-stress-b-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src', 'routes'), { recursive: true });
    const lock = buildLockfilePackages(347, {
      'node_modules/express': { version: '4.19.2' },
      'node_modules/ioredis': { version: '5.3.2' },
      'node_modules/pg': { version: '8.11.5' },
    });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'stress-test-b',
      version: '1.0.0',
      engines: { node: '18.20.0' },
      dependencies: { ...(lock.packages['']!.dependencies as Record<string, string>), express: '^4.19.2', ioredis: '^5.3.2', pg: '^8.11.5' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    for (let f = 0; f < 5; f++) {
      generateRouteFile(path.join(dir, 'src', 'routes', `r${f}.ts`), 22, f * 22, true);
    }
    writeFileSync(path.join(dir, 'src', 'infra.ts'), "import Redis from 'ioredis';\nimport { Pool } from 'pg';\nexport const redis = new Redis();\nexport const pool = new Pool();\n");

    const t0 = performance.now();
    const graph = buildDependencyGraph(dir);
    const apiInfra = await analyzeDatabaseCloudAndApis(dir);
    const val = await runValidationPipeline(dir, { targetMajor: 24, transformationCompleted: true, executeScripts: false });
    const elapsedMs = Math.round(performance.now() - t0);

    expect(Object.keys(graph.nodes).length).toBeGreaterThanOrEqual(350);
    expect(apiInfra.routes.length).toBe(110);
    expect(apiInfra.clients).toEqual(expect.arrayContaining(['ioredis', 'pg']));
    expect(val.dependencyIntegrityPassed).toBe(true);
    expect(elapsedMs).toBeLessThan(15000);
  });

  it('Test C: Event-driven Kafka application (520 deps, 60 topics, DLQ + Schema Registry)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-stress-c-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src', 'workers'), { recursive: true });
    const lock = buildLockfilePackages(518, {
      'node_modules/kafkajs': { version: '2.2.4' },
      'node_modules/@kafkajs/confluent-schema-registry': { version: '3.5.0' },
    });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'stress-test-c',
      version: '1.0.0',
      engines: { node: '20.x' },
      dependencies: { ...(lock.packages['']!.dependencies as Record<string, string>), kafkajs: '^2.2.4', '@kafkajs/confluent-schema-registry': '^3.5.0' },
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));

    for (let w = 0; w < 6; w++) {
      const topicList = Array.from({ length: 10 }, (_, j) => `'orders.events.${w * 10 + j}'`).join(', ');
      writeFileSync(
        path.join(dir, 'src', 'workers', `worker${w}.js`),
        [
          "const { Kafka, Partitioners } = require('kafkajs');",
          "const { SchemaRegistry } = require('@kafkajs/confluent-schema-registry');",
          'const kafka = new Kafka({ clientId: "svc", brokers: [process.env.KAFKA_BROKER] });',
          `const consumer = kafka.consumer({ groupId: 'grp-${w}' });`,
          'const producer = kafka.producer({ createPartitioner: Partitioners.LegacyPartitioner });',
          'async function start() {',
          `  await consumer.subscribe({ topics: [${topicList}] });`,
          `  await producer.send({ topic: 'orders.dlq.${w}', messages: [{ value: 'retry' }] });`,
          '}',
          "process.on('SIGTERM', async () => { await consumer.disconnect(); await producer.disconnect(); });",
          'module.exports = { start };',
        ].join('\n') + '\n',
      );
    }

    const t0 = performance.now();
    const graph = buildDependencyGraph(dir);
    const kafka = await analyzeKafkaArchitecture(dir);
    const elapsedMs = Math.round(performance.now() - t0);

    expect(Object.keys(graph.nodes).length).toBeGreaterThanOrEqual(520);
    expect(kafka.topics.length).toBe(66);
    expect(kafka.consumerGroups.length).toBe(6);
    expect(kafka.dlqDetected).toBe(true);
    expect(kafka.schemaRegistryDetected).toBe(true);
    expect(kafka.gracefulShutdownHooked).toBe(true);
    expect(elapsedMs).toBeLessThan(15000);
  });

  it('Test D: Enterprise monorepo (1,050 deps across workspaces, 110 APIs, Kafka + RabbitMQ, Docker/K8s)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-stress-d-'));
    temps.push(dir);
    const lock = buildLockfilePackages(1048, {
      'node_modules/kafkajs': { version: '2.2.4' },
      'node_modules/amqplib': { version: '0.10.3' },
    });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'stress-monorepo',
      private: true,
      workspaces: ['packages/*'],
      dependencies: lock.packages['']!.dependencies,
    }));
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:18-alpine\nWORKDIR /app\n');
    mkdirSync(path.join(dir, 'k8s'), { recursive: true });
    writeFileSync(path.join(dir, 'k8s', 'deploy.yaml'), 'apiVersion: apps/v1\nkind: Deployment\nspec:\n  template:\n    spec:\n      containers:\n        - name: api\n          image: node:18-slim\n          args: ["--no-experimental-fetch"]\n');

    for (let s = 0; s < 5; s++) {
      const svcDir = path.join(dir, 'packages', `svc-${s}`);
      mkdirSync(path.join(svcDir, 'src'), { recursive: true });
      writeFileSync(path.join(svcDir, 'package.json'), JSON.stringify({
        name: `@ent/svc-${s}`,
        version: '1.0.0',
        dependencies: { express: '^4.19.2', kafkajs: '^2.2.4', amqplib: '^0.10.3' },
      }));
      generateRouteFile(path.join(svcDir, 'src', 'api.js'), 22, s * 22);
    }

    const t0 = performance.now();
    const graph = buildDependencyGraph(dir);
    const apiInfra = await analyzeDatabaseCloudAndApis(dir);
    const detect = await detectInDir(dir);
    const elapsedMs = Math.round(performance.now() - t0);

    expect(Object.keys(graph.nodes).length).toBeGreaterThanOrEqual(1050);
    expect(graph.workspaces).toEqual(['packages/*']);
    expect(apiInfra.routes.length).toBe(110);
    expect(detect.findings.some((f) => f.ruleId === 'NX-R047' || f.ruleId === 'NX-R056')).toBe(true);
    expect(elapsedMs).toBeLessThan(20000);
  });

  it('Test E: Legacy Node.js 14 CommonJS + native modules + AWS SDK v2 + rollback recovery', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-stress-e-')));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const lock = buildLockfilePackages(10, {
      'node_modules/bcrypt': { version: '5.0.1', hasInstallScript: true },
      'node_modules/aws-sdk': { version: '2.1400.0' },
      'node_modules/elasticsearch': { version: '16.7.3' },
    });
    const pkgPath = path.join(dir, 'package.json');
    const origPkg = JSON.stringify({
      name: 'legacy-node14',
      version: '1.0.0',
      engines: { node: '14.21.3' },
      dependencies: { bcrypt: '^5.0.1', 'aws-sdk': '^2.1400.0', elasticsearch: '^16.7.3' },
    });
    writeFileSync(pkgPath, origPkg);
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
    writeFileSync(
      path.join(dir, 'src', 'legacy.js'),
      [
        "const AWS = require('aws-sdk');",
        "const es = require('elasticsearch');",
        "const punycode = require('punycode');",
        "const b = new Buffer('abc');",
        'module.exports = { AWS, es, punycode, b };',
      ].join('\n') + '\n',
    );

    const graph = buildDependencyGraph(dir);
    const native = classifyNativeModules(graph, 24);
    const apiInfra = await analyzeDatabaseCloudAndApis(dir);
    const rawDetect = await detectInDir(dir);
    const typed = applyTypeAwarePass(dir, rawDetect);

    expect(native.modules.some((m) => m.name === 'bcrypt')).toBe(true);
    expect(apiInfra.findings.some((f) => f.category === 'aws-sdk')).toBe(true);
    expect(apiInfra.findings.some((f) => f.category === 'elasticsearch')).toBe(true);
    expect(typed.findings.some((f) => f.ruleId === 'NX-R028')).toBe(true);
    expect(typed.findings.some((f) => f.ruleId === 'NX-R012')).toBe(true);

    // Verify rollback recovery
    const rbOut = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-stress-rb-')));
    temps.push(rbOut);
    const corrupted = '{"corrupted":true}';
    const { manifestPath } = createRollbackManifest('stress-e-mig', dir, [{ rel: 'package.json', before: Buffer.from(origPkg), after: Buffer.from(corrupted) }], rbOut);
    writeFileSync(pkgPath, corrupted);
    const rb = executeRollback(manifestPath, { projectDir: dir });
    expect(rb.errors).toEqual([]);
    expect(rb.skippedDeveloperModified).toEqual([]);
    expect(rb.restored).toEqual(['package.json']);
    expect(readFileSync(pkgPath, 'utf8')).toBe(origPkg);
  });

  it('Scale Stress F: 520 REST APIs, 220 Kafka topics, Project Discovery, Dependency Intelligence & 9-field Recommendations', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-stress-f-')));
    temps.push(dir);
    mkdirSync(path.join(dir, 'services', 'gateway', 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'services', 'events', 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'enterprise-scale-monorepo',
      private: true,
      workspaces: ['services/*'],
      engines: { node: '18.0.0' },
    }));
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:18-alpine\n');

    writeFileSync(path.join(dir, 'services', 'gateway', 'package.json'), JSON.stringify({
      name: '@ent/gateway',
      version: '1.0.0',
      dependencies: { express: '^4.19.2', request: '^2.88.2' },
    }));
    for (let i = 0; i < 10; i++) {
      generateRouteFile(path.join(dir, 'services', 'gateway', 'src', `api-${i}.js`), 52, i * 52);
    }

    writeFileSync(path.join(dir, 'services', 'events', 'package.json'), JSON.stringify({
      name: '@ent/events',
      version: '1.0.0',
      dependencies: { kafkajs: '^2.2.4' },
    }));
    for (let w = 0; w < 11; w++) {
      const topicList = Array.from({ length: 20 }, (_, j) => `'topic.scale.${w * 20 + j}'`).join(', ');
      writeFileSync(
        path.join(dir, 'services', 'events', 'src', `consumer-${w}.js`),
        [
          "const { Kafka } = require('kafkajs');",
          'const kafka = new Kafka({ clientId: "evt", brokers: ["b:9092"], retry: { retries: 5 } });',
          `const consumer = kafka.consumer({ groupId: 'scale-grp-${w}', sessionTimeout: 30000 });`,
          'async function run() {',
          `  await consumer.subscribe({ topics: [${topicList}] });`,
          '}',
          "process.on('SIGTERM', async () => { await consumer.disconnect(); });",
        ].join('\n') + '\n',
      );
    }

    const inventory = discoverEnterpriseInventory(dir, 24);
    expect(inventory.isMonorepo).toBe(true);
    expect(inventory.components.length).toBe(3);

    const apiInfra = await analyzeDatabaseCloudAndApis(dir);
    expect(apiInfra.routes.length).toBe(520);

    // Verify API comparison detects removed route without fabricating runtime check
    const cmp = compareApiInventories(apiInfra.routes, apiInfra.routes.slice(1));
    expect(cmp.staticInferred).toBe(true);
    expect(cmp.runtimeVerified).toBe(false);
    expect(cmp.missingEndpoints).toHaveLength(1);

    const kafka = await analyzeKafkaArchitecture(dir);
    expect(kafka.topics.length).toBe(220);
    expect(kafka.reconnectionConfigured).toBe(true);
    expect(kafka.gracefulShutdownHooked).toBe(true);

    const depsIntel = await analyzeDependencyIntelligence(path.join(dir, 'services', 'gateway'), 18, 24);
    expect(depsIntel.replacementRequired.some((r) => r.name === 'request' && Boolean(r.suggestedRemediation))).toBe(true);

    const detect = await detectInDir(dir);
    const recs = buildEnterpriseRecommendations({ fromMajor: 18, toMajor: 24, inventory, depsIntel, detect, kafka, apiAndInfra: apiInfra });
    expect(recs.totalRecommendations).toBeGreaterThan(0);
    for (const r of recs.recommendations) {
      expect(r.problem && r.evidence && r.rootCause && r.recommendedFix && r.expectedImpact && r.validationMethod).toBeTruthy();
    }
  });
});
