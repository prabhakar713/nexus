import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

function isFastifyInstance(expr: Node): boolean {
  if (!Node.isIdentifier(expr)) return false;
  const defs = expr.getDefinitions();
  if (defs.length === 0) return false;
  for (const d of defs) {
    const decl = d.getDeclarationNode();
    if (!decl || !Node.isVariableDeclaration(decl)) continue;
    const init = decl.getInitializer();
    if (!init || !Node.isCallExpression(init)) continue;
    const callee = init.getExpression();
    const ref = moduleRefOf(callee);
    if (ref && ref.module === 'fastify') return true;
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'fastify') {
      const propRef = moduleRefOf(callee.getExpression());
      if (propRef && propRef.module === 'fastify') return true;
    }
  }
  return false;
}

const FASTIFY_ROUTE_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'all']);

function isInsideFastifyHandler(node: Node, paramIndex: number, name: string): boolean {
  const fn = node.getFirstAncestor((a) => Node.isArrowFunction(a) || Node.isFunctionExpression(a));
  if (!fn) return false;
  const parentCall = fn.getParent();
  if (!Node.isCallExpression(parentCall)) return false;
  const parentCallee = parentCall.getExpression();
  if (!Node.isPropertyAccessExpression(parentCallee)) return false;
  if (!FASTIFY_ROUTE_METHODS.has(parentCallee.getName()) || !isFastifyInstance(parentCallee.getExpression())) return false;
  const params = fn.getParameters();
  return params.length > paramIndex && params[paramIndex]!.getName() === name;
}

/**
 * Fastify 4 -> Fastify 5 migrations:
 * 1. `fastify.listen(port[, host])` -> `fastify.listen({ port[, host] })` (variadic .listen() removed in v5)
 * 2. `req.connection` -> `req.socket` inside Fastify route handlers (removed in v5)
 * 3. `reply.sent = true` -> REVIEW (`reply.hijack()` required in v5)
 */
export function analyseFastify5(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  sf.forEachDescendant((n) => {
    // 1. fastify.listen(port[, host]) -> fastify.listen({ port[, host] })
    if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'listen' && isFastifyInstance(callee.getExpression())) {
        const args = n.getArguments();
        if (args.length >= 1 && args.length <= 2) {
          const first = args[0]!;
          if (Node.isNumericLiteral(first) || Node.isIdentifier(first)) {
            if (args.length === 1) {
              b.safe('fastify-listen-options-object', [
                { start: first.getStart(), end: first.getEnd(), text: `{ port: ${first.getText()} }` },
              ]);
              return;
            }
            const second = args[1]!;
            if (Node.isStringLiteral(second) || Node.isIdentifier(second)) {
              b.safe('fastify-listen-options-object', [
                { start: first.getStart(), end: second.getEnd(), text: `{ port: ${first.getText()}, host: ${second.getText()} }` },
              ]);
              return;
            }
          }
        }
      }
    }

    // 2. req.connection -> req.socket inside Fastify route handlers
    if (Node.isPropertyAccessExpression(n) && n.getName() === 'connection') {
      const obj = n.getExpression();
      if (Node.isIdentifier(obj) && isInsideFastifyHandler(n, 0, obj.getText())) {
        const nameNode = n.getNameNode();
        b.safe('fastify-req-connection-to-socket', [
          { start: nameNode.getStart(), end: nameNode.getEnd(), text: 'socket' },
        ]);
        return;
      }
    }

    // 3. reply.sent = ... -> REVIEW (forbidden in Fastify 5)
    if (Node.isBinaryExpression(n) && n.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
      const left = n.getLeft();
      if (Node.isPropertyAccessExpression(left) && left.getName() === 'sent') {
        const obj = left.getExpression();
        if (Node.isIdentifier(obj) && isInsideFastifyHandler(n, 1, obj.getText())) {
          b.left(
            'REVIEW',
            'fastify-reply-sent-removed: modifying reply.sent is forbidden in Fastify 5; call reply.hijack() instead.',
            n,
          );
        }
      }
    }
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseFastify5, file, text);
  return { text: r.text, edits: r.edits };
}
