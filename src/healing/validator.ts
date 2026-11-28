/**
 * Self-Healing Transformation Validator & Semantic Safety Checks (Prompt 9 Sections 3 & 8).
 *
 * Parses before/after code with ts-morph, checks syntax diagnostics, verifies
 * exported top-level symbol preservation, and automatically restores `beforeText`
 * if validation fails so no file is left partially corrupted.
 */

import { newAnalysisProject } from '../core/project.js';
import { classifyFailure, type FailureAnalysis } from './failure-classifier.js';

export interface ValidationCheckResult {
  schema: 1;
  filePath: string;
  valid: boolean;
  restored: boolean;
  resultingText: string;
  syntaxErrors: string[];
  semanticWarnings: string[];
  failureAnalysis?: FailureAnalysis;
}

function collectExportedNames(sf: ReturnType<ReturnType<typeof newAnalysisProject>['createSourceFile']>): Set<string> {
  const names = new Set<string>();
  for (const [name] of sf.getExportedDeclarations()) {
    names.add(name);
  }
  return names;
}

export function validateTransformation(
  filePath: string,
  beforeText: string,
  afterText: string,
  opts: { allowRemovedExports?: boolean } = {},
): ValidationCheckResult {
  const project = newAnalysisProject();
  const beforeSf = project.createSourceFile(`before_${filePath}`, beforeText, { overwrite: true });
  const afterSf = project.createSourceFile(`after_${filePath}`, afterText, { overwrite: true });

  const syntaxErrors = project
    .getProgram()
    .getSyntacticDiagnostics(afterSf)
    .map((d) => `${d.getLineNumber() ?? 0}: ${String(d.getMessageText())}`);

  const semanticWarnings: string[] = [];
  if (!opts.allowRemovedExports) {
    const beforeExports = collectExportedNames(beforeSf);
    const afterExports = collectExportedNames(afterSf);
    for (const exp of beforeExports) {
      if (!afterExports.has(exp)) {
        semanticWarnings.push(`Exported symbol "${exp}" was present before transformation but missing after.`);
      }
    }
  }

  const valid = syntaxErrors.length === 0 && semanticWarnings.length === 0;
  if (!valid) {
    const msg = syntaxErrors[0] ?? semanticWarnings[0] ?? 'Transformation validation failed';
    return {
      schema: 1,
      filePath,
      valid: false,
      restored: true,
      resultingText: beforeText,
      syntaxErrors,
      semanticWarnings,
      failureAnalysis: classifyFailure(syntaxErrors.length > 0 ? `SyntaxError: ${msg}` : msg),
    };
  }

  return {
    schema: 1,
    filePath,
    valid: true,
    restored: false,
    resultingText: afterText,
    syntaxErrors: [],
    semanticWarnings: [],
  };
}
