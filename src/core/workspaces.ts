import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import { readConfigText } from './config-read.js';
import { parseYamlBounded } from './yaml-parse.js';
import { resolveDeclared } from './node-version.js';
import { detectInDir } from '../detect/index.js';
import type { Verdict } from './confidence.js';
import type { Severity } from '../detect/rules.js';

export interface WorkspaceMember {
  name: string;
  relDir: string;
  enginesNode: string | null;
  declaredMajor: number | null;
  internalDeps: string[];
  totalFindings: number;
  mustFixCount: number;
  countsBySeverity: Record<Severity, number>;
  verdict: Verdict;
}

export interface WorkspaceReport {
  rootDir: string;
  packageManagerSource: 'package.json' | 'pnpm-workspace.yaml' | 'both' | 'none';
  patterns: string[];
  memberCount: number;
  members: WorkspaceMember[];
  verdict: Verdict;
}

const VERDICT_RANK: Record<Verdict, number> = {
  CLEAN: 0,
  INCONCLUSIVE: 1,
  FINDINGS: 2,
};

function worstVerdict(verdicts: Verdict[]): Verdict {
  if (verdicts.length === 0) return 'CLEAN';
  return verdicts.reduce((acc, v) => (VERDICT_RANK[v] > VERDICT_RANK[acc] ? v : acc), 'CLEAN' as Verdict);
}

/** Discover workspace glob patterns from package.json `workspaces` and `pnpm-workspace.yaml`. */
export function readWorkspacePatterns(rootDir: string): {
  patterns: string[];
  source: WorkspaceReport['packageManagerSource'];
} {
  const patterns: string[] = [];
  let hasPkgWs = false;
  let hasPnpmWs = false;

  const pkgPath = path.join(rootDir, 'package.json');
  const pkgRead = readConfigText(pkgPath);
  if (pkgRead.status === 'ok') {
    try {
      const pkg = JSON.parse(pkgRead.text) as { workspaces?: unknown } | null;
      const ws = pkg?.workspaces;
      const list = Array.isArray(ws)
        ? ws
        : (ws && typeof ws === 'object' && Array.isArray((ws as { packages?: unknown }).packages))
          ? (ws as { packages: unknown[] }).packages
          : [];
      for (const item of list) {
        if (typeof item === 'string' && item.trim()) {
          patterns.push(item.trim().replace(/\/+$/, ''));
          hasPkgWs = true;
        }
      }
    } catch { /* broken package.json left to scan */ }
  }

  const pnpmPath = path.join(rootDir, 'pnpm-workspace.yaml');
  const pnpmRead = readConfigText(pnpmPath);
  if (pnpmRead.status === 'ok') {
    try {
      const doc = parseYamlBounded(pnpmRead.text) as { packages?: unknown } | null;
      if (doc && Array.isArray(doc.packages)) {
        for (const item of doc.packages) {
          if (typeof item === 'string' && item.trim()) {
            patterns.push(item.trim().replace(/\/+$/, ''));
            hasPnpmWs = true;
          }
        }
      }
    } catch { /* broken yaml */ }
  }

  const source: WorkspaceReport['packageManagerSource'] =
    hasPkgWs && hasPnpmWs ? 'both' : hasPkgWs ? 'package.json' : hasPnpmWs ? 'pnpm-workspace.yaml' : 'none';
  return { patterns: [...new Set(patterns)], source };
}

export async function analyseWorkspaces(dir: string): Promise<WorkspaceReport> {
  const rootDir = path.resolve(dir);
  const { patterns, source } = readWorkspacePatterns(rootDir);
  if (patterns.length === 0) {
    return { rootDir, packageManagerSource: source, patterns: [], memberCount: 0, members: [], verdict: 'CLEAN' };
  }

  const positive = patterns.filter((p) => !p.startsWith('!'));
  const negative = patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  const ignore = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', ...negative];
  const matched = positive.length > 0
    ? await fg(positive, { cwd: rootDir, onlyDirectories: true, ignore, followSymbolicLinks: false })
    : [];

  const memberRaw: Array<{
    name: string;
    relDir: string;
    absDir: string;
    enginesNode: string | null;
    declaredMajor: number | null;
    allDeps: string[];
  }> = [];

  for (const rel of matched.sort()) {
    const absDir = path.join(rootDir, rel);
    const pkgFile = path.join(absDir, 'package.json');
    if (!existsSync(pkgFile)) continue;
    try {
      if (lstatSync(pkgFile).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    const read = readConfigText(pkgFile);
    if (read.status !== 'ok') continue;
    try {
      const pkg = JSON.parse(read.text) as {
        name?: unknown;
        engines?: { node?: unknown };
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
        peerDependencies?: Record<string, unknown>;
      } | null;
      const name = typeof pkg?.name === 'string' && pkg.name ? pkg.name : rel;
      const enginesNode = typeof pkg?.engines?.node === 'string' ? pkg.engines.node : null;
      const declaredMajor = enginesNode ? resolveDeclared(enginesNode).major : null;
      const allDeps = [
        ...Object.keys(pkg?.dependencies ?? {}),
        ...Object.keys(pkg?.devDependencies ?? {}),
        ...Object.keys(pkg?.peerDependencies ?? {}),
      ];
      memberRaw.push({ name, relDir: rel.replace(/\\/g, '/'), absDir, enginesNode, declaredMajor, allDeps });
    } catch { /* skip broken member json */ }
  }

  const workspaceNames = new Set(memberRaw.map((m) => m.name));
  const members: WorkspaceMember[] = [];
  for (const m of memberRaw) {
    const detect = await detectInDir(m.absDir);
    const internalDeps = [...new Set(m.allDeps.filter((d) => workspaceNames.has(d) && d !== m.name))].sort();
    members.push({
      name: m.name,
      relDir: m.relDir,
      enginesNode: m.enginesNode,
      declaredMajor: m.declaredMajor,
      internalDeps,
      totalFindings: detect.findings.length,
      mustFixCount: detect.countsBySeverity['must-fix'],
      countsBySeverity: detect.countsBySeverity,
      verdict: detect.verdict,
    });
  }

  members.sort((a, b) => a.name.localeCompare(b.name));
  const verdict = worstVerdict(members.map((m) => m.verdict));
  return {
    rootDir,
    packageManagerSource: source,
    patterns,
    memberCount: members.length,
    members,
    verdict,
  };
}
