import { describe, it, expect } from 'vitest';
import { buildDevCenterScorecard } from '../src/core/devcenter-scorecard.js';
import { evaluateCveUpgradeCard } from '../src/core/cve-upgrade-card.js';

describe('Phase 14: rewrite-devcenter scorecard & cve-2026-22732 upgrade card', () => {
  it('T89: builds deterministic green/amber/red DevCenter KPI scorecard across services', () => {
    const scorecard = buildDevCenterScorecard([
      { service: 'auth-api', nodeMajor: 24, mustFixCount: 0, unprovenCount: 0, securityFindings: 0 },
      { service: 'ledger-api', nodeMajor: 20, mustFixCount: 0, unprovenCount: 2, securityFindings: 0 },
      { service: 'legacy-gw', nodeMajor: 16, mustFixCount: 3, unprovenCount: 1, securityFindings: 2 },
    ]);

    expect(scorecard.totalServices).toBe(3);
    expect(scorecard.overallStatus).toBe('red');
    expect(scorecard.services[0]!.overall).toBe('green');
    expect(scorecard.services[1]!.overall).toBe('amber');
    expect(scorecard.services[2]!.overall).toBe('red');
    expect(scorecard.kpis.runtimeGreen).toBe(1);
    expect(scorecard.kpis.securityRed).toBe(1);
  });

  it('T90: evaluates CVE affected semver ranges and exposure into actionable upgrade cards', () => {
    const spec = {
      cveId: 'CVE-2026-22732',
      packageName: 'example-http-lib',
      affectedRange: '>=1.0.0 <1.4.2',
      fixedVersion: '1.4.2',
    };

    const exposed = evaluateCveUpgradeCard(spec, '1.3.0', true);
    expect(exposed.status).toBe('vulnerable-exposed');
    expect(exposed.priority).toBe('critical');
    expect(exposed.fixedVersion).toBe('1.4.2');

    const unused = evaluateCveUpgradeCard(spec, '1.3.0', false);
    expect(unused.status).toBe('vulnerable-unused');
    expect(unused.priority).toBe('medium');

    const safe = evaluateCveUpgradeCard(spec, '1.4.2', true);
    expect(safe.status).toBe('not-affected');
    expect(safe.priority).toBe('none');

    const missing = evaluateCveUpgradeCard(spec, null, false);
    expect(missing.status).toBe('not-affected');
  });
});
