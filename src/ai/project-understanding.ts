/**
 * Intelligent Project Understanding Engine (Phase 2).
 *
 * Uses AST analysis (`ts-morph` + `buildModuleSymbolGraph`) and deterministic
 * static analysis (`scanProject`, `detectFrameworksAndTooling`, `buildDependencyGraph`)
 * to map:
 *   - Application entry points
 *   - Module & internal import relationships
 *   - External dependencies & frameworks
 *   - Middleware & API routes
 *   - Database & auth integrations
 *   - Build & deployment surfaces
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';
import { buildModuleSymbolGraph, type ModuleSymbolGraph } from '../intelligence/module-graph.js';
import { scanProject, type ScanReport } from '../scanner/index.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { detectFrameworksAndTooling, type FrameworksReport } from '../deps/frameworks.js';
import { evaluateBankingProfile } from '../deps/banking-profile.js';

export interface RouteEndpoint {
  file: string;
  line: number;
  method: string;
  path: string;
}

export interface MiddlewareSite {
  file: string;
  line: number;
  expression: string;
}

export interface ProjectUnderstandingGraph {
  schema: 1;
  dir: string;
  entryPoints: string[];
  moduleGraph: ModuleSymbolGraph;
  frameworks: FrameworksReport;
  routes: RouteEndpoint[];
  middleware: MiddlewareSite[];
  databaseIntegrations: string[];
  authIntegrations: string[];
  buildAndDeploySurfaces: string[];
  scan: ScanReport;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all']);

export async function understandProject(dir: string): Promise<ProjectUnderstandingGraph> {
  const absDir = path.resolve(dir);
  const [scan, moduleGraph] = await Promise.all([
    scanProject(absDir),
    buildModuleSymbolGraph(absDir),
  ]);
  const depGraph = buildDependencyGraph(absDir);
  const frameworks = await detectFrameworksAndTooling(absDir, null, 24, depGraph);
  const banking = evaluateBankingProfile(depGraph);

  const entryPoints: string[] = [];
  const pkgPath = path.join(absDir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { main?: string; module?: string; bin?: string | Record<string, string> };
      if (typeof pkg.main === 'string') entryPoints.push(pkg.main);
      if (typeof pkg.module === 'string') entryPoints.push(pkg.module);
      if (typeof pkg.bin === 'string') entryPoints.push(pkg.bin);
      else if (pkg.bin && typeof pkg.bin === 'object') entryPoints.push(...Object.values(pkg.bin));
    } catch {
      // ignore malformed package.json
    }
  }
  for (const cand of ['src/index.ts', 'src/index.js', 'src/server.ts', 'src/app.ts', 'index.js', 'server.js']) {
    if (existsSync(path.join(absDir, cand)) && !entryPoints.includes(cand)) {
      entryPoints.push(cand);
    }
  }

  const routes: RouteEndpoint[] = [];
  const middleware: MiddlewareSite[] = [];
  const files = await listSourceFiles(absDir);
  const project = newAnalysisProject();

  for (const rel of files) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const sf = project.createSourceFile('/' + rel.replace(/\\/g, '/'), read.text, { overwrite: true });
    try {
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        if (!Node.isPropertyAccessExpression(callee)) continue;
        const prop = callee.getName();
        const objText = callee.getExpression().getText();
        const args = call.getArguments();

        if (HTTP_METHODS.has(prop) && args.length >= 2 && Node.isStringLiteral(args[0]!)) {
          routes.push({
            file: rel,
            line: call.getStartLineNumber(),
            method: prop.toUpperCase(),
            path: args[0]!.getLiteralText(),
          });
        } else if (prop === 'use' && /(?:app|router|server|fastify)/i.test(objText) && args.length >= 1) {
          middleware.push({
            file: rel,
            line: call.getStartLineNumber(),
            expression: args[0]!.getText().slice(0, 80),
          });
        }
      }
    } finally {
      project.removeSourceFile(sf);
    }
  }

  const databaseIntegrations = banking.hits.filter((h) => h.domain === 'database').map((h) => h.packageName);
  const authIntegrations = banking.hits.filter((h) => h.domain === 'auth').map((h) => h.packageName);
  const buildAndDeploySurfaces = [
    ...scan.ci.map((c) => c.file),
    ...scan.processManagers.map((p) => p.file),
    ...scan.nodeVersions.filter((n) => n.kind === 'dockerfile' || n.kind === 'compose' || n.kind === 'k8s').map((n) => n.file),
  ];

  return {
    schema: 1,
    dir: absDir,
    entryPoints: [...new Set(entryPoints)],
    moduleGraph,
    frameworks,
    routes,
    middleware,
    databaseIntegrations,
    authIntegrations,
    buildAndDeploySurfaces: [...new Set(buildAndDeploySurfaces)],
    scan,
  };
}
