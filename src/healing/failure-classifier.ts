/**
 * Intelligent Failure Analysis & Regression Capture (Prompt 9 Sections 6 & 7).
 *
 * Classifies migration errors into structured root-cause categories and captures
 * sanitized regression fixtures outside the project repository.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';

export type FailureCategory =
  | 'parsing-failure'
  | 'unsupported-syntax'
  | 'missing-compat-rule'
  | 'incorrect-recipe'
  | 'recipe-conflict'
  | 'dependency-resolution'
  | 'peer-conflict'
  | 'lockfile-inconsistency'
  | 'framework-incompatibility'
  | 'build-failure'
  | 'typecheck-failure'
  | 'test-failure'
  | 'runtime-regression'
  | 'environment-issue'
  | 'insufficient-evidence';

export interface FailureAnalysis {
  schema: 1;
  category: FailureCategory;
  rootCause: string;
  recommendedFix: string;
  retryable: boolean;
}

const RULES: Array<{ pattern: RegExp; category: FailureCategory; rootCause: string; fix: string; retryable: boolean }> = [
  { pattern: /edit ranges overlap|overlaps-another-edit|duplicate-recipe|circular/i, category: 'recipe-conflict', rootCause: 'Multiple recipes attempted overlapping AST edits or cyclic composition.', fix: 'Run `nexus recipes conflicts` and resolve or sequence conflicting recipes.', retryable: false },
  { pattern: /peer dependency|peerConflict|ERESOLVE/i, category: 'peer-conflict', rootCause: 'Installed package versions do not satisfy declared peerDependencies.', fix: 'Run `nexus deps-plan --strategy recommended` to align framework and plugin majors.', retryable: false },
  { pattern: /lockfile|package-lock/i, category: 'lockfile-inconsistency', rootCause: 'Lockfile is missing entries, malformed, or out of sync with package.json.', fix: 'Review `nexus deps-graph` and regenerate the lockfile in an approved environment.', retryable: false },
  { pattern: /TS\d{4}|error TS|typecheck/i, category: 'typecheck-failure', rootCause: 'TypeScript compiler reported type or module-resolution errors.', fix: 'Inspect compiler diagnostics and verify `@types/node` and framework type definitions.', retryable: false },
  { pattern: /SyntaxError|Unexpected token|parse error|NX-E608/i, category: 'parsing-failure', rootCause: 'Source file failed JavaScript/TypeScript syntax parsing.', fix: 'Verify source syntax before migration or exclude non-JS/TS generated artifacts.', retryable: false },
  { pattern: /vitest|jest|mocha|test failed|AssertionError|NX-E70[12]/i, category: 'test-failure', rootCause: 'Automated test suite failed during validation.', fix: 'Inspect validation test logs and compare baseline vs target Node runtime behavior.', retryable: false },
  { pattern: /ENOENT|EACCES|EPERM|NX-E8|timeout|ETIMEDOUT/i, category: 'environment-issue', rootCause: 'Filesystem permission, missing binary, or environment/network timeout.', fix: 'Run `nexus doctor --project <dir>` to verify runtime and filesystem prerequisites.', retryable: true },
  { pattern: /build|webpack|vite|rollup|tsc/i, category: 'build-failure', rootCause: 'Project build/bundle step exited non-zero.', fix: 'Check bundler configuration and Node/OpenSSL compatibility.', retryable: false },
  { pattern: /UNPROVEN|insufficient|second-hand/i, category: 'insufficient-evidence', rootCause: 'Static analysis could not prove binding provenance or evidence is second-hand.', fix: 'Perform manual review on the flagged file and line.', retryable: false },
];

export function classifyFailure(message: string): FailureAnalysis {
  const clean = redactSecrets(message);
  for (const r of RULES) {
    if (r.pattern.test(clean)) {
      return {
        schema: 1,
        category: r.category,
        rootCause: r.rootCause,
        recommendedFix: r.fix,
        retryable: r.retryable,
      };
    }
  }
  return {
    schema: 1,
    category: 'runtime-regression',
    rootCause: 'Unclassified migration or runtime error.',
    recommendedFix: 'Inspect structured diagnostics and restore from rollback manifest if needed.',
    retryable: false,
  };
}

export interface RegressionFixtureInput {
  id: string;
  fromMajor: number;
  toMajor: number;
  framework: string;
  language: 'js' | 'ts';
  recipeId: string;
  failureCategory: FailureCategory;
  failingSource: string;
  errorMessage: string;
  expectedResult: string;
}

export function captureRegressionFixture(outDir: string, fixture: RegressionFixtureInput): { fixtureFile: string } {
  const safeId = fixture.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.resolve(outDir, `${fixture.fromMajor}-to-${fixture.toMajor}`, fixture.failureCategory);
  mkdirSync(dir, { recursive: true });
  const fixtureFile = path.join(dir, `${safeId}.json`);
  const payload = {
    schema: 1,
    ...fixture,
    errorMessage: redactSecrets(fixture.errorMessage),
    requiresHumanReview: true,
    capturedAt: new Date().toISOString(),
  };
  writeFileSync(fixtureFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { fixtureFile };
}
