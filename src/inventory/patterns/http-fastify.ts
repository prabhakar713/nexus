import { Node, SyntaxKind, type CallExpression } from 'ts-morph';
import { routeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import { joinPath } from '../literals.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Fastify routes (T41, SPEC phase 3 section 1.4 and 1.6).
 * Second-hand call shapes (SPEC 0.8): `Fastify()` / `fastify()` (default import or require of `fastify`), shorthand `<instance>.<verb>(url, [options], handler)`,
 * `<instance>.route({ method, url, handler })` with a method string or array, and `<instance>.register(plugin, { prefix })` where the plugin is an inline function
 * or a function bound in the same file (its first parameter is then provably the plugin instance, with the prefixes of nested registers joined).
 * A plugin from another file cannot be proven: its routes are reported by http-unproven. Confirmed against nothing (offline).
 */
const FASTIFY_VERBS = new Map<string, string>([
  ['get', 'GET'], ['post', 'POST'], ['put', 'PUT'], ['delete', 'DELETE'], ['patch', 'PATCH'], ['head', 'HEAD'], ['options', 'OPTIONS'], ['all', 'ALL'],
]);

interface Instance { scope: 'app' | 'plugin'; prefix: string | null; prefixDynamic: boolean }

function isFastifyRoot(ctx: FileCtx, expr: Node): boolean {
  const sym = ctx.symbolOf(expr);
  if (sym === null || sym.module !== 'fastify') return false;
  const shape = shapeOf(sym);
  return shape === '()' || shape === '.fastify()' || shape === '.default()';
}

/** The register call whose plugin function owns this parameter, or null. */
function registerCallOf(ctx: FileCtx, fn: Node): CallExpression | null {
  const direct = fn.getParent();
  if (direct !== undefined && Node.isCallExpression(direct) && direct.getArguments()[0] === fn) {
    const c = direct.getExpression();
    if (Node.isPropertyAccessExpression(c) && c.getName() === 'register') return direct;
  }
  // A function bound to a name in this file and registered by name.
  const name = Node.isFunctionDeclaration(fn) ? fn.getName() : Node.isVariableDeclaration(fn.getParent()) ? (fn.getParent() as import('ts-morph').VariableDeclaration).getName() : undefined;
  if (name === undefined) return null;
  const found: CallExpression[] = [];
  for (const c of ctx.calls()) {
    const callee = c.getExpression();
    const arg0 = c.getArguments()[0];
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'register' && arg0 !== undefined && Node.isIdentifier(unwrapExpression(arg0)) && ctx.functionOf(arg0) === fn) found.push(c);
  }
  return found.length === 1 ? found[0]! : null;
}

function instanceOf(ctx: FileCtx, expr: Node, depth = 0): Instance | null {
  if (depth > 6) return null;
  if (isFastifyRoot(ctx, expr)) return { scope: 'app', prefix: null, prefixDynamic: false };
  const e = unwrapExpression(expr);
  if (!Node.isIdentifier(e)) return null;
  const decl = e.getSymbol()?.getDeclarations().find((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d));
  if (decl === undefined || !Node.isParameterDeclaration(decl)) return null;
  const fn = decl.getParent();
  if (fn === undefined || fn.getKind() === SyntaxKind.SourceFile) return null;
  const params = (fn as import('ts-morph').FunctionLikeDeclaration).getParameters?.();
  if (params === undefined || params[0] !== decl) return null; // only the first parameter of a plugin is the instance
  const reg = registerCallOf(ctx, fn);
  if (reg === null) return null;
  const regCallee = reg.getExpression();
  if (!Node.isPropertyAccessExpression(regCallee)) return null;
  const parent = instanceOf(ctx, regCallee.getExpression(), depth + 1);
  if (parent === null) return null;
  const opts = reg.getArguments()[1];
  let own: string | null = null;
  let dynamic = false;
  if (opts !== undefined) {
    const obj = ctx.objectOf(opts);
    if (obj === undefined) dynamic = true;
    else {
      if (ctx.hasSpread(obj)) dynamic = true;
      const p = ctx.prop(obj, 'prefix');
      if (p !== undefined) { const s = ctx.strOf(p.value); if (s === null) dynamic = true; else own = s; }
    }
  }
  const prefix = own === null ? parent.prefix : joinPath(parent.prefix, own);
  return { scope: 'plugin', prefix, prefixDynamic: parent.prefixDynamic || dynamic };
}

function methodsOf(ctx: FileCtx, value: Node | undefined): { methods: string[]; dynamic: boolean } {
  if (value === undefined) return { methods: [], dynamic: true };
  const arr = ctx.arrayOf(value);
  const nodes = arr !== undefined ? arr.getElements() : [value];
  const methods: string[] = [];
  let dynamic = false;
  for (const n of nodes) {
    const s = Node.isSpreadElement(n) ? null : ctx.strOf(n);
    if (s === null || !/^[A-Za-z]{2,10}$/.test(s)) dynamic = true; else methods.push(s.toUpperCase());
  }
  if (nodes.length === 0) dynamic = true;
  return { methods: [...new Set(methods)].sort(), dynamic };
}

export const httpFastify: PatternModule = {
  id: 'http-fastify',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['fastify'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const verb = FASTIFY_VERBS.get(name);
      if (verb === undefined && name !== 'route') continue;
      const inst = instanceOf(ctx, callee.getExpression());
      if (inst === null) continue;
      ctx.claimed.add(call);
      const args = call.getArguments();
      const line = ctx.nameLine(callee);
      const base = { kind: 'fastify', line, scope: inst.scope, prefix: inst.prefix, prefixDynamic: inst.prefixDynamic } as const;
      if (verb !== undefined) {
        const first = args[0];
        if (args.length < 2 || first === undefined) continue;
        if (Node.isSpreadElement(first)) { out.push(routeItem(ctx.file, { ...base, method: verb, path: { kind: 'dynamic' }, spread: true })); continue; }
        for (const path of ctx.pathsOf(first)) out.push(routeItem(ctx.file, { ...base, method: verb, path }));
        continue;
      }
      // route({ method, url, handler })
      const arg = args[0];
      if (arg === undefined) continue;
      const obj = ctx.objectOf(arg);
      if (obj === undefined) { out.push(routeItem(ctx.file, { ...base, method: null, methodDynamic: true, path: { kind: 'dynamic' } })); continue; }
      if (ctx.hasSpread(obj)) { out.push(routeItem(ctx.file, { ...base, method: null, path: { kind: 'dynamic' }, spread: true })); continue; }
      const urlProp = ctx.prop(obj, 'url') ?? ctx.prop(obj, 'path');
      const methodProp = ctx.prop(obj, 'method');
      const { methods, dynamic } = methodsOf(ctx, methodProp?.value);
      for (const path of ctx.pathsOf(urlProp?.value)) {
        if (dynamic || methods.length === 0) out.push(routeItem(ctx.file, { ...base, method: null, methodDynamic: true, path }));
        for (const method of methods) out.push(routeItem(ctx.file, { ...base, method, path }));
      }
    }
    return out;
  },
};
