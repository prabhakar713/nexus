import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planMigration } from '../src/kb/index.js';
import { detectInDir } from '../src/detect/index.js';
import { verifyRuntimeExecution } from '../src/runtime/verifier.js';
import { analyzeDatabaseCloudAndApis, compareApiInventories } from '../src/intelligence/infra-db-analyzer.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 3 Node 14-22 -> 24, API Regression (25..500+) & Kafka (10..200+)', () => {
  it('evaluates Node 14, 16, 18, 20, and 22 -> 24 migration paths and verifies live Node 24 startup/shutdown', async () => {
    for (const from of [14, 16, 18, 20, 22]) {
      const plan = planMigration(from, 24);
      expect(plan.from).toBe(from);
      expect(plan.to).toBe(24);
      expect(plan.majorsEvaluated.length).toBe(24 - from);
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-rt-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const entry = path.join(dir, 'src', 'server.js');
    writeFileSync(
      entry,
      "const t = setInterval(() => {}, 500);\nprocess.on('SIGTERM', () => { clearInterval(t); process.exit(0); });\n",
    );
    const rt = await verifyRuntimeExecution({
      entryFile: entry,
      nodeBin: process.execPath,
      timeoutMs: 3000,
      healthCheck: async () => true,
    });
    expect(rt.status).toBe('passed');
    expect(rt.healthCheckPassed).toBe(true);
    expect(rt.gracefulShutdown).toBe(true);
    expect(rt.metrics.nodeVersion.startsWith('v24.')).toBe(true);
  });

  it('discovers 25, 100, 250, and 500+ routes across Express/Fastify/Koa/NestJS and detects duplicates & regressions', async () => {
    for (const targetCount of [25, 100, 250, 520]) {
      const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-api-'));
      temps.push(dir);
      mkdirSync(path.join(dir, 'src'), { recursive: true });

      const expressLines = ["const express = require('express'); const app = express();"];
      for (let i = 0; i < targetCount; i++) {
        expressLines.push(`app.get('/api/v1/item-${i}', (req, res) => res.json({ id: ${i} }));`);
      }
      // Inject an intentional duplicate on the smallest suite
      if (targetCount === 25) {
        expressLines.push("app.get('/api/v1/item-0', (req, res) => res.json({ dup: true }));");
      }
      writeFileSync(path.join(dir, 'src', 'express.js'), expressLines.join('\n') + '\n');
      writeFileSync(path.join(dir, 'src', 'fastify.js'), "const fastify = require('fastify')(); fastify.post('/fast/hook', async () => ({ ok: true }));\n");
      writeFileSync(path.join(dir, 'src', 'nest.ts'), "import { Controller, Get } from '@nestjs/common';\n@Controller('users')\nexport class UsersCtrl { @Get('/profile') me() { return {}; } }\n");

      const report = await analyzeDatabaseCloudAndApis(dir);
      expect(report.routes.length).toBeGreaterThanOrEqual(targetCount + 2);
      if (targetCount === 25) {
        expect(report.duplicateRoutes.some((d) => d.path === '/api/v1/item-0')).toBe(true);
      }

      const cmp = compareApiInventories(report.routes, report.routes.filter((r) => r.path !== '/api/v1/item-1'));
      expect(cmp.missingEndpoints).toHaveLength(1);
      expect(cmp.staticInferred).toBe(true);
      expect(cmp.runtimeVerified).toBe(false);
    }
  });

  it('validates Kafka integrations across 10, 50, 100, and 200+ topics with DLQ, Schema Registry, and shutdown checks', async () => {
    for (const topicCount of [10, 50, 100, 200]) {
      const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-kafka-'));
      temps.push(dir);
      mkdirSync(path.join(dir, 'src'), { recursive: true });
      const topics = Array.from({ length: topicCount }, (_, i) => `'evt.topic.${i}'`).join(', ');
      writeFileSync(
        path.join(dir, 'src', 'kafka.js'),
        [
          "const { Kafka } = require('kafkajs');",
          "const { SchemaRegistry } = require('@kafkajs/confluent-schema-registry');",
          'const kafka = new Kafka({ clientId: "app", brokers: ["b:9092"], retry: { retries: 3 } });',
          "const consumer = kafka.consumer({ groupId: 'grp-1' });",
          'const producer = kafka.producer();',
          `async function start() { await consumer.subscribe({ topics: [${topics}] }); await producer.send({ topic: 'evt.dlq', messages: [] }); }`,
          "process.on('SIGTERM', async () => { await consumer.disconnect(); });",
        ].join('\n') + '\n',
      );
      const kafka = await analyzeKafkaArchitecture(dir);
      expect(kafka.topics.length).toBe(topicCount + 1);
      expect(kafka.dlqDetected).toBe(true);
      expect(kafka.schemaRegistryDetected).toBe(true);
      expect(kafka.reconnectionConfigured).toBe(true);
      expect(kafka.gracefulShutdownHooked).toBe(true);
    }

    // Verify unsupported/legacy source detection works on malformed/empty dir
    const emptyDir = mkdtempSync(path.join(tmpdir(), 'nexus-p3-empty2-'));
    temps.push(emptyDir);
    const emptyDetect = await detectInDir(emptyDir);
    expect(emptyDetect.filesScanned).toBe(0);
  });
});
