import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

function isKoaApp(expr: Node): boolean {
  if (!Node.isIdentifier(expr)) return false;
  for (const d of expr.getDefinitions()) {
    const decl = d.getDeclarationNode();
    if (!decl || !Node.isVariableDeclaration(decl)) continue;
    const init = decl.getInitializer();
    if (!init || !Node.isNewExpression(init)) continue;
    const ref = moduleRefOf(init.getExpression());
    if (ref && ref.module === 'koa') return true;
  }
  return false;
}

/**
 * Koa & Next.js framework migrations:
 * 1. Koa: `ctx.throw(msg, status)` (reversed args removed in Koa v2/v3) -> `ctx.throw(status, msg)`
 *    when inside a Koa `app.use(...)` middleware callback and `status` is a 3-digit HTTP numeric literal.
 * 2. Next.js: flags imports of `next/legacy/image` as REVIEW.
 */
export function analyseKoaNextUpgrade(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (spec === 'next/legacy/image') {
      b.left('REVIEW', 'nextjs-legacy-image: next/legacy/image is deprecated; migrate to next/image.', imp);
    } else if (spec === 'next/router') {
      b.left('REVIEW', 'nextjs-router-app-migration: next/router is Pages Router only; use next/navigation in App Router.', imp);
    } else if (spec === 'next/head') {
      b.left('REVIEW', 'nextjs-head-metadata: next/head is Pages Router only; use Metadata API in App Router.', imp);
    }
  }

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'throw') return;
    const obj = callee.getExpression();
    if (!Node.isIdentifier(obj)) return;

    const args = n.getArguments();
    if (args.length !== 2) return;
    const [first, second] = [args[0]!, args[1]!];
    if (!Node.isStringLiteral(first) || !Node.isNumericLiteral(second)) return;
    const status = Number(second.getText());
    if (!Number.isInteger(status) || status < 100 || status > 599) return;

    const fn = n.getFirstAncestor((a) => Node.isArrowFunction(a) || Node.isFunctionExpression(a));
    if (!fn) return;
    const parentCall = fn.getParent();
    if (!Node.isCallExpression(parentCall)) return;
    const parentCallee = parentCall.getExpression();
    if (!Node.isPropertyAccessExpression(parentCallee) || parentCallee.getName() !== 'use') return;
    if (!isKoaApp(parentCallee.getExpression())) return;
    const params = fn.getParameters();
    if (params.length < 1 || params[0]!.getName() !== obj.getText()) return;

    b.safe('koa-ctx-throw-arg-order', [
      { start: first.getStart(), end: second.getEnd(), text: `${second.getText()}, ${first.getText()}` },
    ]);
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseKoaNextUpgrade, file, text);
  return { text: r.text, edits: r.edits };
}
