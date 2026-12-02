import { Node, SyntaxKind, type CallExpression, type NewExpression } from 'ts-morph';
import { resolveIdentifier } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import { pkgOf, unwrapExpression, type FileCtx, type Sym } from '../context.js';
import { ENV_NAME } from '../literals.js';
import type { PatternModule, RawItem, UrlSource } from '../types.js';

/**
 * Datastore, cache and outbound HTTP clients, as NAMES only (T41, SPEC phase 3 section 1.4 and SL-5). Table driven.
 * An item is placed at the first construction or call site of a package in a file; a package imported but never used at a recognised site gives one
 * REVIEW `import-only` item at the import line. A package is recognised only through its import or require binding (binding.ts), never by text.
 * HTTP client destinations are NEVER emitted: only `urlSource` (literal, env, dynamic) and the env var name when the URL starts with `process.env.NAME`.
 * Second-hand package tables and call shapes (SPEC 0.8); confirmed against nothing (offline).
 */
type ClientCategory = 'datastore-client' | 'cache-client' | 'http-client';
interface ClientSpec { category: ClientCategory; kind: string; flavor?: string }

const TABLE = new Map<string, ClientSpec>([
  ['pg', { category: 'datastore-client', kind: 'pg', flavor: 'postgres' }],
  ['mysql', { category: 'datastore-client', kind: 'mysql', flavor: 'mysql' }],
  ['mysql2', { category: 'datastore-client', kind: 'mysql2', flavor: 'mysql' }],
  ['mongodb', { category: 'datastore-client', kind: 'mongodb', flavor: 'mongodb' }],
  ['mongoose', { category: 'datastore-client', kind: 'mongoose', flavor: 'mongodb' }],
  ['oracledb', { category: 'datastore-client', kind: 'oracledb', flavor: 'oracle' }],
  ['mssql', { category: 'datastore-client', kind: 'mssql', flavor: 'mssql' }],
  ['tedious', { category: 'datastore-client', kind: 'tedious', flavor: 'mssql' }],
  ['knex', { category: 'datastore-client', kind: 'knex', flavor: 'other' }],
  ['typeorm', { category: 'datastore-client', kind: 'typeorm', flavor: 'other' }],
  ['sequelize', { category: 'datastore-client', kind: 'sequelize', flavor: 'other' }],
  ['ibm_db', { category: 'datastore-client', kind: 'ibm_db', flavor: 'db2' }],
  ['@elastic/elasticsearch', { category: 'datastore-client', kind: 'elasticsearch', flavor: 'elasticsearch' }],
  ['elasticsearch', { category: 'datastore-client', kind: 'elasticsearch', flavor: 'elasticsearch' }],
  ['@opensearch-project/opensearch', { category: 'datastore-client', kind: 'opensearch', flavor: 'elasticsearch' }],
  ['aws-sdk', { category: 'http-client', kind: 'aws-sdk-v2' }],
  ['@aws-sdk/client-s3', { category: 'http-client', kind: 'aws-sdk-s3' }],
  ['@aws-sdk/client-sqs', { category: 'http-client', kind: 'aws-sdk-sqs' }],
  ['@aws-sdk/client-dynamodb', { category: 'datastore-client', kind: 'aws-sdk-dynamodb', flavor: 'dynamodb' }],
  ['redis', { category: 'cache-client', kind: 'redis', flavor: 'redis' }],
  ['ioredis', { category: 'cache-client', kind: 'ioredis', flavor: 'redis' }],
  ['memcached', { category: 'cache-client', kind: 'memcached', flavor: 'memcached' }],
  ['axios', { category: 'http-client', kind: 'axios' }],
  ['got', { category: 'http-client', kind: 'got' }],
  ['node-fetch', { category: 'http-client', kind: 'node-fetch' }],
  ['undici', { category: 'http-client', kind: 'undici' }],
  ['superagent', { category: 'http-client', kind: 'superagent' }],
  ['request', { category: 'http-client', kind: 'request' }],
  ['http', { category: 'http-client', kind: 'node-http' }],
  ['https', { category: 'http-client', kind: 'node-http' }],
]);
/** Modules that are not only clients: a call counts only when it is one of these members, and an import alone is never reported. */
const NODE_HTTP_MEMBERS = new Set(['request', 'get']);
const HTTP_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options']);
const CREATE_MEMBERS = new Set(['create', 'extend', 'Axios']);

export const CLIENT_PACKAGES: readonly string[] = [...TABLE.keys(), 'fetch'];

interface Site { pkg: string; spec: ClientSpec; node: CallExpression | NewExpression; sym: Sym | null }

function isProcessEnvAccess(ctx: FileCtx, node: Node): string | null {
  const e = unwrapExpression(node);
  const base = Node.isPropertyAccessExpression(e) ? e.getExpression() : Node.isElementAccessExpression(e) ? e.getExpression() : undefined;
  if (base === undefined) return null;
  const b = unwrapExpression(base);
  if (!(Node.isPropertyAccessExpression(b) && b.getName() === 'env')) return null;
  const proc = unwrapExpression(b.getExpression());
  if (!Node.isIdentifier(proc) || proc.getText() !== 'process' || resolveIdentifier(proc).kind !== 'global') return null;
  const name = Node.isPropertyAccessExpression(e) ? e.getName() : ctx.strOf((e as import('ts-morph').ElementAccessExpression).getArgumentExpression());
  return name !== null && ENV_NAME.test(name) ? name : null;
}

/** The leftmost operand of a `+` chain / template / `||` / `??`, following const identifiers. */
function leftmost(ctx: FileCtx, expr: Node, depth = 0): Node {
  const e = unwrapExpression(expr);
  if (depth > 6) return e;
  if (Node.isBinaryExpression(e)) {
    const op = e.getOperatorToken().getKind();
    if (op === SyntaxKind.PlusToken || op === SyntaxKind.BarBarToken || op === SyntaxKind.QuestionQuestionToken) return leftmost(ctx, e.getLeft(), depth + 1);
  }
  if (Node.isTemplateExpression(e)) {
    if (e.getHead().getLiteralText() !== '') return e.getHead();
    const first = e.getTemplateSpans()[0];
    return first === undefined ? e : leftmost(ctx, first.getExpression(), depth + 1);
  }
  if (Node.isIdentifier(e)) {
    const init = ctx.constInitOf(e);
    if (init !== undefined) return leftmost(ctx, init, depth + 1);
  }
  return e;
}

function envNameOfBinding(ctx: FileCtx, id: Node): string | null {
  void ctx;
  if (!Node.isIdentifier(id)) return null;
  const d = id.getSymbol()?.getDeclarations().find((x) => !x.getSourceFile().isDeclarationFile() && !Node.isIdentifier(x));
  if (d === undefined || !Node.isBindingElement(d)) return null;
  const pattern = d.getParent();
  const decl = pattern?.getParent();
  if (decl === undefined || !Node.isVariableDeclaration(decl)) return null;
  const init = decl.getInitializer();
  const u = init === undefined ? undefined : unwrapExpression(init);
  if (u === undefined || !Node.isPropertyAccessExpression(u) || u.getName() !== 'env') return null;
  const proc = unwrapExpression(u.getExpression());
  if (!Node.isIdentifier(proc) || proc.getText() !== 'process' || resolveIdentifier(proc).kind !== 'global') return null;
  const key = d.getPropertyNameNode()?.getText() ?? d.getNameNode().getText();
  return ENV_NAME.test(key) ? key : null;
}

function urlKind(ctx: FileCtx, expr: Node | undefined): { source: UrlSource; envVar: string | null } {
  if (expr === undefined) return { source: 'dynamic', envVar: null };
  const head = leftmost(ctx, expr);
  const envName = isProcessEnvAccess(ctx, head) ?? envNameOfBinding(ctx, head);
  if (envName !== null) return { source: 'env', envVar: envName };
  if (Node.isTemplateHead(head) || ctx.strOf(head) !== null) return { source: 'literal', envVar: null };
  return { source: 'dynamic', envVar: null };
}

function configOf(ctx: FileCtx, call: CallExpression | NewExpression): import('ts-morph').ObjectLiteralExpression[] {
  const out: import('ts-morph').ObjectLiteralExpression[] = [];
  for (const a of call.getArguments()) { const o = ctx.objectOf(a); if (o !== undefined) out.push(o); }
  return out;
}

function httpInfo(ctx: FileCtx, site: Site): { method: string | null; urlSource: UrlSource; envVar: string | null } {
  const call = site.node;
  const callee = unwrapExpression(call.getExpression());
  const member = Node.isPropertyAccessExpression(callee) ? callee.getName() : null;
  const args = call.getArguments();
  const configs = configOf(ctx, call);
  let method: string | null = null;
  if (member !== null && HTTP_METHODS.has(member)) method = member.toUpperCase();
  else {
    for (const c of configs) {
      const m = c.getProperties().length > 0 ? ctx.strOf(ctx.prop(c, 'method')?.value) : null;
      if (m !== null && /^[A-Za-z]{2,10}$/.test(m)) { method = m.toUpperCase(); break; }
    }
  }
  let urlExpr: Node | undefined;
  if (member !== null && CREATE_MEMBERS.has(member)) {
    const cfg = configs[0];
    urlExpr = cfg === undefined ? undefined : (ctx.prop(cfg, 'baseURL') ?? ctx.prop(cfg, 'prefixUrl') ?? ctx.prop(cfg, 'url'))?.value;
  } else if (site.sym === null && args[0] === undefined) urlExpr = undefined;
  else {
    const first = args[0];
    const firstObj = first === undefined ? undefined : ctx.objectOf(first);
    if (firstObj !== undefined) urlExpr = (ctx.prop(firstObj, 'url') ?? ctx.prop(firstObj, 'baseURL') ?? ctx.prop(firstObj, 'uri') ?? ctx.prop(firstObj, 'href') ?? ctx.prop(firstObj, 'hostname') ?? ctx.prop(firstObj, 'host'))?.value;
    else urlExpr = first;
  }
  const u = urlKind(ctx, urlExpr);
  return { method, urlSource: u.source, envVar: u.envVar };
}

export const clients: PatternModule = {
  id: 'clients',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: [...TABLE.keys()],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    const sites: Site[] = [];
    const nodes: Array<CallExpression | NewExpression> = [...ctx.calls(), ...ctx.all<NewExpression>(SyntaxKind.NewExpression)];
    for (const node of nodes) {
      const calleeNode = node.getExpression();
      const callee = unwrapExpression(calleeNode);
      if (Node.isCallExpression(node) && Node.isIdentifier(callee) && callee.getText() === 'fetch' && ctx.isGlobal(callee, 'fetch')) {
        sites.push({ pkg: 'fetch', spec: { category: 'http-client', kind: 'fetch' }, node, sym: null });
        continue;
      }
      const sym = ctx.symbolOf(calleeNode);
      if (sym === null) continue;
      const pkg = pkgOf(sym.module);
      const spec = TABLE.get(pkg);
      if (spec === undefined) continue;
      if (spec.kind === 'node-http') {
        const s = sym.steps;
        const only = s.length === 1 && s[0]!.t === 'prop' && NODE_HTTP_MEMBERS.has(s[0]!.name);
        if (!only) continue;
      }
      sites.push({ pkg, spec, node, sym });
    }
    sites.sort((a, b) => a.node.getStart() - b.node.getStart());
    const seen = new Set<string>();
    for (const site of sites) {
      const key = `${site.spec.category}:${site.pkg}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const callee = unwrapExpression(site.node.getExpression());
      const line = Node.isPropertyAccessExpression(callee) ? callee.getNameNode().getStartLineNumber() : site.node.getStartLineNumber();
      if (site.spec.category === 'http-client') {
        const info = httpInfo(ctx, site);
        out.push(makeItem('http-client', site.spec.kind, ctx.file, line, { package: site.pkg, method: info.method, urlSource: info.urlSource, envVar: info.envVar }));
      } else if (site.spec.category === 'datastore-client') {
        out.push(makeItem('datastore-client', site.spec.kind, ctx.file, line, { package: site.pkg, flavor: site.spec.flavor! }));
      } else {
        out.push(makeItem('cache-client', site.spec.kind, ctx.file, line, { package: site.pkg, flavor: site.spec.flavor! }));
      }
    }
    // Imported but never used at a recognised site.
    const importedSeen = new Set<string>();
    for (const imp of ctx.imports()) {
      const spec = TABLE.get(imp.pkg);
      if (spec === undefined || spec.kind === 'node-http' || importedSeen.has(imp.pkg)) continue;
      importedSeen.add(imp.pkg);
      if (seen.has(`${spec.category}:${imp.pkg}`)) continue;
      const opts = { confidence: 'REVIEW', reason: 'import-only' } as const;
      if (spec.category === 'http-client') out.push(makeItem('http-client', spec.kind, ctx.file, imp.line, { package: imp.pkg, method: null, urlSource: 'dynamic', envVar: null }, opts));
      else if (spec.category === 'datastore-client') out.push(makeItem('datastore-client', spec.kind, ctx.file, imp.line, { package: imp.pkg, flavor: spec.flavor! }, opts));
      else out.push(makeItem('cache-client', spec.kind, ctx.file, imp.line, { package: imp.pkg, flavor: spec.flavor! }, opts));
    }
    return out;
  },
};
