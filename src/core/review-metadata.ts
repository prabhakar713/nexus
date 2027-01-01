/** Shared review metadata contract for CLI/API and the CommonJS VS Code host. */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from './safe-write.js';
import { egressCheck } from './egress.js';

export interface FixFeedbackItem {
  ts: string;
  message: string;
}

export interface FixFindingRef {
  ruleId: string;
  file: string;
  line: number;
  message?: string;
}

export interface FixHistoryEntry {
  id: string;
  timestamp: string;
  ruleId: string;
  location: string;
  issue: string;
  actor: 'nexus-auto' | 'ai-agent';
  summary?: string;
  beforeSnippet?: string;
  afterSnippet?: string;
  diffPatch?: string;
  diffStat?: string;
  changeObserved?: boolean;
  filesChanged: string[];
  resolutionStatus?: 'pending' | 'resolved' | 'still-detected';
  status: 'pending' | 'applied' | 'recheck-requested' | 'verified';
  feedback: FixFeedbackItem[];
}

export interface FixHistoryFile {
  schema: 1;
  entries: FixHistoryEntry[];
}

interface ScanBaselineFile {
  schema: 1;
  timestamp: string;
  findings: FixFindingRef[];
}

export function fixHistoryPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), '.nexus-review', 'fix-history-metadata.json');
}

export function scanBaselinePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), '.nexus-review', 'last-scan-metadata.json');
}

export function parseFixLocation(location: string): { file: string; line: number } {
  const first = String(location || '').split(',')[0]?.trim() || '';
  const match = first.match(/^(.*):(\d+)$/);
  if (!match) return { file: first, line: 1 };
  return { file: match[1] || first, line: Math.max(1, Number(match[2]) || 1) };
}

/** Restrict metadata to repository-relative, non-protected paths. Reject ambiguous paths. */
export function safeReviewFile(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 500) return undefined;
  const file = value.replace(/\\/g, '/');
  if (!/^[A-Za-z0-9._ /-]+$/.test(file) || file.startsWith('/') || file === 'unknown') return undefined;
  const segments = file.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..' || /^(?:\.env|\.git$|\.npmrc$|node_modules$|credentials(?:\.|$)|secrets?(?:\.|$))/i.test(part) || /\.(?:pem|key|p12|pfx)$/i.test(part))) return undefined;
  return egressCheck(file, { mode: 'strict' }).ok ? file : undefined;
}

const REVIEW_NOTE = 'Recheck requested; free-form feedback is not retained.';
function safeTimestamp(value: unknown): string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ? value : '1970-01-01T00:00:00.000Z';
}

/** Projection, not redaction: unknown fields and arbitrary source-derived text are never copied. */
export function projectFixHistoryEntry(value: FixHistoryEntry): FixHistoryEntry | undefined {
  if (!value || typeof value.id !== 'string' || !/^FIX-\d{1,12}$/.test(value.id) || typeof value.ruleId !== 'string' || !(/^NX-R\d{3}$/.test(value.ruleId) || (value.ruleId === 'SAFE-RECIPES' && value.actor === 'nexus-auto'))) return undefined;
  const match = typeof value.location === 'string' ? /^(.+):([1-9]\d*)$/.exec(value.location) : null;
  if (!match) return undefined;
  const line = Number(match[2]);
  const safeFile = safeReviewFile(match[1]);
  if (!safeFile || !Number.isSafeInteger(line) || line < 1) return undefined;
  const resolution = value.resolutionStatus;
  const status = ['pending', 'applied', 'recheck-requested', 'verified'].includes(value.status) ? value.status : 'pending';
  const filesChanged = [...new Set((Array.isArray(value.filesChanged) ? value.filesChanged : []).map(safeReviewFile).filter((f): f is string => Boolean(f)))];
  return {
    id: value.id, timestamp: safeTimestamp(value.timestamp), ruleId: value.ruleId,
    location: `${safeFile}:${line}`, issue: value.ruleId === 'SAFE-RECIPES' ? 'Applied recipe batch; location is a file-level anchor, not a finding.' : `Compatibility finding ${value.ruleId}.`,
    actor: value.actor === 'nexus-auto' ? 'nexus-auto' : 'ai-agent',
    ...(value.changeObserved === true ? { changeObserved: true as const, summary: 'A local change was observed; inspect the finding in the authorized workspace.' } : {}),
    filesChanged, status,
    ...(value.ruleId === 'SAFE-RECIPES' ? { resolutionStatus: 'pending' as const } : (resolution === 'pending' || resolution === 'resolved' || resolution === 'still-detected' ? { resolutionStatus: resolution } : {})),
    feedback: (Array.isArray(value.feedback) ? value.feedback : []).map((f) => ({ ts: safeTimestamp(f?.ts), message: REVIEW_NOTE })),
  };
}

export function projectFixHistory(entries: readonly FixHistoryEntry[]): FixHistoryEntry[] {
  return entries.map(projectFixHistoryEntry).filter((entry): entry is FixHistoryEntry => Boolean(entry));
}

export function projectFinding(value: FixFindingRef): FixFindingRef | undefined {
  if (!value || !/^NX-R\d{3}$/.test(value.ruleId) || !Number.isSafeInteger(value.line) || value.line < 1) return undefined;
  const file = safeReviewFile(value.file);
  return file ? { ruleId: value.ruleId, file, line: value.line } : undefined;
}

/** Do not follow a legacy or redirected metadata store. This is not a filesystem sandbox. */
function assertMetadataStore(file: string): void {
  for (const candidate of [path.dirname(file), file]) {
    try {
      const st = lstatSync(candidate);
      if (st.isSymbolicLink() || (candidate === file ? !st.isFile() || st.size > 2 * 1024 * 1024 : !st.isDirectory())) throw new Error('Unsafe review metadata store');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export function readFixHistory(rootDir: string): FixHistoryEntry[] {
  const file = fixHistoryPath(rootDir);
  if (!existsSync(file)) return [];
  try {
    assertMetadataStore(file);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<FixHistoryFile>;
    return Array.isArray(parsed.entries) ? projectFixHistory(parsed.entries) : [];
  } catch {
    return [];
  }
}

export function writeFixHistory(rootDir: string, entries: FixHistoryEntry[]): void {
  assertMetadataStore(fixHistoryPath(rootDir));
  writeOutputAtomic(fixHistoryPath(rootDir), JSON.stringify({ schema: 1, entries: projectFixHistory(entries) }, null, 2) + '\n');
}

export function recordFixHistory(rootDir: string, entry: FixHistoryEntry): FixHistoryEntry[] {
  const entries = readFixHistory(rootDir);
  const safe = projectFixHistoryEntry(entry);
  if (!safe) throw new Error('Invalid fix metadata');
  entries.push(safe);
  writeFixHistory(rootDir, entries);
  return entries;
}

export function appendFixFeedback(rootDir: string, fixId: string, _message: string): FixHistoryEntry | null {
  const entries = readFixHistory(rootDir);
  const target = entries.find((e) => e.id === fixId);
  if (!target) return null;
  target.feedback.push({ ts: new Date().toISOString(), message: REVIEW_NOTE });
  target.status = 'recheck-requested';
  writeFixHistory(rootDir, entries);
  return target;
}

export function verifyFixEntry(rootDir: string, fixId: string): FixHistoryEntry | null {
  const entries = readFixHistory(rootDir);
  const target = entries.find((e) => e.id === fixId);
  if (!target) return null;
  target.status = 'verified';
  writeFixHistory(rootDir, entries);
  return target;
}

export function saveScanBaseline(rootDir: string, findings: FixFindingRef[]): void {
  const payload: ScanBaselineFile = {
    schema: 1,
    timestamp: new Date().toISOString(),
    findings: findings.map(projectFinding).filter((f): f is FixFindingRef => Boolean(f)),
  };
  assertMetadataStore(scanBaselinePath(rootDir));
  writeOutputAtomic(scanBaselinePath(rootDir), JSON.stringify(payload, null, 2) + '\n');
}

export function readScanBaseline(rootDir: string): FixFindingRef[] {
  const file = scanBaselinePath(rootDir);
  if (!existsSync(file)) return [];
  try {
    assertMetadataStore(file);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ScanBaselineFile>;
    return Array.isArray(parsed.findings) ? parsed.findings.map(projectFinding).filter((f): f is FixFindingRef => Boolean(f)) : [];
  } catch {
    return [];
  }
}

export function buildRecheckPrompt(
  entry: FixHistoryEntry,
  _feedbackMessage: string,
  targetMajor = 24,
): string {
  const safe = projectFixHistoryEntry(entry);
  if (!safe) return 'Recheck unavailable: invalid finding metadata.';
  const target = Number.isSafeInteger(targetMajor) && targetMajor >= 14 && targetMajor <= 99 ? targetMajor : 24;
  return `Re-check NEXUS finding ${safe.ruleId} at ${safe.location} for Node.js ${target}. Inspect only approved local context. Reviewer requested recheck; free-form feedback is not retained or included. Run authorized validation and report evidence and coverage.`;
}
