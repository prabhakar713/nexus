import path from 'node:path';
import { sha256Hex } from './canonical.js';
import type { Confidence } from './confidence.js';
import { unprovenCodeOf } from './error-catalogue.js';
import type { Finding, UnprovenSite } from '../detect/index.js';
import type { Severity } from '../detect/rules.js';

/** Normalised finding identity for baselines (`nexus guard`) and SARIF `partialFingerprints`. Holds zero source text. */
export interface FingerprintedItem {
  kind: 'finding' | 'unproven';
  fingerprint: string;
  ruleId: string;
  file: string;
  line: number;
  ordinal: number;
  severity: Severity | 'warning';
  confidence: Confidence;
  message: string;
}

export function normalizePosixRel(projectDir: string, rawFile?: string): string {
  if (!rawFile || rawFile.length === 0) return 'package.json';
  const resolvedRoot = path.resolve(projectDir);
  const rel = path.isAbsolute(rawFile) ? path.relative(resolvedRoot, rawFile) : rawFile;
  const posix = rel.split(path.sep).join('/').replace(/\\/g, '/').replace(/^\.\//, '');
  return posix.length > 0 ? posix : 'package.json';
}

/** Deterministic `nxf_<16 hex>` fingerprint keyed by `(ruleId, relative posix file, 0-based ordinal within that file & rule)`. Tolerates line shifts when unrelated lines move above or below. */
export function computeFingerprint(ruleId: string, posixRelFile: string, ordinal: number): string {
  return `nxf_${sha256Hex(`${ruleId}\0${posixRelFile}\0${ordinal}`).slice(0, 16)}`;
}

/** Assign stable fingerprints in deterministic `(file, line, ruleId)` order. */
export function assignFingerprints(
  projectDir: string,
  findings: readonly Finding[],
  unproven: readonly UnprovenSite[] = [],
  resolveUnprovenMessage?: (reason: UnprovenSite['reason']) => string,
): FingerprintedItem[] {
  const combined: Array<{
    kind: 'finding' | 'unproven';
    ruleId: string;
    file: string;
    line: number;
    severity: Severity | 'warning';
    confidence: Confidence;
    message: string;
  }> = [];

  for (const f of findings) {
    combined.push({
      kind: 'finding',
      ruleId: f.ruleId,
      file: normalizePosixRel(projectDir, f.file),
      line: Math.max(1, f.line),
      severity: f.severity,
      confidence: f.confidence,
      message: f.message,
    });
  }
  for (const u of unproven) {
    const code = unprovenCodeOf(u.reason) ?? 'NX-U000';
    combined.push({
      kind: 'unproven',
      ruleId: code,
      file: normalizePosixRel(projectDir, u.file),
      line: Math.max(1, u.line),
      severity: 'warning',
      confidence: 'UNPROVEN',
      message: resolveUnprovenMessage ? resolveUnprovenMessage(u.reason) : `Site could not be proven (${u.reason}).`,
    });
  }

  combined.sort((a, b) =>
    a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId) || a.kind.localeCompare(b.kind),
  );

  const counts = new Map<string, number>();
  return combined.map((item) => {
    const key = `${item.ruleId}\0${item.file}`;
    const ordinal = counts.get(key) ?? 0;
    counts.set(key, ordinal + 1);
    return {
      ...item,
      ordinal,
      fingerprint: computeFingerprint(item.ruleId, item.file, ordinal),
    };
  });
}
