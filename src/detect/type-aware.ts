import { existsSync } from 'node:fs';
import path from 'node:path';
import { Node, Project, SyntaxKind } from 'ts-morph';
import type { DetectReport } from '../detect/index.js';

export interface TypeAwareReportSection {
  enabled: true;
  tsconfigFound: boolean;
  status: 'ok' | 'types-unavailable';
  suppressedNonNode: number;
  promotedToReview: number;
}

/**
 * Optional `--type-aware` post-pass for `nexus detect`: inspects `tsconfig.json` and suppresses plain non-Node
 * `_headers`/`_headerNames` objects (`NX-R011`) or promotes proven `ServerResponse`/`OutgoingMessage` hits to REVIEW.
 */
export function applyTypeAwarePass(projectDir: string, report: DetectReport): DetectReport & { typeAware: TypeAwareReportSection } {
  const root = path.resolve(projectDir);
  const tsconfigPath = path.join(root, 'tsconfig.json');
  if (!existsSync(tsconfigPath)) {
    return {
      ...report,
      typeAware: { enabled: true, tsconfigFound: false, status: 'types-unavailable', suppressedNonNode: 0, promotedToReview: 0 },
    };
  }

  let tsProject: Project;
  try {
    tsProject = new Project({ tsConfigFilePath: tsconfigPath });
  } catch {
    return {
      ...report,
      typeAware: { enabled: true, tsconfigFound: true, status: 'types-unavailable', suppressedNonNode: 0, promotedToReview: 0 },
    };
  }

  let suppressedNonNode = 0;
  let promotedToReview = 0;
  const suppressedKeys = new Set<string>();
  const promotedKeys = new Set<string>();

  const r011Sites = report.findings.filter((f) => f.ruleId === 'NX-R011');
  if (r011Sites.length > 0) {
    const byFile = new Map<string, Set<number>>();
    for (const s of r011Sites) {
      const key = s.file.replace(/\\/g, '/');
      if (!byFile.has(key)) byFile.set(key, new Set());
      byFile.get(key)!.add(s.line);
    }

    for (const sf of tsProject.getSourceFiles()) {
      const rel = path.relative(root, sf.getFilePath()).replace(/\\/g, '/');
      const lines = byFile.get(rel);
      if (!lines) continue;

      for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
        const line = pa.getStartLineNumber();
        if (!lines.has(line)) continue;
        const prop = pa.getName();
        if (prop !== '_headers' && prop !== '_headerNames') continue;

        const recvType = pa.getExpression().getType().getText();
        if (/ServerResponse|OutgoingMessage/.test(recvType)) {
          promotedKeys.add(`${rel}:${line}`);
          promotedToReview++;
        } else if (recvType && recvType !== 'any' && recvType !== 'unknown' && recvType !== 'object' && !/\.|Node|http/i.test(recvType)) {
          suppressedKeys.add(`${rel}:${line}`);
          suppressedNonNode++;
        }
      }
    }
  }

  const adjustedFindings = report.findings
    .filter((f) => !(f.ruleId === 'NX-R011' && suppressedKeys.has(`${f.file.replace(/\\/g, '/')}:${f.line}`)))
    .map((f) =>
      f.ruleId === 'NX-R011' && promotedKeys.has(`${f.file.replace(/\\/g, '/')}:${f.line}`)
        ? { ...f, confidence: 'REVIEW' as const }
        : f,
    );

  return {
    ...report,
    findings: adjustedFindings,
    typeAware: {
      enabled: true,
      tsconfigFound: true,
      status: 'ok',
      suppressedNonNode,
      promotedToReview,
    },
  };
}
