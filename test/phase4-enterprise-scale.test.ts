import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeDependencyIntelligence } from '../src/deps/intelligence.js';
import { analyzeDatabaseCloudAndApis } from '../src/intelligence/infra-db-analyzer.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';
import { discoverEnterpriseInventory } from '../src/enterprise/multi-service.js';
import { buildEnterpriseRecommendations, filterRecommendations } from '../src/intelligence/recommendation-engine.js';
import { getCompatibilityKnowledgeEngine } from '../src/compat/knowledge-engine.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 4 Stage 4: Enterprise-Scale Recommendations & Multi-Service Coverage', () => {
  it('handles 1,000+ packages, 500+ APIs, 200+ Kafka topics, and multi-service monorepo recommendations', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-scale-'));
    temps.push(dir);

    // 1. 1,020 packages in package-lock.json
    const deps: Record<string, string> = {};
    const packages: Record<string, { version: string }> = { '': { version: '1.0.0' } };
    for (let i = 0; i < 1020; i++) {
      const name = `pkg-scale-${i}`;
      if (i < 20) deps[name] = '^1.0.0';
      packages[`node_modules/${name}`] = { version: '1.0.0' };
    }
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'p4-scale-root', version: '1.0.0', workspaces: ['services/*'], dependencies: deps }),
    );
    writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({ name: 'p4-scale-root', lockfileVersion: 3, packages }),
    );

    // 2. Multi-service monorepo (5 services) + 520 API routes + 210 Kafka topics
    for (let s = 0; s < 5; s++) {
      const svcDir = path.join(dir, 'services', `svc-${s}`);
      mkdirSync(path.join(svcDir, 'src'), { recursive: true });
      writeFileSync(
        path.join(svcDir, 'package.json'),
        JSON.stringify({ name: `svc-${s}`, version: '1.0.0', engines: { node: '16.x' } }),
      );
    }

    const apiLines = ["const express = require('express'); const app = express();"];
    for (let r = 0; r < 520; r++) apiLines.push(`app.get('/api/v1/r-${r}', (q, s) => s.send('ok'));`);
    writeFileSync(path.join(dir, 'services', 'svc-0', 'src', 'routes.js'), apiLines.join('\n'));

    const kafkaLines = [
      "const { Kafka } = require('kafkajs');",
      "const kafka = new Kafka({ clientId: 'scale', brokers: ['localhost:9092'] });",
      "const consumer = kafka.consumer({ groupId: 'scale-g' });",
    ];
    for (let t = 0; t < 210; t++) kafkaLines.push(`consumer.subscribe({ topic: 'topic-${t}' });`);
    writeFileSync(path.join(dir, 'services', 'svc-1', 'src', 'kafka.js'), kafkaLines.join('\n'));

    const [depsIntel, apiAndInfra, kafka] = await Promise.all([
      analyzeDependencyIntelligence(dir, 16, 24),
      analyzeDatabaseCloudAndApis(dir),
      analyzeKafkaArchitecture(dir),
    ]);
    const inventory = discoverEnterpriseInventory(dir, 24);
    const kb = getCompatibilityKnowledgeEngine().query({ fromMajor: 16, toMajor: 24 });

    expect(depsIntel.totalPackages).toBeGreaterThanOrEqual(1020);
    expect(apiAndInfra.routes.length).toBeGreaterThanOrEqual(520);
    expect(kafka.topics.length).toBeGreaterThanOrEqual(210);
    expect(inventory.components.length).toBeGreaterThanOrEqual(5);
    expect(kb.summary.intermediateNodeRequired).toBe(true);

    const recs = buildEnterpriseRecommendations({ fromMajor: 16, toMajor: 24, inventory, depsIntel, kafka, apiAndInfra });
    expect(recs.totalRecommendations).toBeGreaterThan(0);
    expect(filterRecommendations(recs, { kafka: true }).length).toBeGreaterThan(0);
  });
});
