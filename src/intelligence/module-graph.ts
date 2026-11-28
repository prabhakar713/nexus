/**
 * Cross-File Internal Module & Symbol Graph (Prompt 11 Section 4).
 *
 * Resolves internal relative import/require edges across JS/TS/MJS/CJS files,
 * tracks exported public symbols, detects internal circular dependencies,
 * locates dynamic import()/require(expr) sites, and supports incremental updates.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';

export interface ModuleNode {
  file: string;
  exports: string[];
  internalImports: string[];
  externalPackages: string[];
  dynamicLoads: Array<{ line: number; kind: 'dynamic-import' | 'dynamic-require' }>;
}

export interface ModuleSymbolGraph {
  schema: 1;
  dir: string;
  nodes: Record<string, ModuleNode>;
  internalCycles: string[][];
}

function resolveRelativeTarget(dir: string, fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const baseDir = path.dirname(path.join(dir, fromFile));
  const rawTarget = path.resolve(baseDir, spec);
  const candidates = [
    rawTarget,
    `${rawTarget}.ts`,
    `${rawTarget}.tsx`,
    `${rawTarget}.js`,
    `${rawTarget}.mjs`,
    `${rawTarget}.cjs`,
    path.join(rawTarget, 'index.ts'),
    path.join(rawTarget, 'index.js'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) {
      return path.relative(dir, c).replace(/\\/g, '/');
    }
  }
  // Handle ESM .js -> .ts mapping
  if (spec.endsWith('.js')) {
    const tsCandidate = rawTarget.replace(/\.js$/, '.ts');
    if (existsSync(tsCandidate)) return path.relative(dir, tsCandidate).replace(/\\/g, '/');
  }
  return path.relative(dir, rawTarget).replace(/\\/g, '/');
}

function analyseOneFile(dir: string, relFile: string, text: string): ModuleNode {
  const project = newAnalysisProject();
  const sf = project.createSourceFile(relFile, text, { overwrite: true });

  const exports = new Set<string>();
  for (const [name] of sf.getExportedDeclarations()) exports.add(name);

  const internalImports = new Set<string>();
  const externalPackages = new Set<string>();
  const dynamicLoads: ModuleNode['dynamicLoads'] = [];

  const recordSpec = (spec: string) => {
    const rel = resolveRelativeTarget(dir, relFile, spec);
    if (rel !== null) internalImports.add(rel);
    else externalPackages.add(spec);
  };

  for (const imp of sf.getImportDeclarations()) {
    recordSpec(imp.getModuleSpecifierValue());
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (expr.getKind() === SyntaxKind.ImportKeyword) {
      const arg = call.getArguments()[0];
      if (arg && Node.isStringLiteral(arg)) recordSpec(arg.getLiteralText());
      else dynamicLoads.push({ line: call.getStartLineNumber(), kind: 'dynamic-import' });
      continue;
    }
    if (Node.isIdentifier(expr) && expr.getText() === 'require') {
      const arg = call.getArguments()[0];
      if (arg && Node.isStringLiteral(arg)) recordSpec(arg.getLiteralText());
      else dynamicLoads.push({ line: call.getStartLineNumber(), kind: 'dynamic-require' });
    }
  }

  return {
    file: relFile.replace(/\\/g, '/'),
    exports: [...exports].sort(),
    internalImports: [...internalImports].sort(),
    externalPackages: [...externalPackages].sort(),
    dynamicLoads,
  };
}

function computeCycles(nodes: Record<string, ModuleNode>): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const dfs = (u: string) => {
    state.set(u, 1);
    stack.push(u);
    for (const v of nodes[u]?.internalImports ?? []) {
      if (!nodes[v]) continue;
      const st = state.get(v) ?? 0;
      if (st === 1) {
        const idx = stack.indexOf(v);
        if (idx >= 0) cycles.push([...stack.slice(idx), v]);
      } else if (st === 0) {
        dfs(v);
      }
    }
    stack.pop();
    state.set(u, 2);
  };

  for (const f of Object.keys(nodes)) {
    if ((state.get(f) ?? 0) === 0) dfs(f);
  }
  return cycles;
}

export async function buildModuleSymbolGraph(dir: string): Promise<ModuleSymbolGraph> {
  const absDir = path.resolve(dir);
  const files = await listSourceFiles(absDir);
  const nodes: Record<string, ModuleNode> = {};

  for (const rel of files) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const norm = rel.replace(/\\/g, '/');
    nodes[norm] = analyseOneFile(absDir, norm, read.text);
  }

  return {
    schema: 1,
    dir: absDir,
    nodes,
    internalCycles: computeCycles(nodes),
  };
}

/** Incremental single-file update without re-parsing the entire repository. */
export function updateFileInGraph(graph: ModuleSymbolGraph, relFile: string, text: string): ModuleSymbolGraph {
  const norm = relFile.replace(/\\/g, '/');
  const nextNodes = {
    ...graph.nodes,
    [norm]: analyseOneFile(graph.dir, norm, text),
  };
  return {
    ...graph,
    nodes: nextNodes,
    internalCycles: computeCycles(nextNodes),
  };
}
