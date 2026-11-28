import { Node, type CallExpression, type ObjectLiteralExpression } from 'ts-morph';
import { routeItem, type PathRes } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Hapi routes (T41, SPEC phase 3 section 1.4).
 * Second-hand call shapes (SPEC 0.8): `Hapi.server(options)` / `new Hapi.Server(options)` (`@hapi/hapi` or `hapi`), then `<server>.route(routeObject | [routeObjects])`
 * with `method` (string or array, "*" is ALL) and `path`. The line of a route object inside an array is the line of its opening brace; of a single
 * object argument the line of the `route` token. Plugin `register(server)` functions cannot be proven (their routes are reported by http-unproven). Confirmed against nothing (offline).
 */
export const HAPI_MODULES = ['@hapi/hapi', 'hapi'];

function isHapiServer(ctx: FileCtx, expr: Node): boolean {
  const sym = ctx.symbolOf(expr);
  if (sym === null || !HAPI_MODULES.includes(sym.module)) return false;
  const shape = shapeOf(sym);
  return shape === '.server()' || shape === '.Server!' || shape === '.Server()' || shape === '.default.server()';
}

function methodsOf(ctx: FileCtx, value: Node | undefined): { methods: string[]; dynamic: boolean } {
  if (value === undefined) return { methods: [], dynamic: true };
  const arr = ctx.arrayOf(value);
  const nodes = arr !== undefined ? arr.getElements() : [value];
  const methods: string[] = [];
  let dynamic = nodes.length === 0;
  for (const n of nodes) {
    const s = Node.isSpreadElement(n) ? null : ctx.strOf(n);
    if (s === null || !/^(\*|[A-Za-z]{2,10})$/.test(s)) dynamic = true; else methods.push(s === '*' ? 'ALL' : s.toUpperCase());
  }
  return { methods: [...new Set(methods)].sort(), dynamic };
}

function routesOf(ctx: FileCtx, out: RawItem[], obj: ObjectLiteralExpression, line: number): void {
  const base = { kind: 'hapi', line, scope: 'server' } as const;
  if (ctx.hasSpread(obj)) { out.push(routeItem(ctx.file, { ...base, method: null, path: { kind: 'dynamic' }, spread: true })); return; }
  const path: PathRes = ctx.pathOf(ctx.prop(obj, 'path')?.value);
  const { methods, dynamic } = methodsOf(ctx, ctx.prop(obj, 'method')?.value);
  if (dynamic) out.push(routeItem(ctx.file, { ...base, method: null, methodDynamic: true, path }));
  for (const method of methods) out.push(routeItem(ctx.file, { ...base, method, path }));
}

export const httpHapi: PatternModule = {
  id: 'http-hapi',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: HAPI_MODULES,
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'route') continue;
      if (!isHapiServer(ctx, callee.getExpression())) continue;
      ctx.claimed.add(call);
      const arg = call.getArguments()[0];
      if (arg === undefined) continue;
      const routeLine = ctx.nameLine(callee);
      const e = unwrapExpression(arg);
      const arr = ctx.arrayOf(e);
      if (arr !== undefined) {
        for (const el of arr.getElements()) {
          const o = Node.isSpreadElement(el) ? undefined : ctx.objectOf(el);
          if (o === undefined) {
            out.push(routeItem(ctx.file, { kind: 'hapi', line: el.getStartLineNumber(), method: null, path: { kind: 'dynamic' }, scope: 'server', spread: Node.isSpreadElement(el) }));
          } else routesOf(ctx, out, o, o.getStartLineNumber());
        }
        continue;
      }
      const obj = ctx.objectOf(e);
      if (obj !== undefined) { routesOf(ctx, out, obj, routeLine); continue; }
      out.push(routeItem(ctx.file, { kind: 'hapi', line: routeLine, method: null, path: { kind: 'dynamic' }, scope: 'server' }));
    }
    return out;
  },
};
