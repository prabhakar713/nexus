import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { detectInDir } from '../detect/index.js';
import { assignFingerprints, type FingerprintedItem } from './fingerprint.js';
import { writeOutputAtomic } from './safe-write.js';
import { redactSecrets } from './egress.js';
import { NEXUS_VERSION } from './version.js';
import { unprovenCodeOf, unprovenFor } from './error-catalogue.js';

export const GuardEntrySchema = z.object({
  fingerprint: z.string().regex(/^nxf_[0-9a-f]{16}$/),
  ruleId: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().min(1),
  severity: z.enum(['must-fix', 'requires-testing', 'verify', 'recommended', 'warning']),
  confidence: z.enum(['SAFE', 'REVIEW', 'UNPROVEN']),
});

export const GuardBaselineSchema = z.object({
  schemaVersion: z.literal(1),
  createdAt: z.string().min(1),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  toolVersion: z.string().min(1),
  verdict: z.string().min(1),
  entries: z.array(GuardEntrySchema),
});

export type GuardBaseline = z.infer<typeof GuardBaselineSchema>;

function unprovenMsg(reason: Parameters<typeof unprovenCodeOf>[0]): string {
  const c = unprovenCodeOf(reason);
  const e = c ? unprovenFor(c) : undefined;
  return e ? `${e.title}. ${e.why}` : `Unproven (${reason})`;
}

export async function initGuardBaseline(
  projectDir: string,
  baselinePath: string,
  opts: { expires?: string; today?: string } = {},
): Promise<{ baselineFile: string; count: number; expiresAt: string | null; verdict: string }> {
  if (opts.expires !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opts.expires)) {
    throw new Error('--expires must be YYYY-MM-DD');
  }
  const resolvedOut = path.resolve(baselinePath);
  if (existsSync(resolvedOut) && lstatSync(resolvedOut).isSymbolicLink()) {
    throw new Error('guard: refusing to overwrite symbolic link baseline');
  }
  const report = await detectInDir(projectDir);
  const items = assignFingerprints(projectDir, report.findings, report.unproven, unprovenMsg);
  const doc: GuardBaseline = {
    schemaVersion: 1,
    createdAt: opts.today ? `${opts.today}T00:00:00.000Z` : new Date().toISOString(),
    expiresAt: opts.expires ?? null,
    toolVersion: NEXUS_VERSION,
    verdict: report.verdict,
    entries: items.map(({ fingerprint, ruleId, file, line, severity, confidence }) => ({
      fingerprint,
      ruleId,
      file,
      line,
      severity,
      confidence,
    })),
  };
  writeOutputAtomic(resolvedOut, redactSecrets(JSON.stringify(doc, null, 2)) + '\n');
  return { baselineFile: resolvedOut, count: doc.entries.length, expiresAt: doc.expiresAt, verdict: report.verdict };
}

export interface GuardCheckResult {
  ok: boolean;
  expired: boolean;
  expiresAt: string | null;
  today: string;
  verdict: string;
  baselineCount: number;
  currentCount: number;
  matchedCount: number;
  resolvedCount: number;
  newFindings: Array<Omit<FingerprintedItem, 'ordinal' | 'kind'>>;
}

export async function checkGuardBaseline(
  projectDir: string,
  baselinePath: string,
  opts: { today?: string; failOnInconclusive?: boolean } = {},
): Promise<GuardCheckResult> {
  const resolved = path.resolve(baselinePath);
  if (!existsSync(resolved)) {
    throw new Error('guard: baseline file does not exist');
  }
  if (lstatSync(resolved).isSymbolicLink()) {
    throw new Error('guard: refusing symbolic link baseline');
  }
  const raw = JSON.parse(readFileSync(resolved, 'utf8'));
  const parsed = GuardBaselineSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('guard: invalid baseline schema');
  }
  const baseline = parsed.data;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error('--today must be a date YYYY-MM-DD');
  }

  const expired = baseline.expiresAt !== null && today > baseline.expiresAt;
  const report = await detectInDir(projectDir);
  const current = assignFingerprints(projectDir, report.findings, report.unproven, unprovenMsg);

  const baselineFps = new Set(baseline.entries.map((e) => e.fingerprint));
  const currentFps = new Set(current.map((c) => c.fingerprint));

  const newFindings = current
    .filter((c) => !baselineFps.has(c.fingerprint))
    .map(({ fingerprint, ruleId, file, line, severity, confidence, message }) => ({
      fingerprint,
      ruleId,
      file,
      line,
      severity,
      confidence,
      message,
    }));

  const matchedCount = current.filter((c) => baselineFps.has(c.fingerprint)).length;
  const resolvedCount = baseline.entries.filter((b) => !currentFps.has(b.fingerprint)).length;
  const inconclusiveFail = Boolean(opts.failOnInconclusive && report.verdict === 'INCONCLUSIVE');
  const ok = !expired && newFindings.length === 0 && !inconclusiveFail;

  return {
    ok,
    expired,
    expiresAt: baseline.expiresAt,
    today,
    verdict: report.verdict,
    baselineCount: baseline.entries.length,
    currentCount: current.length,
    matchedCount,
    resolvedCount,
    newFindings,
  };
}
