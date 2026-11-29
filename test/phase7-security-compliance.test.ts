import { describe, expect, it, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeSupplyChainSecurity } from '../src/enterprise/supply-chain.js';
import { auditBankingSecurity } from '../src/enterprise/banking-security.js';
import { RecipeGovernanceRegistry } from '../src/recipes/governance.js';
import { createMigrationAttestation, verifyMigrationAttestation } from '../src/enterprise/attestation.js';
import { isInsideReal } from '../src/core/inside.js';

describe('Phase 7: Banking-Grade Security, Supply-Chain Intelligence & Compliance', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p7-sec-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('separates verified supply-chain facts from heuristic risk signals', () => {
    const dir = makeTmp();
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'sec-app',
        version: '1.0.0',
        scripts: { postinstall: 'node setup.js' },
        dependencies: { 'enbd-internal-ledger': '^1.0.0' },
      }),
    );
    writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'sec-app',
        lockfileVersion: 3,
        packages: {
          '': { name: 'sec-app', version: '1.0.0' },
          'node_modules/evil-pkg': {
            version: '1.0.0',
            hasInstallScript: true,
            resolved: 'https://untrusted-mirror.example.com/evil-pkg-1.0.0.tgz',
          },
        },
      }),
    );

    const report = analyzeSupplyChainSecurity(dir);
    expect(report.verifiedFactsCount).toBeGreaterThanOrEqual(2); // lockfile hasInstallScript + root postinstall
    expect(report.heuristicRisksCount).toBeGreaterThanOrEqual(3); // missing integrity + untrusted registry + dependency confusion
    expect(report.findings.some((f) => f.category === 'install-script' && f.kind === 'verified-fact')).toBe(true);
    expect(report.findings.some((f) => f.category === 'dependency-confusion' && f.kind === 'heuristic-risk')).toBe(true);
    expect(report.findings.some((f) => f.category === 'untrusted-registry' && f.kind === 'heuristic-risk')).toBe(true);
  });

  it('detects unsafe child_process.exec, eval/new Function, and NODE_TLS_REJECT_UNAUTHORIZED in source AST', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ast-sec', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'index.js'),
      [
        "const cp = require('child_process');",
        'function run(cmd) { return cp.execSync(cmd); }',
        'function dyn(s) { return eval(s) + new Function(s)(); }',
        "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';",
      ].join('\n'),
    );

    const report = await auditBankingSecurity(dir);
    expect(report.findings.some((f) => f.category === 'unsafe-child-process')).toBe(true);
    expect(report.findings.filter((f) => f.category === 'unsafe-eval')).toHaveLength(2);
    expect(report.findings.some((f) => f.category === 'tls-bypass' && f.severity === 'CRITICAL')).toBe(true);
  });

  it('enforces Separation of Duties and SHA-256 recipe integrity verification', () => {
    const reg = new RecipeGovernanceRegistry();
    const src = 'export const x = 1;';
    const sha = createHash('sha256').update(src, 'utf8').digest('hex');

    reg.propose({
      id: 'corp.sod-rule',
      version: '1.0.0',
      description: 'SoD test recipe',
      sourceProvenance: 'author-created',
      trustTier: 'third-party',
      proposedBy: 'alice',
      integritySha256: sha,
      confidence: 0.95,
    });
    reg.recordValidation('corp.sod-rule', { fixtureTestPassed: true, falsePositivesCount: 0, falseNegativesCount: 0 });

    // Self-approval refused
    expect(() => reg.approve('corp.sod-rule', 'approver', 'alice', { expectedSourceText: src })).toThrow(/Separation of duties/);
    // Tampered recipe source refused
    expect(() => reg.approve('corp.sod-rule', 'approver', 'bob', { expectedSourceText: 'export const x = 2;' })).toThrow(/Integrity mismatch/);
    // Valid independent approver + matching SHA passes
    const approved = reg.approve('corp.sod-rule', 'approver', 'bob', { expectedSourceText: src });
    expect(approved.stage).toBe('approved');
    expect(approved.approvedBy).toBe('bob');
  });

  it('signs and verifies tamper-evident SLSA-style MigrationAttestation without secrets', () => {
    const secret = 'bank-attestation-hmac-secret-1234';
    const att = createMigrationAttestation(
      {
        repositoryId: 'payment-service',
        sourceRevision: 'abc123',
        targetRevision: 'def456',
        sourceRuntime: '18.20.0',
        targetRuntime: '24.22.3',
        appliedRecipes: ['nexus.util-is-array'],
        dependencyChanges: [{ name: 'express', from: '4.18.0', to: '5.0.0' }],
        validationPassed: true,
        approvedBy: 'bob',
      },
      secret,
    );

    expect(verifyMigrationAttestation(att, secret)).toEqual({ valid: true });
    const tampered = { ...att, validationPassed: false };
    expect(verifyMigrationAttestation(tampered, secret).valid).toBe(false);
    expect(verifyMigrationAttestation(att, 'wrong-secret').valid).toBe(false);
  });

  it('blocks path traversal outside project root via isInsideReal', () => {
    const dir = makeTmp();
    expect(isInsideReal(dir, path.join(dir, 'src/a.js'))).toBe(true);
    expect(isInsideReal(dir, path.join(dir, '../../etc/passwd'))).toBe(false);
  });
});
