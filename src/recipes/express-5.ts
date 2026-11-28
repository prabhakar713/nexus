import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

function isExpressAppOrRouter(expr: Node): boolean {
  if (!Node.isIdentifier(expr)) return false;
  const defs = expr.getDefinitions();
  if (defs.length === 0) return false;
  for (const d of defs) {
    const decl = d.getDeclarationNode();
    if (!decl || !Node.isVariableDeclaration(decl)) continue;
    const init = decl.getInitializer();
    if (!init || !Node.isCallExpression(init)) continue;
    const callee = init.getExpression();
    if (Node.isIdentifier(callee)) {
      const ref = moduleRefOf(callee);
      if (ref && ref.module === 'express') return true;
    }
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'Router') {
      const ref = moduleRefOf(callee.getExpression());
      if (ref && ref.module === 'express') return true;
    }
  }
  return false;
}

/**
 * Express 4 -> Express 5 safe migrations:
 * 1. `app.del(...)` / `router.del(...)` -> `.delete(...)` (removed in Express 5; alias for `.delete`).
 * 2. `res.json(status, body)` / `res.send(status, body)` -> `res.status(status).json(body)` / `res.status(status).send(body)`
 *    inside an Express route handler when `status` is a 3-digit HTTP status numeric literal (100-599).
 */
export function analyseExpress5(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const routeMethods = new Set(['get', 'post', 'put', 'delete', 'patch', 'del', 'use', 'all']);

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return;
    const method = callee.getName();
    const obj = callee.getExpression();

    // 1. app.del(...) / router.del(...) -> .delete(...)
    if (method === 'del' && isExpressAppOrRouter(obj)) {
      const nameNode = callee.getNameNode();
      b.safe('express-del-to-delete', [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: 'delete' }]);
      return;
    }

    // 1b. app.get('*', ...) -> '/*splat' (SAFE if callback doesn't index req.params[0]; else REVIEW)
    if (routeMethods.has(method) && isExpressAppOrRouter(obj)) {
      const args = n.getArguments();
      const firstArg = args[0];
      if (firstArg && Node.isStringLiteral(firstArg) && firstArg.getLiteralText() === '*') {
        const cb = args[1];
        const usesPositionalParam = cb
          ? cb.getDescendantsOfKind(SyntaxKind.ElementAccessExpression).some((el) => {
              const idx = el.getArgumentExpression();
              return idx !== undefined && Node.isNumericLiteral(idx) && idx.getText() === '0' && el.getExpression().getText().endsWith('params');
            })
          : false;

        if (usesPositionalParam) {
          b.left(
            'REVIEW',
            'express-wildcard-route: Express 5 (path-to-regexp v8) removed unnamed "*" wildcards and req.params[0]; migrate to "/*splat" and req.params.splat.',
            n,
          );
        } else {
          const quote = firstArg.getText()[0] === '"' ? '"' : "'";
          b.safe('express-wildcard-to-splat', [
            { start: firstArg.getStart(), end: firstArg.getEnd(), text: `${quote}/*splat${quote}` },
          ]);
        }
      }
      return;
    }

    // Helper: check if `obj` is the `res` (2nd) parameter of an enclosing Express route callback
    const isRouteResParam = (): boolean => {
      if (!Node.isIdentifier(obj)) return false;
      const fn = n.getFirstAncestor((a) => Node.isArrowFunction(a) || Node.isFunctionExpression(a));
      if (!fn) return false;
      const parentCall = fn.getParent();
      if (!Node.isCallExpression(parentCall)) return false;
      const parentCallee = parentCall.getExpression();
      if (!Node.isPropertyAccessExpression(parentCallee)) return false;
      if (!routeMethods.has(parentCallee.getName()) || !isExpressAppOrRouter(parentCallee.getExpression())) return false;
      const params = fn.getParameters();
      return params.length >= 2 && params[1]!.getName() === obj.getText();
    };

    // 2. res.sendfile(...) -> res.sendFile(...)
    if (method === 'sendfile' && isRouteResParam()) {
      const nameNode = callee.getNameNode();
      b.safe('express-sendfile-case', [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: 'sendFile' }]);
      return;
    }

    // 3. res.redirect('back') -> REVIEW (removed in Express 5)
    if (method === 'redirect' && isRouteResParam()) {
      const firstArg = n.getArguments()[0];
      if (firstArg && Node.isStringLiteral(firstArg) && firstArg.getLiteralText() === 'back') {
        b.left(
          'REVIEW',
          'express-redirect-back-removed: res.redirect("back") was removed in Express 5; replace with res.redirect(req.get("Referrer") || "/").',
          n,
        );
      }
      return;
    }

    // 4. res.json(status, body) / res.send(status, body) inside an Express route callback
    if ((method === 'json' || method === 'send') && Node.isIdentifier(obj)) {
      const args = n.getArguments();
      if (args.length !== 2) return;
      const first = args[0]!;
      if (!Node.isNumericLiteral(first)) return;
      const status = Number(first.getText());
      if (!Number.isInteger(status) || status < 100 || status > 599) return;
      if (!isRouteResParam()) return;

      const second = args[1]!;
      b.safe('express-res-status-chaining', [
        { start: n.getStart(), end: n.getEnd(), text: `${obj.getText()}.status(${status}).${method}(${second.getText()})` },
      ]);
    }
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseExpress5, file, text);
  return { text: r.text, edits: r.edits };
}
