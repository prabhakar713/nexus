import { Node, type CallExpression } from 'ts-morph';
import { routeItem } from '../build.js';
import { unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';
import { EXPRESS_VERBS } from './http-express.js';
import { HAPI_MODULES } from './http-hapi.js';
import { KOA_ROUTER_MODULES } from './http-koa.js';

/**
 * Route-looking calls whose receiver could not be proven (T41, SPEC phase 3 section 1.6 "Receiver proof").
 * `x.get('/p', handler)` where nothing proved `x` is an Express/Fastify/Koa value gives ONE item, UNPROVEN `unproven-receiver`, and only when the first
 * argument is a string literal starting with "/" and a handler follows (so `map.get('key')` and `cache.get('/x')` stay silent). The same for `x.route({ method, path })`
 * (Hapi) and `x.route({ method, url })` (Fastify), and `x.route('/p').<verb>(...)` (Express). Receivers proven to be some other package (an axios instance) are skipped.
 * This module runs after every other http module and reports only calls they did not claim.
 */
const ROUTE_VERBS = new Set([...EXPRESS_VERBS, 'del']);
const FRAMEWORK_MODULES = new Set(['express', 'fastify', ...KOA_ROUTER_MODULES, ...HAPI_MODULES]);
const NON_ROUTER_GLOBALS = new Set(['Map', 'WeakMap', 'Set', 'WeakSet', 'URLSearchParams', 'Headers', 'FormData', 'Object', 'Array']);

function literalPath(ctx: FileCtx, node: Node | undefined): string | null {
  if (node === undefined) return null;
  const e = unwrapExpression(node);
  if (!(Node.isStringLiteral(e) || Node.isNoSubstitutionTemplateLiteral(e))) return null;
  const v = e.getLiteralValue();
  void ctx;
  return v.startsWith('/') ? v : null;
}

/** True when the receiver is known not to be a router: a value of another package, or a built-in collection. */
function knownNonRouter(ctx: FileCtx, recv: Node): boolean {
  const sym = ctx.symbolOf(recv);
  if (sym !== null) return !FRAMEWORK_MODULES.has(sym.module);
  const e = unwrapExpression(recv);
  const init = Node.isIdentifier(e) ? ctx.constInitOf(e) : undefined;
  const u = init === undefined ? undefined : unwrapExpression(init);
  if (u !== undefined && Node.isNewExpression(u)) {
    const callee = unwrapExpression(u.getExpression());
    return Node.isIdentifier(callee) && NON_ROUTER_GLOBALS.has(callee.getText()) && ctx.isGlobal(callee);
  }
  return false;
}

export const httpUnproven: PatternModule = {
  id: 'http-unproven',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: [],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    const framework = ctx.importsPackage('express') ? 'express' : ctx.importsPackage('fastify') ? 'fastify' : ctx.importsPackage(...KOA_ROUTER_MODULES) ? 'koa' : 'express';
    const scope = framework === 'fastify' ? 'plugin' : 'router';
    const verbItem = (line: number, method: string, path: string): void => {
      out.push(routeItem(ctx.file, { kind: framework, line, method, path: { kind: 'static', value: path }, scope, unprovenReceiver: true }));
    };
    for (const call of ctx.calls() as CallExpression[]) {
      if (ctx.claimed.has(call)) continue;
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const args = call.getArguments();
      const recv = callee.getExpression();
      if (ROUTE_VERBS.has(name)) {
        const inner = unwrapExpression(recv);
        if (Node.isCallExpression(inner)) {
          // x.route('/p').get(h)...: only the outermost verb of a chain reports, one item per verb.
          const innerCallee = inner.getExpression();
          if (Node.isPropertyAccessExpression(innerCallee) && innerCallee.getName() === 'route' && !Node.isPropertyAccessExpression(call.getParent())) {
            const routePath = literalPath(ctx, inner.getArguments()[0]);
            if (routePath !== null && !knownNonRouter(ctx, innerCallee.getExpression())) {
              let cur: CallExpression | undefined = call;
              while (cur !== undefined) {
                const c = cur.getExpression();
                if (!Node.isPropertyAccessExpression(c) || !ROUTE_VERBS.has(c.getName())) break;
                verbItem(ctx.nameLine(c), c.getName() === 'del' ? 'DELETE' : c.getName().toUpperCase(), routePath);
                const next = unwrapExpression(c.getExpression());
                cur = Node.isCallExpression(next) ? next : undefined;
              }
            }
          }
          continue;
        }
        const path = literalPath(ctx, args[0]);
        if (path === null || args.length < 2 || knownNonRouter(ctx, recv)) continue;
        verbItem(ctx.nameLine(callee), name === 'del' ? 'DELETE' : name.toUpperCase(), path);
        continue;
      }
      if (name === 'route' && args.length === 1) {
        const obj = ctx.objectOf(args[0]);
        if (obj === undefined || knownNonRouter(ctx, recv)) continue;
        const hapiPath = literalPath(ctx, ctx.prop(obj, 'path')?.value);
        const fastifyPath = literalPath(ctx, ctx.prop(obj, 'url')?.value);
        const path = fastifyPath ?? hapiPath;
        if (path === null) continue;
        const kind = fastifyPath !== null ? 'fastify' : 'hapi';
        const m = ctx.prop(obj, 'method')?.value;
        const arr = m === undefined ? undefined : ctx.arrayOf(m);
        const methodNodes = m === undefined ? [] : arr !== undefined ? arr.getElements() : [m];
        const methods = methodNodes.map((n) => (Node.isSpreadElement(n) ? null : ctx.strOf(n)));
        const dynamic = methods.length === 0 || methods.some((x) => x === null || !/^(\*|[A-Za-z]{2,10})$/.test(x));
        const scopeOf = kind === 'fastify' ? 'plugin' : 'server';
        const line = ctx.nameLine(callee);
        if (dynamic) out.push(routeItem(ctx.file, { kind, line, method: null, methodDynamic: true, path: { kind: 'static', value: path }, scope: scopeOf }));
        else for (const x of new Set(methods as string[])) out.push(routeItem(ctx.file, { kind, line, method: x === '*' ? 'ALL' : x.toUpperCase(), path: { kind: 'static', value: path }, scope: scopeOf, unprovenReceiver: true }));
      }
    }
    return out;
  },
};
