import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { registerBaseline } from '../src/cli/register-baseline.js';
import { runCli, type CliRun } from './cli-harness.js';
import { copyFixture, makeServiceCopy, tempDir } from './phase3-helpers.js';

/** Shared helpers of the F2 tests (T42). Fixtures are never written: every test works on a temp copy. */

export const READY_EVIDENCE = 'evidence-sample/express-service-evidence';
export const INCOMPLETE_EVIDENCE = 'evidence-sample/incomplete-evidence';

export const expressService = (opts: { dirName?: string } = {}): string => makeServiceCopy('express-service', opts);
export const readyEvidence = (): string => copyFixture(READY_EVIDENCE, { dirName: 'express-service-evidence' });
export const incompleteEvidence = (): string => copyFixture(INCOMPLETE_EVIDENCE, { dirName: 'incomplete-evidence' });

export const baselineCli = (args: string[]): Promise<CliRun> => runCli(registerBaseline, args);

export const readJson = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
export const writeJson = (file: string, value: unknown): void => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
export function mutateJson(file: string, fn: (v: any) => void): void { const v = readJson(file); fn(v); writeJson(file, v); }
export const remove = (file: string): void => rmSync(file, { force: true });

/** A new empty folder next to nothing else, whose parent exists: a place for a new evidence folder. */
export const newEvidenceDir = (): string => path.join(tempDir('nx-ev-'), 'evidence');

/** Parse the JSON of a CLI run. */
export const jsonOf = (r: CliRun): any => JSON.parse(r.stdout);

export const SIG = (dir: string): string => path.join(dir, 'baseline', 'scenarios-signoff.json');
export const SCEN = (dir: string): string => path.join(dir, 'baseline', 'scenarios.json');
export const INTERVIEW = (dir: string): string => path.join(dir, 'baseline', 'interview-notes.md');
export const TR = (dir: string, n = '001'): string => path.join(dir, 'baseline', 'test-results', `TR-${n}.json`);
export const MANIFEST = (dir: string): string => path.join(dir, 'baseline', 'baseline.json');
export const COVERAGE = (dir: string): string => path.join(dir, 'baseline', 'coverage.json');

export function check(service: string, evidence: string, extra: string[] = []): Promise<CliRun> {
  return baselineCli(['baseline', 'check', service, '--evidence', evidence, ...extra]);
}
