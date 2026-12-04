import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  authorizeGovernanceAction,
  evaluateGovernanceCompliance,
  GovernanceAuditLog,
  resolveEffectivePolicies,
  type GovernancePolicy,
  type PolicyException,
} from '../src/enterprise/compliance-governance.js';
import { buildEnterpriseMigrationReport } from '../src/reporting/intelligence-report.js';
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

describe('Enterprise Migration Governance, Policy & Compliance Engine (Task 14)', () => {
  it('enforces scope precedence and refuses to weaken mandatory security policies', () => {
    const policies: GovernancePolicy[] = [
      {
        policyId: 'POL-SEC-1',
        name: 'Mandatory Security Gate',
        description: 'Require runtime >= 22',
        category: 'security',
        version: '1.0.0',
        scope: 'organization',
        conditions: { minimumNodeMajor: 22 },
        severity: 'Critical',
        enforcementMode: 'Enforce',
        effectiveDate: '2026-01-01T00:00:00Z',
        owner: 'sec-team',
        mandatorySecurity: true,
      },
      {
        policyId: 'POL-SEC-1',
        name: 'Team Attempted Downgrade',
        description: 'Try disabling security policy',
        category: 'security',
        version: '1.0.1',
        scope: 'team',
        conditions: { minimumNodeMajor: 18 },
        severity: 'Low',
        enforcementMode: 'Disabled',
        effectiveDate: '2026-01-01T00:00:00Z',
        owner: 'app-team',
      },
    ];

    const resolved = resolveEffectivePolicies(policies);
    expect(resolved.effective).toHaveLength(1);
    expect(resolved.effective[0].enforcementMode).toBe('Enforce');
    expect(resolved.conflicts).toHaveLength(1);
    expect(resolved.conflicts[0].resolution).toContain('Retained organization enforcement');
  });

  it('evaluates runtime, dependency, and validation policies, expires waivers, and records audit trail', async () => {
    const dir = makeTmp('nx-gov-eval-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'gov-svc',
      engines: { node: '16' },
      dependencies: { 'banned-pkg': '1.0.0' },
    }));
    writeFileSync(path.join(dir, 'index.js'), 'const assert = require("node:assert"); process.assert(true);\n');

    const report = await buildEnterpriseMigrationReport(dir, { fromMajor: 16, targetMajor: 20 });
    const auditLog = new GovernanceAuditLog(path.join(dir, 'audit.json'));

    const policies: GovernancePolicy[] = [
      {
        policyId: 'POL-RT-22',
        name: 'Min Node 22',
        description: 'Require Node >= 22',
        category: 'runtime',
        version: '1.0.0',
        scope: 'organization',
        conditions: { minimumNodeMajor: 22, disallowedNodeMajors: [14, 16] },
        severity: 'Critical',
        enforcementMode: 'Enforce',
        effectiveDate: '2026-01-01T00:00:00Z',
        owner: 'platform',
      },
      {
        policyId: 'POL-DEP-BAN',
        name: 'Banned Packages',
        description: 'Disallow banned-pkg',
        category: 'dependency',
        version: '1.0.0',
        scope: 'organization',
        conditions: { packageDenylist: ['banned-pkg'] },
        severity: 'High',
        enforcementMode: 'Enforce',
        effectiveDate: '2026-01-01T00:00:00Z',
        owner: 'sec',
      },
      {
        policyId: 'POL-VAL-1',
        name: 'Validation Required',
        description: 'Must pass isolated validation',
        category: 'validation',
        version: '1.0.0',
        scope: 'organization',
        conditions: { requireValidationPass: true },
        severity: 'Critical',
        enforcementMode: 'Enforce',
        effectiveDate: '2026-01-01T00:00:00Z',
        owner: 'qa',
      },
    ];

    const expiredWaiver: PolicyException = {
      exceptionId: 'EXC-1',
      policyId: 'POL-DEP-BAN',
      targetRepoOrApp: '*',
      reason: 'Legacy grace period',
      riskJustification: 'Isolated internal service',
      approver: 'vp-eng',
      createdAt: '2025-01-01T00:00:00Z',
      expiresAt: '2025-06-01T00:00:00Z',
      reviewStatus: 'approved',
    };

    const res = evaluateGovernanceCompliance({
      report,
      policies,
      exceptions: [expiredWaiver],
      actor: 'ci-bot',
      nowMs: new Date('2026-12-01T00:00:00Z').getTime(),
      auditLog,
    });

    expect(res.passed).toBe(false);
    expect(res.exitCode).toBe(1);
    expect(res.ciOutcome).toBe('Failed validation');
    expect(res.expiredWaivers).toHaveLength(1);
    expect(res.violations.some((v) => v.policyId === 'POL-RT-22')).toBe(true);
    expect(res.violations.some((v) => v.policyId === 'POL-DEP-BAN' && v.exceptionStatus === 'expired')).toBe(true);
    expect(res.auditRecords.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces RBAC permissions on backend actions and integrates with nexus governance-check CLI', async () => {
    expect(() => authorizeGovernanceAction('auditor', 'create-campaign')).toThrow();
    expect(() => authorizeGovernanceAction('platform-admin', 'create-campaign')).not.toThrow();

    const dir = makeTmp('nx-gov-cli-');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'clean-gov', engines: { node: '18' } }));
    writeFileSync(path.join(dir, 'index.js'), 'export const ok = true;\n');

    const cliPass = await runCli(registerIntelligence, ['governance-check', dir, '--from', '18', '--to', '24', '--min-node', '22', '--json']);
    expect(cliPass.exitCode).toBe(0);
    expect(JSON.parse(cliPass.stdout).ciOutcome).toBe('Pass');
  });
});
