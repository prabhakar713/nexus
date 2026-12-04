import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMigrationTransitionMatrix,
  discoverNodeRuntimes,
  SUPPORTED_NODE_MAJORS,
} from '../src/e2e/runtime-discovery.js';
import { runE2eOrchestration, runE2eScenario } from '../src/e2e/orchestrator.js';
import { compareMigrationBehavior, type RuntimeBehaviorSnapshot } from '../src/e2e/regression-comparator.js';

const CORPUS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/e2e-corpus');
const temps: string[] = [];

function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('E2E Runtime Matrix, Real Execution & Regression Comparator (Task 9)', () => {
  it('generates all 15 ordered migration transitions across Node 14..24 with multi-hop plans', () => {
    const matrix = buildMigrationTransitionMatrix();
    expect(SUPPORTED_NODE_MAJORS).toEqual([14, 16, 18, 20, 22, 24]);
    expect(matrix).toHaveLength(15);
    const fullHop = matrix.find((t) => t.fromMajor === 14 && t.toMajor === 24);
    expect(fullHop?.hops).toEqual([14, 16, 18, 20, 22, 24]);
  });

  it('discovers real local Node.js runtimes and honestly marks unavailable runtimes as environment-failure', async () => {
    const discovery = discoverNodeRuntimes();
    const activeMajor = Number(process.versions.node.split('.')[0]) as (typeof SUPPORTED_NODE_MAJORS)[number];
    if ((SUPPORTED_NODE_MAJORS as readonly number[]).includes(activeMajor)) {
      expect(discovery.runtimes[activeMajor].available).toBe(true);
      expect(discovery.runtimes[activeMajor].binPath).toBeTruthy();
    }

    // Unavailable runtime must NEVER be faked as passed
    const missingMajor = SUPPORTED_NODE_MAJORS.find((m) => !discovery.runtimes[m].available);
    if (missingMajor) {
      const res = await runE2eScenario(
        {
          id: `unavailable-${missingMajor}-to-24`,
          fixtureDir: path.join(CORPUS_DIR, 'express-node16-app'),
          fromMajor: missingMajor,
          toMajor: 24,
        },
        discovery,
      );
      expect(res.outcome).toBe('environment-failure');
    }
  });

  it('detects migration-regression without fixes and passes real Node 16 -> 24 migration with HTTP /health after fixes', async () => {
    const discovery = discoverNodeRuntimes();
    if (!discovery.runtimes[16].available || !discovery.runtimes[24].available) {
      // Honest environment-failure check if Node 16 is not on this runner
      const res = await runE2eScenario({
        id: 'express-16-24-env-check',
        fixtureDir: path.join(CORPUS_DIR, 'express-node16-app'),
        fromMajor: 16,
        toMajor: 24,
      }, discovery);
      expect(res.outcome).toBe('environment-failure');
      return;
    }

    // 1. Without fixes: Node 16 passes, Node 24 fails on SlowBuffer -> migration-regression
    const withoutFix = await runE2eScenario({
      id: 'express-16-24-unfixed',
      fixtureDir: path.join(CORPUS_DIR, 'express-node16-app'),
      fromMajor: 16,
      toMajor: 24,
      applyFixes: false,
      httpCheck: { entryFile: 'server.js', healthPath: '/health' },
    }, discovery);
    expect(withoutFix.baselineSnapshot?.unitTests.status).toBe('passed');
    expect(withoutFix.baselineSnapshot?.httpEndpoint.status).toBe('passed');
    expect(withoutFix.targetSnapshot?.unitTests.status).toBe('failed');
    expect(withoutFix.regressionComparison?.overallClassification).toBe('migration-regression');
    expect(withoutFix.outcome).toBe('failed');

    // 2. With Nexus fixes applied: Node 16 -> Node 24 passes unit tests AND live HTTP /health
    const artifactDir = makeTmp('nx-e2e-art-');
    const consolidated = await runE2eOrchestration(
      [
        {
          id: 'express-16-24-fixed',
          fixtureDir: path.join(CORPUS_DIR, 'express-node16-app'),
          fromMajor: 16,
          toMajor: 24,
          applyFixes: true,
          approveFixes: true,
          httpCheck: { entryFile: 'server.js', healthPath: '/health' },
        },
        {
          id: 'cjs-esm-16-24-fixed',
          fixtureDir: path.join(CORPUS_DIR, 'cjs-esm-interop-app'),
          fromMajor: 16,
          toMajor: 24,
          applyFixes: true,
          approveFixes: true,
        },
      ],
      { concurrency: 2, artifactDir },
    );

    expect(consolidated.summary.passed).toBe(2);
    expect(consolidated.summary.failed).toBe(0);
    expect(existsSync(path.join(artifactDir, 'e2e-report.json'))).toBe(true);
    const saved = JSON.parse(readFileSync(path.join(artifactDir, 'e2e-report.json'), 'utf8'));
    expect(saved.summary.passed).toBe(2);
  }, 30_000);

  it('distinguishes pre-existing-failure, resolved-existing-issue, and never claims equivalence on partial runs', () => {
    const baseFail: RuntimeBehaviorSnapshot = {
      major: 16,
      build: { status: 'not-run' },
      unitTests: { status: 'failed', exitCode: 1 },
      integrationTests: { status: 'not-run' },
      startup: { status: 'not-run' },
      httpEndpoint: { status: 'not-run' },
      moduleLoading: { status: 'not-run' },
      runtimeExceptions: 0,
      unhandledRejections: 0,
      gracefulShutdown: { status: 'not-run' },
    };
    const targetAlsoFail: RuntimeBehaviorSnapshot = { ...baseFail, major: 24 };
    const preExisting = compareMigrationBehavior(baseFail, targetAlsoFail);
    expect(preExisting.overallClassification).toBe('pre-existing-failure');
    expect(preExisting.behavioralEquivalenceClaimed).toBe(false);

    const targetFixed: RuntimeBehaviorSnapshot = { ...baseFail, major: 24, unitTests: { status: 'passed', exitCode: 0 } };
    const resolved = compareMigrationBehavior(baseFail, targetFixed);
    expect(resolved.overallClassification).toBe('resolved-existing-issue');
    expect(resolved.behavioralEquivalenceClaimed).toBe(false);
  });
});
