import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeDependencyIntelligence } from '../src/deps/intelligence.js';
import { analyzeTypeScriptAndModules } from '../src/intelligence/ts-module-analyzer.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';
import { buildEnterpriseRecommendations, filterRecommendations } from '../src/intelligence/recommendation-engine.js';
import { planMigration } from '../src/kb/index.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 4 Stage 2: Dependency, Framework, TS/Module & Kafka Intelligence', () => {
  it('classifies dependencies into Categories A-E and avoids non-semver Fastify plugin targets', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-deps-'));
    temps.push(dir);
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'p4-deps-app',
        version: '1.0.0',
        dependencies: {
          fastify: '^4.28.0',
          '@fastify/cors': '^9.0.0',
          request: '^2.88.2',
          express: '^4.19.0',
        },
        devDependencies: {
          '@types/node': '^16.18.0',
        },
      }),
    );
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { module: 'CommonJS', moduleResolution: 'node', target: 'ES2020' } }),
    );

    const depsIntel = await analyzeDependencyIntelligence(dir, 16, 24);
    expect(depsIntel.categoryCounts).toBeDefined();
    expect(depsIntel.categoryCounts!['D-replacement-recommended']).toBeGreaterThanOrEqual(1);
    const fastifyCors = depsIntel.plan.recommendations.find((r) => r.packageName === '@fastify/cors');
    expect(fastifyCors?.recommendedTarget).toBeNull();

    const tsMod = analyzeTypeScriptAndModules(dir, 24);
    expect(tsMod.findings.some((f) => f.id === 'TS-001')).toBe(true);
    expect(tsMod.findings.some((f) => f.id === 'TS-002')).toBe(true);
  });

  it('produces actionable Kafka recommendations with static-analysis disclaimer and supports recommendation filtering', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-kafka-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p4-kafka', version: '1.0.0', dependencies: { kafkajs: '^2.2.4' } }));
    writeFileSync(
      path.join(dir, 'src', 'consumer.js'),
      [
        "const { Kafka, Partitioners } = require('kafkajs');",
        "const kafka = new Kafka({ clientId: 'svc', brokers: ['localhost:9092'], ssl: { rejectUnauthorized: false } });",
        "const producer = kafka.producer({ createPartitioner: Partitioners.LegacyPartitioner });",
        "const consumer = kafka.consumer({ groupId: 'g1' });",
        "async function run() { await consumer.subscribe({ topic: 'orders.created' }); }",
      ].join('\n'),
    );

    const kafka = await analyzeKafkaArchitecture(dir);
    expect(kafka.actionableRecommendations?.length).toBeGreaterThan(0);
    expect(kafka.staticAnalysisDisclaimer).toContain('Static Kafka analysis');

    const kbPlan = planMigration(16, 24);
    const report = buildEnterpriseRecommendations({ fromMajor: 16, toMajor: 24, kbPlan, kafka });
    expect(report.totalRecommendations).toBeGreaterThan(0);

    const kafkaOnly = filterRecommendations(report, { kafka: true });
    expect(kafkaOnly.length).toBeGreaterThan(0);
    expect(kafkaOnly.every((r) => r.category === 'kafka')).toBe(true);
  });
});
