/**
 * Persistent & Dynamic Fix History & AI Agent Activity (Phase 10).
 *
 * Persists only allowlisted finding metadata and review state. Local diff
 * analysis is transient; no source snippets or free-form feedback are stored.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { detectInConfigText, detectInText } from '../detect/index.js';
import { git } from './git.js';

import { parseFixLocation, safeReviewFile, readFixHistory, projectFixHistoryEntry, projectFixHistory, readScanBaseline, writeFixHistory, type FixFindingRef, type FixHistoryEntry } from './review-metadata.js';
export * from './review-metadata.js';

function runGit(rootDir: string, args: string[]): string {
  if (!existsSync(path.join(path.resolve(rootDir), '.git'))) return '';
  try {
    return git(rootDir, ['--no-optional-locks', '--literal-pathspecs', ...args]).trim();
  } catch { return ''; }
}

/** Internal transient analysis only; never attach raw patches to history, reports or prompts. */
function captureGitDiffForFiles(rootDir: string, files: string[]): { diffPatch: string; changedFiles: string[] } {
  const cleanFiles = [...new Set(files.map(safeReviewFile).filter((f): f is string => Boolean(f)))];
  if (cleanFiles.length === 0) return { diffPatch: '', changedFiles: [] };
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
  const diffPatch = runGit(rootDir, [...args, '-U3', '--', ...cleanFiles]);
  const nameOnly = runGit(rootDir, [...args, '--name-only', '--', ...cleanFiles]);
  const changedFiles = nameOnly.split(/\r?\n/).map(safeReviewFile).filter((f): f is string => Boolean(f));
  return { diffPatch, changedFiles };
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
  const norm = safeReviewFile(relFile);
  if (!norm) return [];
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
  persist = true,
): FixHistoryEntry[] {
  const entries = readFixHistory(rootDir);
  const gitChangedRaw = runGit(rootDir, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only']);
  const gitChanged = new Set(gitChangedRaw ? gitChangedRaw.split(/\r?\n/).map(safeReviewFile).filter((f): f is string => Boolean(f)) : []);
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

    const discovered = projectFixHistoryEntry({
      id: `FIX-${String(entries.length + 1).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      ruleId: prev.ruleId,
      location: `${prev.file}:${prev.line}`,
      issue: '', actor: 'ai-agent', changeObserved: true,
      filesChanged: gitInfo.changedFiles,
      resolutionStatus: 'resolved', status: 'applied', feedback: [],
    });
    if (!discovered) continue;
    entries.push(discovered);
    added = true;
  }

  if (persist && added && existsSync(path.join(path.resolve(rootDir), '.nexus-review'))) {
    writeFixHistory(rootDir, entries);
  }
  return entries;
}

export function syncFixHistoryWithWorkspace(
  rootDir: string,
  currentFindings: FixFindingRef[],
  initialEntries?: FixHistoryEntry[],
  persist = true,
): FixHistoryEntry[] {
  const entries = initialEntries ? projectFixHistory(initialEntries) : readFixHistory(rootDir);
  if (entries.length === 0) return entries;

  let dirty = false;
  for (const entry of entries) {
    if (entry.ruleId === 'SAFE-RECIPES') continue;
    const { file, line } = parseFixLocation(entry.location);
    // Limit line mapping to the finding's own file; never fall back to a repo-wide patch.
    const gitInfo = captureGitDiffForFiles(rootDir, [file]);
    const hasCodeChange = Boolean(gitInfo.diffPatch || entry.changeObserved);
    if (hasCodeChange && entry.changeObserved !== true) {
      entry.changeObserved = true;
      entry.summary = 'A local change was observed; inspect the finding in the authorized workspace.';
      dirty = true;
    }
    if (gitInfo.changedFiles.length > 0 && entry.filesChanged.length === 0) {
      entry.filesChanged = gitInfo.changedFiles;
      dirty = true;
    }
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

  if (persist && dirty && existsSync(path.join(path.resolve(rootDir), '.nexus-review'))) {
    writeFixHistory(rootDir, entries);
  }
  return entries;
}

/** One review status contract for all read-only review surfaces. Never persist inferred state. */
export function buildReviewSnapshot(rootDir: string, scan: { complete: boolean; findings: FixFindingRef[]; files: Array<{ file: string; status: string }> }): {
  schema: 1; status: 'analyzed' | 'inconclusive'; entries: FixHistoryEntry[];
} {
  if (scan.complete !== true) {
    return { schema: 1, status: 'inconclusive', entries: readFixHistory(rootDir).map(entry => ({ ...entry, resolutionStatus: 'pending' })) };
  }
  const analyzedFiles = new Set(scan.files.filter(file => file.status === 'ok').map(file => safeReviewFile(file.file)));
  const entries = syncFixHistoryWithWorkspace(rootDir, scan.findings, detectExternalFixes(rootDir, scan.findings, false), false);
  // Absence alone is not fix evidence. Config files lack per-file success records today,
  // so their resolution is conservative until the scanner provides that evidence.
  return { schema: 1, status: 'analyzed', entries: entries.map(entry =>
    entry.resolutionStatus === 'resolved' && (!entry.changeObserved || !analyzedFiles.has(parseFixLocation(entry.location).file))
      ? { ...entry, resolutionStatus: 'pending' } : entry) };
}
