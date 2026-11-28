import { lstatSync } from 'node:fs';
import path from 'node:path';
import { MAX_EVIDENCE_FILE_BYTES, BaselineError, RESULT_KEYS, ResultsFileSchema, describeIssues, isForbiddenKey, safeKeyName, type ResultsFile } from './schema.js';
import { readEvidenceText, stripBom } from './io.js';

/**
 * Reader and validator of `scenario-results.json` (SPEC 2.3 and 2.6 step 1). Used by `baseline record --type scenario-results` and by `compare`.
 * Order of refusals: not readable, not JSON, FORBIDDEN_FIELD (a key outside the result whitelist, or a forbidden key such as `body`; the key NAME is
 * reported, the value never), SCHEMA (a wrong shape, for example a bodySha256 that is not 64 hex characters), DUPLICATE_ID.
 */

export const RESULTS_FILE_NAME = 'scenario-results.json';

/** The file for a path that is either the file itself or a folder that contains scenario-results.json. */
export function resolveResultsPath(p: string): string {
  const abs = path.resolve(p);
  let st;
  try { st = lstatSync(abs); } catch { throw new BaselineError('RESULTS_NOT_FOUND', `no results file at ${path.basename(abs) || abs}`); }
  if (st.isDirectory()) return path.join(abs, RESULTS_FILE_NAME);
  return abs;
}

export function parseResultsText(text: string, label: string): ResultsFile {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); } catch { throw new BaselineError('NOT_JSON', `${label}: the results file is not valid JSON`); }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new BaselineError('SCHEMA', `${label}: the results file is not a JSON object`);
  const top = raw as Record<string, unknown>;
  for (const key of Object.keys(top)) {
    if (isForbiddenKey(key)) throw new BaselineError('FORBIDDEN_FIELD', `${label}: the results file has the forbidden key "${safeKeyName(key)}"; its value is never shown`);
  }
  const runtime = top.runtime;
  if (runtime !== null && typeof runtime === 'object' && !Array.isArray(runtime)) {
    for (const key of Object.keys(runtime)) if (isForbiddenKey(key)) throw new BaselineError('FORBIDDEN_FIELD', `${label}: runtime has the forbidden key "${safeKeyName(key)}"; its value is never shown`);
  }
  if (Array.isArray(top.results)) {
    const allowed = new Set<string>(RESULT_KEYS);
    for (let i = 0; i < top.results.length; i++) {
      const item = top.results[i] as unknown;
      if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (!allowed.has(key)) throw new BaselineError('FORBIDDEN_FIELD', `${label}: results[${i}] has the key "${safeKeyName(key)}", which is outside the whitelist (${RESULT_KEYS.join(', ')}); its value is never shown`);
      }
    }
  }
  const parsed = ResultsFileSchema.safeParse(raw);
  if (!parsed.success) throw new BaselineError('SCHEMA', `${label}: ${describeIssues(parsed.error.issues as never)}`);
  const seen = new Set<string>();
  for (const r of parsed.data.results) {
    if (seen.has(r.id)) throw new BaselineError('DUPLICATE_ID', `${label}: the scenario id ${r.id} appears more than once`);
    seen.add(r.id);
  }
  return parsed.data;
}

/** Read, validate and normalise (results sorted by id, header names sorted and unique). */
export function readResults(p: string, label: string): ResultsFile {
  const file = resolveResultsPath(p);
  const r = readEvidenceText(file, MAX_EVIDENCE_FILE_BYTES);
  if (r.status === 'missing') throw new BaselineError('RESULTS_NOT_FOUND', `${label}: no results file at ${path.basename(file)}`);
  if (r.status === 'error') throw new BaselineError(r.code === 'FILE_TOO_LARGE' ? 'FILE_TOO_LARGE' : 'NOT_JSON', `${label}: ${r.message}`);
  return normaliseResults(parseResultsText(r.text, label));
}

export function normaliseResults(file: ResultsFile): ResultsFile {
  const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return {
    schema: 1, kind: 'nexus-scenario-results', service: file.service,
    runtime: { label: file.runtime.label, nodeVersion: file.runtime.nodeVersion, nodeMajor: file.runtime.nodeMajor },
    recordedAt: file.recordedAt, harness: file.harness,
    results: file.results.map((r) => ({ id: r.id, status: r.status, headers: [...new Set(r.headers)].sort(byCode), bodySha256: r.bodySha256, durationMs: r.durationMs })).sort((a, b) => byCode(a.id, b.id)),
  };
}
