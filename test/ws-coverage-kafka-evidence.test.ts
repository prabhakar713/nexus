import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NODE_DEPRECATION_COVERAGE_MATRIX, verifyRuleCoverageMatrix } from '../src/compat/rule-coverage-matrix.js';
import { analyzeKafkaArchitecture } from '../src/intelligence/kafka-analyzer.js';
import { buildEnterpriseMigrationReport } from '../src/reporting/intelligence-report.js';
import { toEightFieldEvidence } from '../src/reporting/evidence-template.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('WS3.1 Deprecation Coverage Matrix, WS4.6 AMQP Parity & WS6.1 8-Field Evidence', () => {
  it('verifies every Node.js deprecation entry maps to valid detect rules and recipes', () => {
    expect(NODE_DEPRECATION_COVERAGE_MATRIX.length).toBeGreaterThanOrEqual(10);
    const res = verifyRuleCoverageMatrix();
    expect(res.ok).toBe(true);
    expect(res.missingRuleIds).toEqual([]);
    expect(res.missingRecipeIds).toEqual([]);
  });

  it('detects amqplib RabbitMQ client, TLS rejectUnauthorized: false, and missing shutdown hook', async () => {
    const dir = makeTmp('nx-amqp-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'amqp-worker',
      dependencies: { amqplib: '^0.10.3' },
    }));
    writeFileSync(path.join(dir, 'worker.js'), [
      "const amqp = require('amqplib');",
      'async function start() {',
      "  const conn = await amqp.connect('amqps://broker', { rejectUnauthorized: false });",
      '  const ch = await conn.createChannel();',
      "  await ch.consume('orders.queue', () => {});",
      '}',
      'start();',
    ].join('\n'));

    const report = await analyzeKafkaArchitecture(dir);
    expect(report.clientsDetected).toContain('amqplib');
    expect(report.gracefulShutdownHooked).toBe(false);
    expect(report.findings.some((f) => f.kind === 'static-config' && f.severity === 'must-fix')).toBe(true);
  });

  it('enforces all 8 evidence fields on every finding recommendation', async () => {
    const dir = makeTmp('nx-8field-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ev-svc', engines: { node: '16' } }));
    writeFileSync(path.join(dir, 'index.js'), 'const assert = require("node:assert"); process.assert(true);\n');

    const report = await buildEnterpriseMigrationReport(dir, { fromMajor: 16, targetMajor: 24 });
    expect(report.findings.length).toBeGreaterThan(0);
    for (const f of report.findings) {
      const ev = toEightFieldEvidence(f);
      expect(ev.whatIsWrong.length).toBeGreaterThan(0);
      expect(ev.why.length).toBeGreaterThan(0);
      expect(ev.file).toContain(':');
      expect(ev.target.length).toBeGreaterThan(0);
      expect(ev.fix.length).toBeGreaterThan(0);
      expect(typeof ev.safeToAutomate).toBe('boolean');
      expect(ev.risk).toBeTruthy();
      expect(ev.howToValidate.length).toBeGreaterThan(0);
    }
  });
});
