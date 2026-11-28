import { Node, SyntaxKind, type CallExpression } from 'ts-morph';
import { resolveIdentifier } from '../../core/p3-compat.js';
import { routeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Express routes and router mounts (T41, SPEC phase 3 section 1.4 and 1.6).
 * Second-hand call shapes (SPEC 0.8): `express()`, `express.Router()` / `Router()`, `<recv>.<verb>(path, ...handlers)`, `<recv>.route(path).<verb>()...`,
 * `<recv>.use(path, ...)` mounts. Confirmed against nothing: no express package or d.ts is installed offline.
 * Receiver proof: the variable is initialised from express() or Router() imported from `express` (binding.ts), or a TypeScript parameter typed
 * Express / Application / Router / IRouter imported from `express`. Anything else is left to http-unproven.
 * Limitation L-1: router paths are not joined with mount paths.
 */
export const EXPRESS_VERBS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'all', 'trace']);
const TYPED_APP = new Set(['Express', 'Application']);
const TYPED_ROUTER = new Set(['Router', 'IRouter']);

type Recv = 'app' | 'router';

function typedParamKind(ctx: FileCtx, expr: Node): Recv | null {
  const e = unwrapExpression(expr);
  if (!Node.isIdentifier(e)) return null;
  const d = e.getSymbol()?.getDeclarations().find((x) => !x.getSourceFile().isDeclarationFile() && !Node.isIdentifier(x));
  if (d === undefined || !Node.isParameterDeclaration(d)) return null;
  const type = d.getTypeNode();
  if (type === undefined || !Node.isTypeReference(type)) return null;
  const name = type.getTypeName();
  const id = Node.isIdentifier(name) ? name : Node.isQualifiedName(name) ? name.getLeft() : undefined;
  if (id === undefined || !Node.isIdentifier(id)) return null;
  const r = resolveIdentifier(id);
  if (r.kind !== 'module' || r.ref.module !== 'express') return null;
  const member = Node.isQualifiedName(name) ? name.getRight().getText() : r.ref.imported;
  if (member === null) return null;
  if (TYPED_APP.has(member)) return 'app';
  if (TYPED_ROUTER.has(member)) return 'router';
  void ctx;
  return null;
}

/** 'app' for an express() value, 'router' for an express.Router() value, null when the receiver is not proven to be express. */
export function expressReceiver(ctx: FileCtx, expr: Node): Recv | null {
  const sym = ctx.symbolOf(expr);
  if (sym !== null && sym.module === 'express') {
    const shape = shapeOf(sym);
    if (shape === '()' || shape === '.default()') return 'app';
    if (shape === '.Router()') return 'router';
    return null;
  }
  return sym === null ? typedParamKind(ctx, expr) : null;
}

function methodOf(name: string): string { return name.toUpperCase(); }

function emitRoutes(ctx: FileCtx, out: RawItem[], o: { line: number; method: string | null; methodDynamic?: boolean; mount?: boolean; pathArg: Node | undefined; scope: 'app' | 'router'; spread?: boolean }): void {
  const paths = ctx.pathsOf(o.pathArg);
  for (const path of paths) {
    out.push(routeItem(ctx.file, { kind: o.mount === true ? 'express-mount' : 'express', line: o.line, method: o.method, methodDynamic: o.methodDynamic, mount: o.mount, path, scope: o.scope, spread: o.spread }));
  }
}

/** True for a first argument that is plausibly a path (not an inline function or class): used to avoid reporting `app.get(fn)` shapes. */
function pathLike(arg: Node): boolean {
  const e = unwrapExpression(arg);
  return !(Node.isArrowFunction(e) || Node.isFunctionExpression(e) || Node.isClassExpression(e) || Node.isObjectLiteralExpression(e));
}

function mountPathLike(ctx: FileCtx, arg: Node): boolean {
  const e = unwrapExpression(arg);
  if (Node.isArrayLiteralExpression(e)) return e.getElements().length > 0 && e.getElements().every((x) => ctx.pathOf(x).kind !== 'dynamic' || Node.isBinaryExpression(unwrapExpression(x)) || Node.isTemplateExpression(unwrapExpression(x)));
  if (ctx.strOf(e) !== null) return true;
  return (Node.isBinaryExpression(e) && e.getOperatorToken().getKind() === SyntaxKind.PlusToken) || Node.isTemplateExpression(e);
}

/** Walks `<recv>.route(path).get(h).put(h)...` down to the route() call; returns it with the verb calls in source order. */
function routeChain(call: CallExpression): { route: CallExpression; verbs: CallExpression[] } | null {
  const verbs: CallExpression[] = [];
  let cur: CallExpression = call;
  for (;;) {
    const callee = cur.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return null;
    if (callee.getName() === 'route') return { route: cur, verbs: verbs.reverse() };
    if (!EXPRESS_VERBS.has(callee.getName())) return null;
    verbs.push(cur);
    const inner = unwrapExpression(callee.getExpression());
    if (!Node.isCallExpression(inner)) return null;
    cur = inner;
  }
}

export const httpExpress: PatternModule = {
  id: 'http-express',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['express'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      const args = call.getArguments();
      // app[m]('/p', ...): the receiver is proven, the method is not.
      if (Node.isElementAccessExpression(callee)) {
        const recv = expressReceiver(ctx, callee.getExpression());
        if (recv === null) continue;
        const first = args[0];
        const literalMethod = ctx.strOf(callee.getArgumentExpression());
        if (literalMethod !== null) {
          // app['post']('/p', h): a literal member name is the same as app.post(...)
          if (EXPRESS_VERBS.has(literalMethod) && args.length >= 2 && first !== undefined && pathLike(first)) {
            ctx.claimed.add(call);
            emitRoutes(ctx, out, { line: ctx.nameLine(callee), method: methodOf(literalMethod), pathArg: first, scope: recv });
          }
          continue;
        }
        if (args.length >= 2 && first !== undefined && pathLike(first) && ctx.strOf(callee.getArgumentExpression()) === null && ctx.pathOf(first).kind !== 'dynamic') {
          ctx.claimed.add(call);
          emitRoutes(ctx, out, { line: ctx.nameLine(callee), method: null, methodDynamic: true, pathArg: first, scope: recv });
        }
        continue;
      }
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const line = ctx.nameLine(callee);
      if (EXPRESS_VERBS.has(name)) {
        // <recv>.route(path).<verb>(...)
        const inner = unwrapExpression(callee.getExpression());
        const chain = Node.isCallExpression(inner) ? routeChain(call) : null;
        if (chain !== null) {
          // Only the outermost verb call of a chain emits (the inner calls are visited later and were claimed by it).
          if (Node.isPropertyAccessExpression(call.getParent())) continue;
          if (chain.verbs[chain.verbs.length - 1] === call) {
            const routeCallee = chain.route.getExpression();
            if (!Node.isPropertyAccessExpression(routeCallee)) continue;
            const recv = expressReceiver(ctx, routeCallee.getExpression());
            if (recv === null) continue;
            const pathArg = chain.route.getArguments()[0];
            for (const v of chain.verbs) {
              ctx.claimed.add(v);
              const vc = v.getExpression();
              if (!Node.isPropertyAccessExpression(vc)) continue;
              emitRoutes(ctx, out, { line: ctx.nameLine(vc), method: methodOf(vc.getName()), pathArg, scope: recv });
            }
          }
          continue;
        }
        const recv = expressReceiver(ctx, callee.getExpression());
        if (recv === null) continue;
        ctx.claimed.add(call);
        const first = args[0];
        if (first !== undefined && Node.isSpreadElement(first)) { out.push(routeItem(ctx.file, { kind: 'express', line, method: methodOf(name), path: { kind: 'dynamic' }, scope: recv, spread: true })); continue; }
        if (args.length < 2 || first === undefined) continue; // app.get('setting') is the settings getter, not a route
        if (!pathLike(first)) continue;
        emitRoutes(ctx, out, { line, method: methodOf(name), pathArg: first, scope: recv });
        continue;
      }
      if (name === 'use') {
        const recv = expressReceiver(ctx, callee.getExpression());
        if (recv === null) continue;
        ctx.claimed.add(call);
        const first = args[0];
        if (args.length < 2 || first === undefined || !mountPathLike(ctx, first)) continue;
        emitRoutes(ctx, out, { line, method: null, mount: true, pathArg: first, scope: recv });
      }
    }
    return out;
  },
};
