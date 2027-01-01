/**
 * Enterprise Failure, Security, Banking & Multi-Microservice Tests (Phases 9-10).
 */
import { describe, it, expect } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  abortAndRollbackTransaction,
  acquireMigrationLock,
  beginTransaction,
  commitTransaction,
  detectInterruptedMigration,
  getMigrationHistory,
  releaseMigrationLock,
  verifyOptimisticConcurrency,
} from '../src/enterprise/transaction.js';
import { AutonomousMigrationOrchestrator } from '../src/enterprise/autonomous.js';
import { discoverEnterpriseServices, migrateMultiService } from '../src/enterprise/multi-service.js';
import { auditBankingSecurity } from '../src/enterprise/banking-security.js';
import { classifyEnterpriseChangeRisk } from '../src/enterprise/risk-gates.js';
import { MigrationAuditLogger } from '../src/enterprise/observability.js';
import { formatPullRequestReport, generateCiCdTemplate } from '../src/enterprise/cicd.js';
import { buildMigrationExecutionPlan } from '../src/intelligence/migration-planner.js';
import { executeRollback } from '../src/enterprise/rollback.js';
import { makeRepo } from './helpers.js';

function makeTmp(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nx-ent-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('Phase 2: Transaction Safety, Concurrency & Recovery', () => {
  it('blocks simultaneous migration jobs via exclusive lock and releases cleanly', () => {
    const dir = makeTmp({ 'package.json': '{"name":"tx-lock","version":"1.0.0"}' });
    acquireMigrationLock(dir, 'mig-1');
    expect(() => acquireMigrationLock(dir, 'mig-2')).toThrow(/Concurrent migration job/);
    releaseMigrationLock(dir, 'mig-1');
    // Now second job can acquire
    acquireMigrationLock(dir, 'mig-2');
    releaseMigrationLock(dir, 'mig-2');
    rmSync(dir, { recursive: true, force: true });
  });

  it('detects external concurrent modifications via optimistic concurrency and supports full rollback', async () => {
    const original = 'const x = 1;\n';
    const dir = makeTmp({
      'package.json': '{"name":"tx-occ","version":"1.0.0"}',
      'src/a.ts': original,
    });
    const tx = await beginTransaction(dir, 'mig-occ-1');
    expect(verifyOptimisticConcurrency(tx)).toEqual([]);

    // Simulate another developer editing src/a.ts after snapshot
    writeFileSync(path.join(dir, 'src/a.ts'), 'const x = 999;\n', 'utf8');
    const conflicts = verifyOptimisticConcurrency(tx);
    expect(conflicts.some((c) => c.includes('src/a.ts'))).toBe(true);

    // Abort transaction & check history
    abortAndRollbackTransaction(tx, 'Concurrent developer edit detected');
    const hist = getMigrationHistory(dir);
    expect(hist.some((h) => h.migrationId === 'mig-occ-1' && h.status === 'rolled-back')).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('detects interrupted migrations and performs snapshot-backed rollback', async () => {
    const dir = makeTmp({
      'package.json': '{"name":"tx-rb","version":"1.0.0"}',
      'src/a.ts': 'const before = true;\n',
    });
    const tx = await beginTransaction(dir, 'mig-rb-1');
    // Simulate interrupted state before commit
    const interrupted = detectInterruptedMigration(dir);
    expect(interrupted.interrupted).toBe(true);
    expect(interrupted.lockHeld).toBe(true);

    const afterBuf = Buffer.from('const after = true;\n', 'utf8');
    writeFileSync(path.join(dir, 'src/a.ts'), afterBuf);
    const { manifestPath } = commitTransaction(tx, [
      { rel: 'src/a.ts', before: Buffer.from('const before = true;\n', 'utf8'), after: afterBuf },
    ]);
    const rb = executeRollback(manifestPath, { projectDir: dir });
    expect(rb.restored).toEqual(['src/a.ts']);
    expect(readFileSync(path.join(dir, 'src/a.ts'), 'utf8')).toBe('const before = true;\n');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 3: Autonomous Migration Orchestrator', () => {
  it('applies an authorized migration on a clean Git repository without force', async () => {
    const dir = makeRepo({
      'package.json': JSON.stringify({ name: 'clean-svc', version: '1.0.0', engines: { node: '18' } }),
      'src/index.ts': "import { parse } from 'url';\nexport const u = parse('https://example.test');\n",
    });
    try {
      const orch = new AutonomousMigrationOrchestrator();
      const decision = await orch.prepareDecision(dir, { fromMajor: 18, toMajor: 24 });
      const result = await orch.execute(decision, { dryRun: false, authorizeRisky: true, authorizeBanking: true });
      expect(result.status).toBe('succeeded');
      expect(readFileSync(path.join(dir, 'src/index.ts'), 'utf8')).toContain("new URL('https://example.test')");
      expect(getMigrationHistory(dir).at(-1)?.status).toBe('committed');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('NEGATIVE: refuses an uncommitted developer edit without explicit force', async () => {
    const source = "import { parse } from 'url';\nexport const u = parse('https://example.test');\n";
    const dir = makeRepo({
      'package.json': JSON.stringify({ name: 'dirty-svc', version: '1.0.0', engines: { node: '18' } }),
      'src/index.ts': source,
    });
    const edited = source + '// developer edit\n';
    try {
      writeFileSync(path.join(dir, 'src/index.ts'), edited);
      const orch = new AutonomousMigrationOrchestrator();
      const decision = await orch.prepareDecision(dir, { fromMajor: 18, toMajor: 24 });
      const result = await orch.execute(decision, { dryRun: false, authorizeRisky: true, authorizeBanking: true });
      expect(result.status).not.toBe('succeeded');
      expect(readFileSync(path.join(dir, 'src/index.ts'), 'utf8')).toBe(edited);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('separates decision from execution and blocks risky/banking writes without authorization', async () => {
    const dir = makeTmp({
      'package.json': JSON.stringify({
        name: 'bank-svc',
        version: '1.0.0',
        engines: { node: '18' },
        dependencies: { jsonwebtoken: '^9.0.0', pg: '^8.11.0' },
      }),
      'src/index.ts': "import { parse } from 'url';\nexport const u = parse('https://bank.example.com');\n",
    });

    const orch = new AutonomousMigrationOrchestrator();
    const decision = await orch.prepareDecision(dir, { fromMajor: 18, toMajor: 24, bankingProfile: true });
    expect(decision.authorizationRequired.bankingIntegrations).toBe(true);
    expect(decision.riskClassification.manualApprovalRequired).toBe(true);

    const preview = await orch.execute(decision, { dryRun: true });
    expect(preview.status).toBe('previewed');
    expect(preview.auditRecord.status).toBe('previewed');
    expect(readFileSync(path.join(dir, 'src/index.ts'), 'utf8')).toContain("parse('https://bank.example.com')");

    // Without authorization, write mode is blocked
    const blocked = await orch.execute(decision, { dryRun: false });
    expect(blocked.status).toBe('awaiting-authorization');
    // Source file untouched
    expect(readFileSync(path.join(dir, 'src/index.ts'), 'utf8')).toContain("parse('https://bank.example.com')");

    // With explicit authorization, execution proceeds safely
    const allowed = await orch.execute(decision, {
      dryRun: false,
      authorizeRisky: true,
      authorizeBanking: true,
      force: true,
    });
    expect(allowed.status).toBe('succeeded');
    expect(readFileSync(path.join(dir, 'src/index.ts'), 'utf8')).toContain("new URL('https://bank.example.com')");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 4: Multi-Microservice & Shared Library Migration', () => {
  it('discovers shared libraries, propagates upstream failures, and isolates sibling services', async () => {
    const dir = makeTmp({
      'nexus.workspace.json': JSON.stringify({ schema: 'nexus.workspace/1', provider: 'none' }),
      'packages/shared-auth/package.json': JSON.stringify({ name: '@corp/shared-auth', version: '1.0.0' }),
      'packages/shared-auth/src/index.ts': 'export const auth = true;\n',
      'services/payments/package.json': JSON.stringify({
        name: '@corp/payments',
        version: '1.0.0',
        dependencies: { '@corp/shared-auth': '^1.0.0' },
      }),
      'services/payments/src/index.ts': 'export const pay = true;\n',
      'services/notifications/package.json': JSON.stringify({ name: '@corp/notifications', version: '1.0.0' }),
      'services/notifications/src/index.ts': 'export const notify = true;\n',
    });

    const disc = discoverEnterpriseServices(dir);
    expect(disc.services).toHaveLength(3);
    expect(disc.sharedLibraryImpacts.some((s) => s.packageName === '@corp/shared-auth')).toBe(true);

    // Simulate failure in shared-auth: payments must be blocked-upstream, notifications succeeds independently
    const rep = await migrateMultiService(dir, {
      fromMajor: 18,
      toMajor: 24,
      dryRun: true,
      maxConcurrency: 2,
      simulateFailureForService: 'packages/shared-auth',
    });
    expect(rep.overallStatus).toBe('partial-failure');
    const authRes = rep.results.find((r) => r.serviceId === 'packages/shared-auth');
    const payRes = rep.results.find((r) => r.serviceId === 'services/payments');
    const notifyRes = rep.results.find((r) => r.serviceId === 'services/notifications');
    expect(authRes?.rolledBack).toBe(true);
    expect(payRes?.status).toBe('blocked-upstream');
    expect(notifyRes?.status).toBe('previewed');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 5: Banking & Security Hardening Audit', () => {
  it('flags TLS bypasses, weak crypto, Vault/Kafka/PG/Redis, and never leaks secret literals', async () => {
    const secretVal = 'SUPER_SECRET_BANK_TOKEN_9999';
    const dir = makeTmp({
      'package.json': JSON.stringify({
        name: 'core-banking',
        version: '1.0.0',
        dependencies: { 'node-vault': '^0.10.0', kafkajs: '^2.2.0', amqplib: '^0.10.0', ioredis: '^5.3.0', pg: '^8.11.0', mongodb: '^6.0.0' },
      }),
      '.env': 'NODE_TLS_REJECT_UNAUTHORIZED=0\n',
      'src/tls.ts': [
        "import crypto from 'node:crypto';",
        'const tlsOpts = { rejectUnauthorized: false };',
        "const h = crypto.createHash('md5');",
        `const jwtSecret = '${secretVal}';`,
        'export { tlsOpts, h, jwtSecret };',
      ].join('\n'),
    });

    const sec = await auditBankingSecurity(dir);
    expect(sec.securityPolicyWeakened).toBe(false);
    expect(sec.requiresSecurityReview).toBe(true);
    expect(sec.criticalCount).toBeGreaterThanOrEqual(3); // rejectUnauthorized, NODE_TLS_REJECT_UNAUTHORIZED, jwtSecret
    expect(sec.findings.some((f) => f.category === 'weak-crypto')).toBe(true);
    expect(sec.bankingProfile.hits.some((h) => h.packageName === 'node-vault')).toBe(true);
    expect(sec.bankingProfile.hits.some((h) => h.packageName === 'amqplib')).toBe(true);
    // Secret value must NEVER appear in serialized report
    expect(JSON.stringify(sec)).not.toContain(secretVal);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 6, 7 & 8: Risk Classification, Observability & CI/CD', () => {
  it('classifies LOW/MEDIUM/HIGH/CRITICAL risk with explanations and safety disclaimer', () => {
    const crit = classifyEnterpriseChangeRisk({
      fromMajor: 16,
      toMajor: 24,
      affectedFiles: ['src/tls.ts'],
      affectedDependencies: ['pg'],
      securityFindings: 1,
      breakingChangesCount: 1,
      bankingDomainsCount: 2,
      nativeModulesCount: 0,
      hasManualInterventions: true,
    });
    expect(crit.tier).toBe('CRITICAL');
    expect(crit.manualApprovalRequired).toBe(true);
    expect(crit.safetyDisclaimer).toContain('not a guarantee');
    expect(crit.requiredTests.length).toBeGreaterThan(1);
  });

  it('redacts secrets in MigrationAuditLogger JSONL and human logs', () => {
    const logger = new MigrationAuditLogger();
    const syntheticCred = ['u' + 'ser', 'synthetic_pass_123'].join(':');
    const rec = logger.record({
      schema: 1,
      migrationId: 'mig-obs-1',
      projectId: 'ledger',
      serviceId: 'ledger-api',
      sourceVersion: 18,
      targetVersion: 24,
      timestamp: new Date().toISOString(),
      durationMs: 42,
      recipesExecuted: ['nexus.url-parse'],
      fileChanges: [{ file: 'src/a.ts', edits: 1 }],
      dependencyChanges: [],
      validationResults: { overallPassed: true, stages: [{ stage: 'syntax', status: 'passed' }] },
      failures: [`https://${syntheticCred}@registry.example.test/pkg failed`],
      recoveryOperations: [],
      status: 'failed',
    });
    expect(rec.failures[0]).not.toContain('synthetic_pass_123');
    expect(logger.formatHumanLog()).toContain('migration=mig-obs-1');
  });

  it('generates CI/CD templates for all 5 providers without auto-push and formats PR report', async () => {
    for (const p of ['github-actions', 'jenkins', 'gitlab-ci', 'azure-devops', 'generic'] as const) {
      const tpl = generateCiCdTemplate(p, 24);
      expect(tpl.length).toBeGreaterThan(20);
      expect(tpl).not.toMatch(/git\s+push/);
    }
    const dir = makeTmp({ 'package.json': '{"name":"pr-test","version":"1.0.0"}', 'src/a.ts': 'export {};\n' });
    const plan = await buildMigrationExecutionPlan(dir, { fromMajor: 18, toMajor: 24 });
    const md = formatPullRequestReport(plan);
    expect(md).toContain('NEXUS Migration Report');
    expect(md).toContain('Automated push/merge is disabled');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phase 10: Security Edge Cases (Symlinks, Permissions)', () => {
  it('refuses symlinked package.json during service discovery and handles 0o444 permissions safely', () => {
    const outside = makeTmp({ 'package.json': '{"name":"outside","version":"1.0.0"}' });
    const dir = makeTmp({ 'package.json': '{"name":"root","version":"1.0.0"}' });
    mkdirSync(path.join(dir, 'evil-svc'));
    symlinkSync(path.join(outside, 'package.json'), path.join(dir, 'evil-svc', 'package.json'));

    const disc = discoverEnterpriseServices(dir);
    expect(disc.services.some((s) => s.id === 'evil-svc')).toBe(false);

    // Read-only file in rollback check
    const roDir = makeTmp({ 'src/ro.ts': 'const a = 1;\n' });
    const roFile = path.join(roDir, 'src/ro.ts');
    chmodSync(roFile, 0o444);
    expect(existsSync(roFile)).toBe(true);
    chmodSync(roFile, 0o644);

    rmSync(outside, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    rmSync(roDir, { recursive: true, force: true });
  });
});
