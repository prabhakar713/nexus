import { decideVerdict, type Verdict } from '../core/p3-compat.js';
import { readEvidenceJson } from './io.js';
import { readResults } from './results.js';
import { BaselineError, ScenariosFileSchema, HEADER_NAME_RE, describeIssues, type ScenarioResult } from './schema.js';

/**
 * `nexus compare` (SPEC 2.6): the same scenarios replayed on the old Node and on Node 24, by scenario id only. NEXUS does not replay (decision P3-D2):
 * the team's harness wrote the two results files. The output never contains a scenario title, a hash or a header value.
 */

export type EntryResult = 'same' | 'different' | 'missing-new' | 'missing-old' | 'missing-both' | 'unknown-scenario';
export type Difference = 'body' | 'headers' | 'status';

export interface CompareEntry {
  id: string;
  result: EntryResult;
  differences?: Difference[];
  status?: { old: number; new: number };
  headersAdded?: string[];
  headersRemoved?: string[];
  timing?: { oldMs: number; newMs: number; ratio: number | null; warn: boolean };
}

export interface CompareReport {
  schema: 1;
  kind: 'nexus-compare';
  service: string;
  old: { nodeVersion: string; nodeMajor: number };
  new: { nodeVersion: string; nodeMajor: number };
  scenarioCount: number;
  verdict: Verdict;
  complete: boolean;
  summary: { same: number; different: number; missingOld: number; missingNew: number; missingBoth: number; unknown: number; timingWarnings: number };
  scenarios: CompareEntry[];
}

export interface CompareOptions {
  /** A scenarios.json (nexus-scenarios): its ids are the expected set. Titles are never read into the output. */
  scenarios?: string;
  /** The Node major the new results must come from (default 24). */
  expectNew?: number;
  timingRatio?: number;
  timingMinMs?: number;
  /** Header names to ignore in addition to the defaults. */
  ignoreHeaders?: string[];
}

export const DEFAULT_IGNORED_HEADERS: readonly string[] = ['x-request-id', 'date', 'content-length', 'etag', 'last-modified', 'set-cookie'];
export const DEFAULT_TIMING_RATIO = 2;
export const DEFAULT_TIMING_MIN_MS = 50;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const round4 = (x: number): number => Math.round(x * 10000) / 10000;

function readScenarioIds(file: string): string[] {
  const r = readEvidenceJson(file);
  if (r.status === 'missing') throw new BaselineError('SCHEMA', 'the --scenarios file was not found');
  if (r.status === 'error') throw new BaselineError('SCHEMA', `the --scenarios file: ${r.message}`);
  const parsed = ScenariosFileSchema.safeParse(r.value);
  if (!parsed.success) throw new BaselineError('SCHEMA', `the --scenarios file: ${describeIssues(parsed.error.issues as never)}`);
  return parsed.data.scenarios.map((s) => s.id);
}

export function compareEvidence(oldPath: string, newPath: string, opts: CompareOptions = {}): CompareReport {
  const expectNew = opts.expectNew ?? 24;
  const ratioLimit = opts.timingRatio ?? DEFAULT_TIMING_RATIO;
  const minMs = opts.timingMinMs ?? DEFAULT_TIMING_MIN_MS;
  if (!Number.isInteger(expectNew) || expectNew < 1 || expectNew > 999) throw new BaselineError('USAGE', '--expect-new must be a Node major');
  if (!Number.isFinite(ratioLimit) || ratioLimit <= 0) throw new BaselineError('USAGE', '--timing-ratio must be a number above 0');
  if (!Number.isFinite(minMs) || minMs < 0) throw new BaselineError('USAGE', '--timing-min-ms must be 0 or more');
  const ignored = new Set<string>(DEFAULT_IGNORED_HEADERS);
  for (const h of opts.ignoreHeaders ?? []) {
    const name = h.trim().toLowerCase();
    if (!HEADER_NAME_RE.test(name)) throw new BaselineError('USAGE', '--ignore-header must be a header name (the value is not shown)');
    ignored.add(name);
  }

  const oldRes = readResults(oldPath, 'old results');
  const newRes = readResults(newPath, 'new results');
  if (oldRes.service !== newRes.service) throw new BaselineError('SERVICE_MISMATCH', 'the two results files are for different services');
  if (oldRes.runtime.nodeMajor === newRes.runtime.nodeMajor || newRes.runtime.nodeMajor !== expectNew) {
    throw new BaselineError('RUNTIME_MISMATCH', `the old results are from Node ${oldRes.runtime.nodeMajor} and the new results from Node ${newRes.runtime.nodeMajor}; they must differ and the new results must be from Node ${expectNew} (--expect-new)`);
  }

  const expected = opts.scenarios !== undefined ? new Set(readScenarioIds(opts.scenarios)) : null;
  const oldById = new Map<string, ScenarioResult>(oldRes.results.map((r) => [r.id, r]));
  const newById = new Map<string, ScenarioResult>(newRes.results.map((r) => [r.id, r]));
  const ids = [...new Set<string>([...(expected ?? []), ...oldById.keys(), ...newById.keys()])].sort(cmp);

  const summary = { same: 0, different: 0, missingOld: 0, missingNew: 0, missingBoth: 0, unknown: 0, timingWarnings: 0 };
  const scenarios: CompareEntry[] = [];
  for (const id of ids) {
    const o = oldById.get(id);
    const n = newById.get(id);
    if (expected !== null && !expected.has(id)) { scenarios.push({ id, result: 'unknown-scenario' }); summary.unknown++; continue; }
    if (o === undefined && n === undefined) { scenarios.push({ id, result: 'missing-both' }); summary.missingBoth++; continue; }
    if (o !== undefined && n === undefined) { scenarios.push({ id, result: 'missing-new' }); summary.missingNew++; continue; }
    if (o === undefined && n !== undefined) { scenarios.push({ id, result: 'missing-old' }); summary.missingOld++; continue; }
    const a = o!;
    const b = n!;
    const oldHeaders = new Set(a.headers.filter((h) => !ignored.has(h)));
    const newHeaders = new Set(b.headers.filter((h) => !ignored.has(h)));
    const added = [...newHeaders].filter((h) => !oldHeaders.has(h)).sort(cmp);
    const removed = [...oldHeaders].filter((h) => !newHeaders.has(h)).sort(cmp);
    const differences: Difference[] = [];
    if (a.bodySha256 !== b.bodySha256) differences.push('body');
    if (added.length > 0 || removed.length > 0) differences.push('headers');
    if (a.status !== b.status) differences.push('status');
    differences.sort(cmp);
    const entry: CompareEntry = { id, result: differences.length === 0 ? 'same' : 'different' };
    if (differences.length > 0) {
      entry.differences = differences;
      if (differences.includes('status')) entry.status = { old: a.status, new: b.status };
      if (differences.includes('headers')) { entry.headersAdded = added; entry.headersRemoved = removed; }
      summary.different++;
    } else summary.same++;
    const ratio = a.durationMs === 0 ? null : round4(b.durationMs / a.durationMs);
    // A timing warning never changes the result or the verdict. From 0 ms to a slow answer has no ratio: it warns on the absolute difference alone.
    const warn = b.durationMs - a.durationMs >= minMs && b.durationMs > a.durationMs && (ratio === null || ratio > ratioLimit);
    entry.timing = { oldMs: a.durationMs, newMs: b.durationMs, ratio, warn };
    if (warn) summary.timingWarnings++;
    scenarios.push(entry);
  }

  const { verdict, complete } = decideVerdict({ resolvedFindings: summary.different, unproven: summary.missingOld + summary.missingNew + summary.missingBoth + summary.unknown, skipped: 0, errored: 0 });
  return {
    schema: 1, kind: 'nexus-compare', service: oldRes.service,
    old: { nodeVersion: oldRes.runtime.nodeVersion, nodeMajor: oldRes.runtime.nodeMajor },
    new: { nodeVersion: newRes.runtime.nodeVersion, nodeMajor: newRes.runtime.nodeMajor },
    scenarioCount: scenarios.length, verdict, complete, summary, scenarios,
  };
}
