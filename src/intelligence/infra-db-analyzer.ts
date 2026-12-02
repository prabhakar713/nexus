/**
 * Database, Cloud SDK (AWS/Elasticsearch/Mongo/Redis/PG) & Cross-File API Analyzer.
 */
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';

export interface InfraDbFinding {
  category: 'aws-sdk' | 'elasticsearch' | 'mongodb' | 'redis' | 'sql';
  severity: 'must-fix' | 'requires-testing' | 'recommended';
  file: string;
  line: number;
  title: string;
  recommendation: string;
}

export interface DiscoveredApiRoute {
  framework: 'express' | 'fastify' | 'koa' | 'nestjs';
  method: string;
  path: string;
  file: string;
  line: number;
  hasMiddleware: boolean;
}

export interface InfraDbAndApiReport {
  schema: 1;
  dir: string;
  clients: string[];
  routes: DiscoveredApiRoute[];
  duplicateRoutes: Array<{ method: string; path: string; locations: string[] }>;
  findings: InfraDbFinding[];
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'all']);

export async function analyzeDatabaseCloudAndApis(dir: string): Promise<InfraDbAndApiReport> {
  const absDir = path.resolve(dir);
  const files = await listSourceFiles(absDir);
  const project = newAnalysisProject();

  const clients = new Set<string>();
  const routes: DiscoveredApiRoute[] = [];
  const findings: InfraDbFinding[] = [];

  for (const rel of files) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const norm = rel.replace(/\\/g, '/');
    const sf = project.createSourceFile('/' + norm, read.text, { overwrite: true });

    try {
      const importedPkgs = new Set<string>();
      for (const imp of sf.getImportDeclarations()) {
        importedPkgs.add(imp.getModuleSpecifierValue());
      }
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const expr = call.getExpression();
        if (Node.isIdentifier(expr) && expr.getText() === 'require') {
          const arg = call.getArguments()[0];
          if (arg && Node.isStringLiteral(arg)) importedPkgs.add(arg.getLiteralText());
        }
      }

      for (const pkg of importedPkgs) {
        if (
          pkg === 'aws-sdk' ||
          pkg.startsWith('@aws-sdk/') ||
          pkg === '@elastic/elasticsearch' ||
          pkg === 'elasticsearch' ||
          pkg === '@opensearch-project/opensearch' ||
          pkg === 'mongodb' ||
          pkg === 'mongoose' ||
          pkg === 'redis' ||
          pkg === 'ioredis' ||
          pkg === 'pg' ||
          pkg === 'mysql' ||
          pkg === 'mysql2'
        ) {
          clients.add(pkg);
        }
      }

      if (importedPkgs.has('aws-sdk')) {
        findings.push({
          category: 'aws-sdk',
          severity: 'requires-testing',
          file: norm,
          line: 1,
          title: 'Legacy aws-sdk v2 detected',
          recommendation: 'Migrate aws-sdk v2 calls to modular @aws-sdk/client-* v3 packages (e.g. @aws-sdk/client-s3) for Node 24 support and smaller bundles.',
        });
      }
      if (importedPkgs.has('elasticsearch')) {
        findings.push({
          category: 'elasticsearch',
          severity: 'requires-testing',
          file: norm,
          line: 1,
          title: 'Deprecated legacy elasticsearch package detected',
          recommendation: 'Upgrade to @elastic/elasticsearch v8+ and replace top-level `body` request arguments with flat fields.',
        });
      }

      // Inspect AST calls for routes and deprecated client patterns
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const expr = call.getExpression();
        const line = call.getStartLineNumber();
        if (!Node.isPropertyAccessExpression(expr)) continue;
        const method = expr.getName().toLowerCase();

        // Route discovery across Express / Fastify / Koa routers
        if (HTTP_METHODS.has(method)) {
          const args = call.getArguments();
          const first = args[0];
          if (first && Node.isStringLiteral(first)) {
            const p = first.getLiteralText();
            if (p.startsWith('/') || p === '*') {
              const fw = importedPkgs.has('fastify')
                ? 'fastify'
                : importedPkgs.has('@koa/router') || importedPkgs.has('koa-router')
                  ? 'koa'
                  : 'express';
              routes.push({
                framework: fw,
                method: method.toUpperCase(),
                path: p,
                file: norm,
                line,
                hasMiddleware: args.length > 2,
              });
            }
          }
        }

        // Mongoose / MongoDB deprecated flags
        if (method === 'connect' && (importedPkgs.has('mongoose') || importedPkgs.has('mongodb'))) {
          const callText = call.getText();
          if (/useNewUrlParser|useUnifiedTopology/.test(callText)) {
            findings.push({
              category: 'mongodb',
              severity: 'recommended',
              file: norm,
              line,
              title: 'Deprecated MongoDB/Mongoose connection options (useNewUrlParser / useUnifiedTopology)',
              recommendation: 'Remove useNewUrlParser and useUnifiedTopology options; they are removed/no-op in MongoDB driver v5+ and Mongoose v7+.',
            });
          }
        }
      }

      // NestJS controller decorator route discovery
      for (const dec of sf.getDescendantsOfKind(SyntaxKind.Decorator)) {
        const name = dec.getName();
        if (['Get', 'Post', 'Put', 'Delete', 'Patch', 'All'].includes(name)) {
          const arg = dec.getArguments()[0];
          const routePath = arg && Node.isStringLiteral(arg) ? arg.getLiteralText() : '/';
          routes.push({
            framework: 'nestjs',
            method: name.toUpperCase(),
            path: routePath.startsWith('/') ? routePath : `/${routePath}`,
            file: norm,
            line: dec.getStartLineNumber(),
            hasMiddleware: false,
          });
        }
      }
    } finally {
      project.removeSourceFile(sf);
    }
  }

  const seenRoutes = new Map<string, string[]>();
  for (const r of routes) {
    const k = `${r.method} ${r.path}`;
    const locs = seenRoutes.get(k) ?? [];
    locs.push(`${r.file}:${r.line}`);
    seenRoutes.set(k, locs);
  }
  const duplicateRoutes = [...seenRoutes.entries()]
    .filter(([, locs]) => locs.length > 1)
    .map(([key, locations]) => {
      const sp = key.indexOf(' ');
      return { method: key.slice(0, sp), path: key.slice(sp + 1), locations };
    });

  return {
    schema: 1,
    dir: absDir,
    clients: [...clients].sort(),
    routes,
    duplicateRoutes,
    findings,
  };
}

export interface ApiInventoryComparison {
  schema: 1;
  staticInferred: true;
  runtimeVerified: false;
  missingEndpoints: DiscoveredApiRoute[];
  addedEndpoints: DiscoveredApiRoute[];
  changedMiddleware: Array<{ path: string; method: string; beforeHasMiddleware: boolean; afterHasMiddleware: boolean }>;
}

export function compareApiInventories(
  beforeRoutes: DiscoveredApiRoute[],
  afterRoutes: DiscoveredApiRoute[],
): ApiInventoryComparison {
  const beforeMap = new Map<string, DiscoveredApiRoute>();
  for (const r of beforeRoutes) beforeMap.set(`${r.method} ${r.path}`, r);
  const afterMap = new Map<string, DiscoveredApiRoute>();
  for (const r of afterRoutes) afterMap.set(`${r.method} ${r.path}`, r);

  const missingEndpoints: DiscoveredApiRoute[] = [];
  const changedMiddleware: ApiInventoryComparison['changedMiddleware'] = [];
  for (const [k, prev] of beforeMap) {
    const cur = afterMap.get(k);
    if (!cur) {
      missingEndpoints.push(prev);
    } else if (cur.hasMiddleware !== prev.hasMiddleware) {
      changedMiddleware.push({
        path: prev.path,
        method: prev.method,
        beforeHasMiddleware: prev.hasMiddleware,
        afterHasMiddleware: cur.hasMiddleware,
      });
    }
  }

  const addedEndpoints: DiscoveredApiRoute[] = [];
  for (const [k, cur] of afterMap) {
    if (!beforeMap.has(k)) addedEndpoints.push(cur);
  }

  return {
    schema: 1,
    staticInferred: true,
    runtimeVerified: false,
    missingEndpoints,
    addedEndpoints,
    changedMiddleware,
  };
}
