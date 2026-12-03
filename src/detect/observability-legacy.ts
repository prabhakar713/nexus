import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { declarationsOf, staticString } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';

export interface ObservabilityFinding {
  line: number;
  col: number;
  target: string;
  confidence: Confidence;
  reason: 'legacy-observability-package' | 'legacy-process-hrtime';
}

const LEGACY_OBS_PACKAGES = new Set(['opentracing', 'appmetrics']);

/**
 * Pure AST detector for legacy observability packages (`opentracing`, `appmetrics`) and
 * `process.hrtime()` calls. Adapted from OpenRewrite rewrite-micrometer.
 */
export function findLegacyObservability(sf: SourceFile): ObservabilityFinding[] {
  const findings: ObservabilityFinding[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (!LEGACY_OBS_PACKAGES.has(spec)) continue;
    const { line, column } = sf.getLineAndColumnAtPos(imp.getStart());
    findings.push({
      line,
      col: column,
      target: spec,
      confidence: 'SAFE',
      reason: 'legacy-observability-package',
    });
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (Node.isIdentifier(callee) && callee.getText() === 'require' && declarationsOf(callee).length === 0) {
      const args = call.getArguments();
      if (args.length === 1) {
        const spec = staticString(args[0]);
        if (spec && LEGACY_OBS_PACKAGES.has(spec)) {
          const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
          findings.push({
            line,
            col: column,
            target: spec,
            confidence: 'SAFE',
            reason: 'legacy-observability-package',
          });
        }
      }
      continue;
    }

    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'hrtime') {
      const base = callee.getExpression();
      if (Node.isIdentifier(base) && base.getText() === 'process' && declarationsOf(base).length === 0) {
        const { line, column } = sf.getLineAndColumnAtPos(call.getStart());
        findings.push({
          line,
          col: column,
          target: 'process.hrtime',
          confidence: 'REVIEW',
          reason: 'legacy-process-hrtime',
        });
      }
    }
  }

  return findings.sort((a, b) => a.line - b.line || a.col - b.col);
}
