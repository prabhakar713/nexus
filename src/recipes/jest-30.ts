import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';

function isGlobalOrJestImport(id: Node, allowedModule: string): boolean {
  if (!Node.isIdentifier(id)) return false;
  const defs = id.getDefinitions();
  if (defs.length === 0) return true; // ambient global `jest` or `expect`
  for (const d of defs) {
    const decl = d.getDeclarationNode();
    if (!decl) continue;
    if (Node.isImportSpecifier(decl) || Node.isImportClause(decl) || Node.isNamespaceImport(decl)) {
      const impDecl = decl.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
      if (impDecl && impDecl.getModuleSpecifierValue() === allowedModule) return true;
    }
    // Locally declared variable/parameter/function shadows the Jest global
    return false;
  }
  return true;
}

/**
 * Jest 29/30 upgrade migrations:
 * 1. `jest.resetModuleRegistry()` -> `jest.resetModules()`
 * 2. `expect(...).toThrowError(...)` -> `expect(...).toThrow(...)`
 */
export function analyseJestUpgrade(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return;
    const method = callee.getName();
    const obj = callee.getExpression();

    // 1. jest.resetModuleRegistry() -> jest.resetModules()
    if (method === 'resetModuleRegistry' && Node.isIdentifier(obj) && obj.getText() === 'jest') {
      if (!isGlobalOrJestImport(obj, '@jest/globals')) return;
      const nameNode = callee.getNameNode();
      b.safe('jest-reset-module-registry', [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: 'resetModules' }]);
      return;
    }

    // 2. expect(...).toThrowError(...) -> expect(...).toThrow(...)
    // Also handles expect(...).not.toThrowError(), .resolves.toThrowError(), .rejects.toThrowError()
    if (method === 'toThrowError') {
      // Unwrap modifier chains: .not / .resolves / .rejects between expect() and .toThrowError()
      const MODIFIERS = new Set(['not', 'resolves', 'rejects']);
      let baseExpr: Node = obj;
      while (Node.isPropertyAccessExpression(baseExpr) && MODIFIERS.has(baseExpr.getName())) {
        baseExpr = baseExpr.getExpression();
      }
      if (!Node.isCallExpression(baseExpr)) return;
      const innerCallee = baseExpr.getExpression();
      if (!Node.isIdentifier(innerCallee) || innerCallee.getText() !== 'expect') return;
      if (!isGlobalOrJestImport(innerCallee, '@jest/globals')) return;
      const nameNode = callee.getNameNode();
      b.safe('jest-to-throw-error', [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: 'toThrow' }]);
    }
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseJestUpgrade, file, text);
  return { text: r.text, edits: r.edits };
}
