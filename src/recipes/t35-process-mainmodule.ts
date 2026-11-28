import { Node, type PropertyAccessExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import type { RecipeContext } from '../core/recipe.js';
import { isAssignmentTarget, resolveExpression } from './bind.js';
import { declarationCount, hasEsmSyntax } from './t35-common.js';

/**
 * T35 nexus.process-mainmodule: process.mainModule -> require.main, CommonJS files only (DEP0138, documentation-only deprecation; still present on Node 24).
 * EXECUTED in the catalogue on Node 16, 22 and 24 and re-executed here on 24.22.3: `process.mainModule === require.main` in a CommonJS entry.
 *
 * `require` exists only in CommonJS, so the rewrite is conditional on facts this one file cannot prove. The project context supplies them:
 * ctx.moduleSystem(file) must answer 'commonjs'. No context, an 'esm' answer and an 'unknown' answer are all REVIEW (reported, never rewritten).
 * Even in a file the context calls CommonJS the site is REVIEW when the file itself uses ES module syntax (import/export declarations, import.meta: a TypeScript or
 * Babel source whose output module format is not visible here), when the file declares its own `require` or `process` binding, or when the access is
 * not the plain `process.mainModule` shape (element access, destructuring, assignment target).
 */
export function analyseProcessMainModule(sf: SourceFile, ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const text = sf.getFullText();
  if (!text.includes('mainModule')) return b.sites;
  const system: 'commonjs' | 'esm' | 'unknown' = ctx?.moduleSystem ? ctx.moduleSystem(sf.getFilePath().replace(/^\/+/, '')) : 'unknown';
  const esmSyntax = hasEsmSyntax(sf);
  const requireDeclared = declarationCount(sf, 'require') > 0;

  const isProcessGlobal = (e: Node): boolean => {
    if (!Node.isIdentifier(e) || e.getText() !== 'process') return false;
    const r = resolveExpression(e);
    return r.kind === 'global';
  };

  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n)) {
      if (n.getName() !== 'mainModule' || !isProcessGlobal(n.getExpression())) return;
      judge(n);
      return;
    }
    if (Node.isElementAccessExpression(n)) {
      const k = n.getArgumentExpression();
      if (k && (Node.isStringLiteral(k) || Node.isNoSubstitutionTemplateLiteral(k)) && k.getLiteralValue() === 'mainModule' && isProcessGlobal(n.getExpression())) b.left('REVIEW', 'element-access', n);
      return;
    }
    if (Node.isBindingElement(n)) {
      const pattern = n.getParent();
      const decl = pattern ? pattern.getParent() : undefined;
      const pn = n.getPropertyNameNode();
      const key = pn ? pn.getText() : Node.isIdentifier(n.getNameNode()) ? n.getNameNode().getText() : '';
      if (key === 'mainModule' && decl && Node.isVariableDeclaration(decl)) {
        const init = decl.getInitializer();
        if (init && isProcessGlobal(init)) b.left('REVIEW', 'destructured', n);
      }
    }
  });

  function judge(n: PropertyAccessExpression): void {
    if (system === 'unknown') { b.left('REVIEW', ctx?.moduleSystem ? 'module-system-unknown' : 'no-project-context', n); return; }
    if (system !== 'commonjs') { b.left('REVIEW', 'module-system-esm', n); return; }
    if (esmSyntax) { b.left('REVIEW', 'esm-syntax-in-file', n); return; }
    if (requireDeclared) { b.left('REVIEW', 'require-declared-in-file', n); return; }
    if (isAssignmentTarget(n) || isDeleteOperand(n)) { b.left('REVIEW', 'assignment-target', n); return; }
    if (!/^process\s*(\?\.|\.)\s*mainModule$/.test(text.slice(n.getStart(), n.getEnd()))) { b.left('REVIEW', 'comment-in-access', n); return; }
    b.safe('commonjs-file', [{ start: n.getStart(), end: n.getEnd(), text: 'require.main' }]);
  }

  return b.sites;
}

function isDeleteOperand(n: Node): boolean {
  const p = n.getParent();
  return !!p && Node.isDeleteExpression(p);
}
