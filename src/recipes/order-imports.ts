import { Node, type ImportDeclaration, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

const enum ImportCategory {
  SideEffect = 0,
  Namespace = 1,
  Default = 2,
  Named = 3,
  Type = 4,
}

function importCategory(imp: ImportDeclaration): ImportCategory {
  if (imp.isTypeOnly()) return ImportCategory.Type;
  const clause = imp.getImportClause();
  if (!clause) return ImportCategory.SideEffect;
  if (clause.getNamespaceImport()) return ImportCategory.Namespace;
  if (clause.getDefaultImport() && clause.getNamedImports().length === 0) return ImportCategory.Default;
  return ImportCategory.Named;
}

function formatImportWithSortedSpecifiers(imp: ImportDeclaration): string {
  const named = imp.getNamedImports();
  if (named.length <= 1) return imp.getText();
  const sorted = [...named].sort((a, b) => a.getName().toLowerCase().localeCompare(b.getName().toLowerCase()));
  const before = imp.getText();
  const firstStart = named[0]!.getStart() - imp.getStart();
  const lastEnd = named[named.length - 1]!.getEnd() - imp.getStart();
  return before.slice(0, firstStart) + sorted.map((s) => s.getText()).join(', ') + before.slice(lastEnd);
}

export function analyseOrderImports(sf: SourceFile): Site[] {
  const stmts = sf.getStatements();
  const imports: ImportDeclaration[] = [];
  for (const s of stmts) {
    if (!Node.isImportDeclaration(s)) break;
    if (s.getLeadingCommentRanges().length > 0 || s.getTrailingCommentRanges().length > 0) {
      return [];
    }
    imports.push(s);
  }
  if (imports.length === 0) return [];

  const sorted = [...imports].sort((a, b) => {
    const catA = importCategory(a);
    const catB = importCategory(b);
    if (catA !== catB) return catA - catB;
    return a.getModuleSpecifierValue().toLowerCase().localeCompare(b.getModuleSpecifierValue().toLowerCase());
  });

  const fullText = sf.getFullText();
  const blockStart = imports[0]!.getStart();
  const blockEnd = imports[imports.length - 1]!.getEnd();
  const eol = fullText.includes('\r\n') ? '\r\n' : '\n';
  const originalBlock = fullText.slice(blockStart, blockEnd);
  const newBlock = sorted.map((imp) => formatImportWithSortedSpecifiers(imp)).join(eol);

  if (newBlock === originalBlock) return [];

  return [
    {
      confidence: 'SAFE',
      reason: 'order-imports',
      startLine: sf.getLineAndColumnAtPos(blockStart).line,
      endLine: sf.getLineAndColumnAtPos(blockEnd).line,
      edits: [{ start: blockStart, end: blockEnd, text: newBlock }],
    },
  ];
}

export const orderImportsRecipe = defineRecipe(
  {
    id: 'nexus.order-imports',
    description:
      'Sort leading ES imports by category (side-effect, namespace, default, named, type) and module path, and sort named specifiers alphabetically (adapted from OpenRewrite OrderImports).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseOrderImports,
);
