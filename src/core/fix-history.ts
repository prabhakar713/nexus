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
import { detectInConfigText, detectInText } from '../detect/index.js';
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
  if (!existsSync(path.join(path.resolve(rootDir), '.git'))) return '';
  try {
    return execFileSync(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 3000,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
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

interface DiffHunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

function parseDiffHunks(diffPatch: string): { fileHeader: string[]; hunks: DiffHunk[] } {
  if (!diffPatch) return { fileHeader: [], hunks: [] };
  const rawLines = diffPatch.split(/\r?\n/);
  const fileHeader: string[] = [];
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  for (const line of rawLines) {
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (m) {
      if (current) hunks.push(current);
      current = {
        header: line,
        oldStart: Number(m[1]),
        oldCount: m[2] !== undefined ? Number(m[2]) : 1,
        newStart: Number(m[3]),
        newCount: m[4] !== undefined ? Number(m[4]) : 1,
        lines: [],
      };
    } else if (current) {
      current.lines.push(line);
    } else {
      fileHeader.push(line);
    }
  }
  if (current) hunks.push(current);
  return { fileHeader, hunks };
}

export function mapOldLineToNewLine(diffPatch: string, oldLine: number): number {
  const { hunks } = parseDiffHunks(diffPatch);
  if (hunks.length === 0) return oldLine;
  let delta = 0;
  for (const h of hunks) {
    const oldEnd = h.oldStart + Math.max(1, h.oldCount);
    if (oldEnd <= oldLine) {
      delta += h.newCount - h.oldCount;
      continue;
    }
    if (oldLine >= h.oldStart && oldLine < oldEnd) {
      let curOld = h.oldStart;
      let curNew = h.newStart;
      for (const l of h.lines) {
        if (l.startsWith('-')) {
          if (curOld === oldLine) return curNew;
          curOld++;
        } else if (l.startsWith('+')) {
          curNew++;
        } else if (!l.startsWith('\\')) {
          if (curOld === oldLine) return curNew;
          curOld++;
          curNew++;
        }
      }
      return curNew;
    }
    break;
  }
  return Math.max(1, oldLine + delta);
}

export function extractRelevantDiffHunk(diffPatch: string, oldLine: number, radius = 4): string {
  const { fileHeader, hunks } = parseDiffHunks(diffPatch);
  if (hunks.length === 0) return '';
  const winStart = Math.max(1, oldLine - radius);
  const winEnd = oldLine + radius;
  const matching = hunks.filter((h) => {
    const hEnd = h.oldStart + Math.max(1, h.oldCount) - 1;
    return h.oldStart <= winEnd && hEnd >= winStart;
  });
  if (matching.length === 0) return '';
  return [
    ...fileHeader,
    ...matching.flatMap((h) => [h.header, ...h.lines]),
  ].join('\n');
}

export function summarizeFixFromDiff(scopedPatch: string, ruleId: string, targetOldLine?: number): string {
  if (!scopedPatch) return '';
  const removed: Array<{ line: number; text: string }> = [];
  const added: string[] = [];
  let curOld = 0;
  for (const raw of scopedPatch.split(/\r?\n/)) {
    const hm = raw.match(/^@@ -(\d+)/);
    if (hm) {
      curOld = Number(hm[1]);
      continue;
    }
    if (raw.startsWith('-') && !raw.startsWith('---')) {
      const t = raw.slice(1).trim();
      if (t && !t.startsWith('//')) removed.push({ line: curOld, text: t });
      curOld++;
    } else if (raw.startsWith('+') && !raw.startsWith('+++')) {
      const t = raw.slice(1).trim();
      if (t && !t.startsWith('//')) added.push(t);
    } else if (!raw.startsWith('\\') && !raw.startsWith('diff ') && !raw.startsWith('index ') && !raw.startsWith('---') && !raw.startsWith('+++')) {
      curOld++;
    }
  }
  if (removed.length === 0 && added.length === 0) return '';
  const trunc = (s: string) => (s.length > 72 ? s.slice(0, 69) + '...' : s);
  const nearest = targetOldLine !== undefined
    ? [...removed].sort((a, b) => Math.abs(a.line - targetOldLine) - Math.abs(b.line - targetOldLine))[0]
    : removed[0];
  const beforeSample = nearest ? `"${trunc(nearest.text)}"` : `${removed.length} line(s)`;
  const afterSample = added[0] ? `"${trunc(added[0])}"` : `${added.length} line(s)`;
  if (removed.length <= 2 && added.length <= 2) {
    return `For ${ruleId}, replaced ${beforeSample} with ${afterSample} (+${added.length}/-${removed.length} lines).`;
  }
  return `For ${ruleId}, replaced ${beforeSample} and updated ${removed.length} -> ${added.length} line(s) (starting with ${afterSample}).`;
}

function isFindingStillPresent(
  entry: FixHistoryEntry,
  currentFindings: FixFindingRef[],
  fullFilePatch = '',
): boolean {
  const { file, line } = parseFixLocation(entry.location);
  if (!file) return false;
  const mappedLine = fullFilePatch ? mapOldLineToNewLine(fullFilePatch, line) : line;
  return currentFindings.some(
    (f) =>
      f.ruleId === entry.ruleId &&
      f.file === file &&
      (Math.abs(f.line - mappedLine) <= 5 || Math.abs(f.line - line) <= 5),
  );
}

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx']);
const CONFIG_BASENAMES = new Set(['package.json', 'Dockerfile']);

function detectHeadFindingsForFile(rootDir: string, relFile: string): FixFindingRef[] {
  const norm = relFile.replace(/\\/g, '/');
  if (norm.includes('node_modules/') || norm.endsWith('package-lock.json')) return [];
  const ext = path.extname(norm);
  const base = path.basename(norm);
  const isCode = CODE_EXTS.has(ext);
  const isConfig = CONFIG_BASENAMES.has(base) || ext === '.yml' || ext === '.yaml';
  if (!isCode && !isConfig) return [];
  const headText = runGit(rootDir, ['show', `HEAD:${norm}`]);
  if (!headText) return [];
  try {
    const raw = isCode ? detectInText(norm, headText) : detectInConfigText(norm, headText);
    return raw.map((f) => ({ ruleId: f.ruleId, file: f.file, line: f.line, message: f.message }));
  } catch {
    return [];
  }
}

export function detectExternalFixes(
  rootDir: string,
  currentFindings: FixFindingRef[],
): FixHistoryEntry[] {
  const entries = readFixHistory(rootDir);
  const gitChangedRaw = runGit(rootDir, ['diff', '--name-only']);
  const gitChanged = new Set(gitChangedRaw ? gitChangedRaw.split(/\r?\n/).filter(Boolean) : []);
  if (gitChanged.size === 0) return entries;

  const baseline = readScanBaseline(rootDir);
  const beforeMap = new Map<string, FixFindingRef>();
  for (const b of baseline) beforeMap.set(`${b.ruleId}::${b.file}::${b.line}`, b);
  for (const rel of gitChanged) {
    for (const hf of detectHeadFindingsForFile(rootDir, rel)) {
      const key = `${hf.ruleId}::${hf.file}::${hf.line}`;
      if (!beforeMap.has(key)) beforeMap.set(key, hf);
    }
  }
  if (beforeMap.size === 0) return entries;

  const beforeCounts = new Map<string, number>();
  for (const prev of beforeMap.values()) {
    const k = `${prev.ruleId}::${prev.file}`;
    beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
  }
  const afterCounts = new Map<string, number>();
  for (const cur of currentFindings) {
    const k = `${cur.ruleId}::${cur.file}`;
    afterCounts.set(k, (afterCounts.get(k) ?? 0) + 1);
  }

  let added = false;
  for (const prev of beforeMap.values()) {
    if (!gitChanged.has(prev.file)) continue;
    const gitInfo = captureGitDiffForFiles(rootDir, [prev.file]);
    const mappedLine = mapOldLineToNewLine(gitInfo.diffPatch, prev.line);
    const stillAtMapped = currentFindings.some(
      (f) => f.ruleId === prev.ruleId && f.file === prev.file && Math.abs(f.line - mappedLine) <= 5,
    );
    if (stillAtMapped) continue;

    // Guard against shifted findings when lines were inserted/removed above without fixing the site
    const scopedPatch = extractRelevantDiffHunk(gitInfo.diffPatch, prev.line, 2);
    const countKey = `${prev.ruleId}::${prev.file}`;
    const bCount = beforeCounts.get(countKey) ?? 0;
    const aCount = afterCounts.get(countKey) ?? 0;
    if (!scopedPatch && aCount >= bCount) continue;

    const alreadyTracked = entries.some(
      (e) => e.ruleId === prev.ruleId && parseFixLocation(e.location).file === prev.file,
    );
    if (alreadyTracked) continue;

    const beforeSnippet = captureGitHeadSnippet(rootDir, prev.file, prev.line);
    const afterSnippet = captureFileContextSnippet(rootDir, prev.file, mappedLine);
    const hunkForCard = extractRelevantDiffHunk(gitInfo.diffPatch, prev.line, 4) || gitInfo.diffPatch;
    const summary = summarizeFixFromDiff(hunkForCard, prev.ruleId, prev.line);

    entries.push({
      id: `FIX-${String(entries.length + 1).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      ruleId: prev.ruleId,
      location: `${prev.file}:${prev.line}`,
      issue: prev.message || `Compatibility finding ${prev.ruleId} at ${prev.file}:${prev.line}`,
      actor: 'ai-agent',
      ...(summary ? { summary } : {}),
      beforeSnippet,
      afterSnippet,
      diffPatch: hunkForCard,
      diffStat: gitInfo.diffStat,
      filesChanged: gitInfo.changedFiles,
      resolutionStatus: 'resolved',
      status: 'applied',
      feedback: [],
    });
    added = true;
  }

  if (added && existsSync(path.join(path.resolve(rootDir), '.nexus-review'))) {
    writeFixHistory(rootDir, entries);
  }
  return entries;
}

export function syncFixHistoryWithWorkspace(
  rootDir: string,
  currentFindings: FixFindingRef[],
  initialEntries?: FixHistoryEntry[],
): FixHistoryEntry[] {
  const entries = initialEntries ?? readFixHistory(rootDir);
  if (entries.length === 0) return entries;

  let dirty = false;
  for (const entry of entries) {
    const { file, line } = parseFixLocation(entry.location);
    const targetFiles = entry.filesChanged?.length ? entry.filesChanged : file ? [file] : [];
    const gitInfo = captureGitDiffForFiles(rootDir, targetFiles);
    const mappedLine = gitInfo.diffPatch ? mapOldLineToNewLine(gitInfo.diffPatch, line) : line;
    const liveAfter = captureFileContextSnippet(rootDir, file, mappedLine);
    const hunkForCard = (gitInfo.diffPatch && extractRelevantDiffHunk(gitInfo.diffPatch, line, 4)) || gitInfo.diffPatch;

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
    if (hunkForCard && hunkForCard !== entry.diffPatch) {
      entry.diffPatch = hunkForCard;
      dirty = true;
    }
    if (!entry.summary && hunkForCard) {
      const computedSummary = summarizeFixFromDiff(hunkForCard, entry.ruleId, line);
      if (computedSummary) {
        entry.summary = computedSummary;
        dirty = true;
      }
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
    const stillPresent = isFindingStillPresent(entry, currentFindings, gitInfo.diffPatch);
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

  if (dirty && existsSync(path.join(path.resolve(rootDir), '.nexus-review'))) {
    writeFixHistory(rootDir, entries);
  }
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
