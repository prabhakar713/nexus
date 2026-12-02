/**
 * Persistent & Dynamic Fix History & AI Agent Activity (Phase 10).
 *
 * Captures dynamic Before & After code context, live git diffs, finding
 * resolution status against current scan output, external AI fix discovery,
 * and reviewer follow-up feedback for re-checking.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from './safe-write.js';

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
  return path.join(path.resolve(rootDir), '.nexus-review', 'fix-history.json');
}

export function scanBaselinePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), '.nexus-review', 'last-scan.json');
}

export function parseFixLocation(location: string): { file: string; line: number } {
  const first = String(location || '').split(',')[0]?.trim() || '';
  const match = first.match(/^(.*):(\d+)$/);
  if (!match) return { file: first, line: 1 };
  return { file: match[1] || first, line: Math.max(1, Number(match[2]) || 1) };
}

function sliceLinesWithNumbers(content: string, line: number, radius = 4): string {
  const lines = content.split(/\r?\n/);
  if (lines.length === 0) return '';
  const start = Math.max(0, line - 1 - radius);
  const end = Math.min(lines.length, line + radius);
  return lines
    .slice(start, end)
    .map((text, idx) => `${start + idx + 1}: ${text}`)
    .join('\n');
}

export function captureFileContextSnippet(
  rootDir: string,
  relFile: string,
  line: number,
  radius = 4,
): string {
  if (!relFile || relFile === 'unknown') return '';
  const abs = path.isAbsolute(relFile) ? relFile : path.resolve(rootDir, relFile);
  if (!existsSync(abs)) return '';
  try {
    return sliceLinesWithNumbers(readFileSync(abs, 'utf8'), line, radius);
  } catch {
    return '';
  }
}

export function captureGitHeadSnippet(
  rootDir: string,
  relFile: string,
  line: number,
  radius = 4,
): string {
  if (!relFile || relFile === 'unknown') return '';
  const normalized = path.isAbsolute(relFile) ? path.relative(rootDir, relFile) : relFile;
  try {
    const content = execFileSync('git', ['show', `HEAD:${normalized.replace(/\\/g, '/')}`], {
      cwd: rootDir,
      encoding: 'utf8',
      timeout: 3000,
    });
    return sliceLinesWithNumbers(content, line, radius);
  } catch {
    return '';
  }
}

function runGit(rootDir: string, args: string[]): string {
  try {
    return execFileSync(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 3000,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
      },
    ).trim();
  } catch {
    return '';
  }
}

export function captureGitDiffForFiles(
  rootDir: string,
  files: string[],
): { diffPatch: string; diffStat: string; changedFiles: string[] } {
  const cleanFiles = files
    .map((f) => (path.isAbsolute(f) ? path.relative(rootDir, f) : f).replace(/\\/g, '/'))
    .filter((f) => Boolean(f) && f !== 'unknown' && !f.startsWith('..'));
  const pathArgs = cleanFiles.length > 0 ? ['--', ...cleanFiles] : [];
  const diffPatch = runGit(rootDir, ['diff', '-U3', ...pathArgs]);
  const diffStatLine = runGit(rootDir, ['diff', '--stat', ...pathArgs])
    .split(/\r?\n/)
    .pop()
    ?.trim() || '';
  const nameOnly = runGit(rootDir, ['diff', '--name-only', ...pathArgs]);
  const changedFiles = nameOnly ? nameOnly.split(/\r?\n/).filter(Boolean) : cleanFiles;
  return { diffPatch, diffStat: diffStatLine, changedFiles };
}

export function readFixHistory(rootDir: string): FixHistoryEntry[] {
  const file = fixHistoryPath(rootDir);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<FixHistoryFile>;
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

export function writeFixHistory(rootDir: string, entries: FixHistoryEntry[]): void {
  writeOutputAtomic(fixHistoryPath(rootDir), JSON.stringify({ schema: 1, entries }, null, 2) + '\n');
}

export function recordFixHistory(rootDir: string, entry: FixHistoryEntry): FixHistoryEntry[] {
  const entries = readFixHistory(rootDir);
  const { file, line } = parseFixLocation(entry.location);
  const beforeSnippet = entry.beforeSnippet || captureFileContextSnippet(rootDir, file, line);
  entries.push({
    ...entry,
    ...(beforeSnippet ? { beforeSnippet } : {}),
  });
  writeFixHistory(rootDir, entries);
  return entries;
}

export function appendFixFeedback(rootDir: string, fixId: string, message: string): FixHistoryEntry | null {
  const entries = readFixHistory(rootDir);
  const target = entries.find((e) => e.id === fixId);
  if (!target) return null;
  target.feedback.push({ ts: new Date().toISOString(), message });
  target.status = 'recheck-requested';
  writeFixHistory(rootDir, entries);
  return target;
}

export function saveScanBaseline(rootDir: string, findings: FixFindingRef[]): void {
  const payload: ScanBaselineFile = {
    schema: 1,
    timestamp: new Date().toISOString(),
    findings: findings.map((f) => ({
      ruleId: f.ruleId,
      file: f.file,
      line: f.line,
      ...(f.message ? { message: f.message } : {}),
    })),
  };
  writeOutputAtomic(scanBaselinePath(rootDir), JSON.stringify(payload, null, 2) + '\n');
}

export function readScanBaseline(rootDir: string): FixFindingRef[] {
  const file = scanBaselinePath(rootDir);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ScanBaselineFile>;
    return Array.isArray(parsed.findings) ? parsed.findings : [];
  } catch {
    return [];
  }
}

function isFindingStillPresent(entry: FixHistoryEntry, currentFindings: FixFindingRef[]): boolean {
  const { file, line } = parseFixLocation(entry.location);
  if (!file) return false;
  return currentFindings.some(
    (f) => f.ruleId === entry.ruleId && f.file === file && Math.abs(f.line - line) <= 5,
  );
}

export function detectExternalFixes(
  rootDir: string,
  currentFindings: FixFindingRef[],
): FixHistoryEntry[] {
  const baseline = readScanBaseline(rootDir);
  if (baseline.length === 0) return readFixHistory(rootDir);

  const entries = readFixHistory(rootDir);
  const gitChangedRaw = runGit(rootDir, ['diff', '--name-only']);
  const gitChanged = new Set(gitChangedRaw ? gitChangedRaw.split(/\r?\n/).filter(Boolean) : []);
  if (gitChanged.size === 0) return entries;

  let added = false;
  for (const prev of baseline) {
    const stillExists = currentFindings.some(
      (f) => f.ruleId === prev.ruleId && f.file === prev.file && Math.abs(f.line - prev.line) <= 5,
    );
    if (stillExists || !gitChanged.has(prev.file)) continue;

    const alreadyTracked = entries.some(
      (e) => e.ruleId === prev.ruleId && parseFixLocation(e.location).file === prev.file,
    );
    if (alreadyTracked) continue;

    const beforeSnippet = captureGitHeadSnippet(rootDir, prev.file, prev.line);
    const afterSnippet = captureFileContextSnippet(rootDir, prev.file, prev.line);
    const gitInfo = captureGitDiffForFiles(rootDir, [prev.file]);
    entries.push({
      id: `fix-ext-${Date.now()}-${entries.length}`,
      timestamp: new Date().toISOString(),
      ruleId: prev.ruleId,
      location: `${prev.file}:${prev.line}`,
      issue: prev.message || `Compatibility finding ${prev.ruleId} at ${prev.file}:${prev.line}`,
      actor: 'ai-agent',
      beforeSnippet,
      afterSnippet,
      diffPatch: gitInfo.diffPatch,
      diffStat: gitInfo.diffStat,
      filesChanged: gitInfo.changedFiles,
      resolutionStatus: 'resolved',
      status: 'applied',
      feedback: [],
    });
    added = true;
  }

  if (added) writeFixHistory(rootDir, entries);
  return entries;
}

export function syncFixHistoryWithWorkspace(
  rootDir: string,
  currentFindings: FixFindingRef[],
): FixHistoryEntry[] {
  const entries = readFixHistory(rootDir);
  if (entries.length === 0) return entries;

  let dirty = false;
  for (const entry of entries) {
    const { file, line } = parseFixLocation(entry.location);
    const targetFiles = entry.filesChanged?.length ? entry.filesChanged : file ? [file] : [];
    const liveAfter = captureFileContextSnippet(rootDir, file, line);
    const gitInfo = captureGitDiffForFiles(rootDir, targetFiles);

    if (liveAfter && liveAfter !== entry.afterSnippet) {
      entry.afterSnippet = liveAfter;
      dirty = true;
    }
    if (!entry.beforeSnippet && file) {
      const headSnippet = captureGitHeadSnippet(rootDir, file, line);
      if (headSnippet) {
        entry.beforeSnippet = headSnippet;
        dirty = true;
      }
    }
    if (gitInfo.diffPatch && gitInfo.diffPatch !== entry.diffPatch) {
      entry.diffPatch = gitInfo.diffPatch;
      dirty = true;
    }
    if (gitInfo.diffStat && gitInfo.diffStat !== entry.diffStat) {
      entry.diffStat = gitInfo.diffStat;
      dirty = true;
    }
    if (gitInfo.changedFiles.length > 0 && entry.filesChanged.length === 0) {
      entry.filesChanged = gitInfo.changedFiles;
      dirty = true;
    }

    const hasCodeChange = Boolean(
      entry.diffPatch ||
      (entry.beforeSnippet && entry.afterSnippet && entry.beforeSnippet !== entry.afterSnippet),
    );
    const stillPresent = isFindingStillPresent(entry, currentFindings);
    const nextResolution: FixHistoryEntry['resolutionStatus'] = !hasCodeChange
      ? (stillPresent ? 'pending' : 'resolved')
      : (stillPresent ? 'still-detected' : 'resolved');

    if (entry.resolutionStatus !== nextResolution) {
      entry.resolutionStatus = nextResolution;
      dirty = true;
    }
    if (hasCodeChange && entry.status === 'pending') {
      entry.status = 'applied';
      dirty = true;
    }
  }

  if (dirty) writeFixHistory(rootDir, entries);
  return entries;
}

export function buildRecheckPrompt(
  entry: FixHistoryEntry,
  feedbackMessage: string,
  targetMajor = 24,
): string {
  return [
    `Re-check NEXUS fix ${entry.ruleId} at ${entry.location} for Node.js ${targetMajor}.`,
    `Original issue: ${entry.issue}`,
    entry.beforeSnippet ? `Before:\n${entry.beforeSnippet}` : '',
    entry.diffPatch
      ? `Current diff:\n${entry.diffPatch}`
      : (entry.afterSnippet ? `After:\n${entry.afterSnippet}` : ''),
    `Reviewer feedback: ${feedbackMessage}`,
    `Please inspect the current code, address the reviewer feedback, and run npm test on Node ${targetMajor} to verify.`,
  ].filter(Boolean).join('\n\n');
}
