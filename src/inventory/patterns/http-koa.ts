import { Node } from 'ts-morph';
import { routeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Koa routes through @koa/router or koa-router (T41, SPEC phase 3 section 1.4).
 * Second-hand call shapes (SPEC 0.8): `new Router({ prefix })` / `Router()`, `<router>.prefix(p)`, `<router>.<verb>([name,] path, ...handlers)`.
 * `koa` itself has no routes; `app.use(router.routes())` is not an item. Confirmed against nothing (offline).
 * The receiver is proven when the variable is initialised from the router constructor imported from `@koa/router` or `koa-router`.
 */
export const KOA_ROUTER_MODULES = ['@koa/router', 'koa-router'];
const KOA_VERBS = new Map<string, string>([
  ['get', 'GET'], ['post', 'POST'], ['put', 'PUT'], ['patch', 'PATCH'], ['delete', 'DELETE'], ['del', 'DELETE'], ['head', 'HEAD'], ['options', 'OPTIONS'], ['all', 'ALL'],
]);

interface RouterInfo { prefix: string | null; prefixDynamic: boolean }

/** The Sym of the receiver when it is a Koa router, else null. */
function routerSym(ctx: FileCtx, expr: Node): ReturnType<FileCtx['symbolOf']> {
  const sym = ctx.symbolOf(expr);
  if (sym === null || !KOA_ROUTER_MODULES.includes(sym.module)) return null;
  const shape = shapeOf(sym);
  return shape === '!' || shape === '()' || shape === '.Router!' || shape === '.default!' || shape === '.Router()' ? sym : null;
}

function infoFor(ctx: FileCtx, sym: NonNullable<ReturnType<typeof routerSym>>): RouterInfo {
  const creation = sym.nodes[sym.nodes.length - 1];
  let prefix: string | null = null;
  let dynamic = false;
  if (creation !== undefined && (Node.isNewExpression(creation) || Node.isCallExpression(creation))) {
    const opts = creation.getArguments()[0];
    if (opts !== undefined) {
      const obj = ctx.objectOf(opts);
      if (obj === undefined) dynamic = true;
      else {
        if (ctx.hasSpread(obj)) dynamic = true;
        const p = ctx.prop(obj, 'prefix');
        if (p !== undefined) {
          const s = ctx.strOf(p.value);
          if (s === null) dynamic = true; else prefix = s;
        }
      }
    }
  }
  return { prefix, prefixDynamic: dynamic };
}

export const httpKoa: PatternModule = {
  id: 'http-koa',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: KOA_ROUTER_MODULES,
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    // router.prefix('/x') calls, keyed by the declaration of the router variable.
    const laterPrefix = new Map<Node, { value: string | null; count: number }>();
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'prefix') continue;
      const obj = unwrapExpression(callee.getExpression());
      if (!Node.isIdentifier(obj) || routerSym(ctx, obj) === null) continue;
      const decl = obj.getSymbol()?.getDeclarations()[0];
      if (decl === undefined) continue;
      ctx.claimed.add(call);
      const cur = laterPrefix.get(decl) ?? { value: null, count: 0 };
      laterPrefix.set(decl, { value: ctx.strOf(call.getArguments()[0]), count: cur.count + 1 });
    }
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const method = KOA_VERBS.get(callee.getName());
      if (method === undefined) continue;
      const recvExpr = unwrapExpression(callee.getExpression());
      const sym = routerSym(ctx, recvExpr);
      if (sym === null) continue;
      ctx.claimed.add(call);
      const args = call.getArguments();
      if (args.length < 2) continue;
      let info = infoFor(ctx, sym);
      if (Node.isIdentifier(recvExpr)) {
        const decl = recvExpr.getSymbol()?.getDeclarations()[0];
        const later = decl === undefined ? undefined : laterPrefix.get(decl);
        if (later !== undefined) {
          if (later.count > 1 || later.value === null || info.prefix !== null) info = { prefix: null, prefixDynamic: true };
          else info = { prefix: later.value, prefixDynamic: false };
        }
      }
      const line = ctx.nameLine(callee);
      const first = args[0]!;
      if (Node.isSpreadElement(first)) { out.push(routeItem(ctx.file, { kind: 'koa', line, method, path: { kind: 'dynamic' }, scope: 'router', spread: true })); continue; }
      // router.get('name', '/path', handler): a named route.
      const firstStr = ctx.strOf(first);
      const second = args[1];
      const named = firstStr !== null && !firstStr.startsWith('/') && second !== undefined && args.length >= 3 && (ctx.strOf(second) ?? '').startsWith('/');
      const pathArg = named ? second : first;
      const e = unwrapExpression(pathArg!);
      if (Node.isArrowFunction(e) || Node.isFunctionExpression(e)) continue;
      for (const path of ctx.pathsOf(pathArg)) {
        out.push(routeItem(ctx.file, { kind: 'koa', line, method, path, prefix: info.prefix, prefixDynamic: info.prefixDynamic, scope: 'router' }));
      }
    }
    return out;
  },
};
