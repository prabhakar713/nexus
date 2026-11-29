/**
 * Scoped Context & Retrieval Engine (Phase 8).
 *
 * Retrieves only the minimal relevant AST line window, exported symbols,
 * dependency edges, matching recipes, and knowledge entries within a strict
 * token budget — never sending an entire repository to an external LLM.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getRecipeCatalog } from '../recipes/catalog.js';
import { buildModuleSymbolGraph } from '../intelligence/module-graph.js';
import { MigrationKnowledgeEngine, type MigrationKnowledgeRecord } from './knowledge-engine.js';
import { wrapUntrustedSnippet } from './safety.js';

export interface ScopedContextBundle {
  schema: 1;
  file: string;
  line: number;
  scopedSnippet: string;
  exportedSymbols: string[];
  internalImports: string[];
  externalPackages: string[];
  matchingRecipes: string[];
  knowledgeEntries: MigrationKnowledgeRecord[];
  estimatedTokens: number;
  truncated: boolean;
}

export async function retrieveMigrationContext(
  dir: string,
  query: {
    file: string;
    line?: number;
    topic?: string;
    fromMajor?: number;
    toMajor?: number;
    maxTokens?: number;
  },
): Promise<ScopedContextBundle> {
  const absDir = path.resolve(dir);
  const absFile = path.resolve(absDir, query.file);
  const maxTokens = query.maxTokens ?? 1500;
  const maxChars = maxTokens * 4;

  let rawSnippet = '';
  if (existsSync(absFile)) {
    const lines = readFileSync(absFile, 'utf8').split('\n');
    const targetLine = query.line ?? 1;
    const start = Math.max(0, targetLine - 15);
    const end = Math.min(lines.length, targetLine + 15);
    rawSnippet = lines.slice(start, end).join('\n');
  }

  let truncated = false;
  if (rawSnippet.length > maxChars) {
    rawSnippet = rawSnippet.slice(0, maxChars);
    truncated = true;
  }

  const wrapped = wrapUntrustedSnippet(query.file, rawSnippet);
  const modGraph = await buildModuleSymbolGraph(absDir);
  const normRel = query.file.replace(/\\/g, '/');
  const modNode = modGraph.nodes[normRel];

  const catalog = getRecipeCatalog();
  const matchingRecipes = query.topic
    ? catalog.search(query.topic).map((r) => r.id)
    : [];

  const kb = new MigrationKnowledgeEngine();
  const knowledgeEntries = kb.query({
    fromMajor: query.fromMajor,
    toMajor: query.toMajor,
    topic: query.topic,
  }).slice(0, 5);

  const estimatedTokens = Math.ceil(wrapped.length / 4);

  return {
    schema: 1,
    file: normRel,
    line: query.line ?? 1,
    scopedSnippet: wrapped,
    exportedSymbols: modNode?.exports ?? [],
    internalImports: modNode?.internalImports ?? [],
    externalPackages: modNode?.externalPackages ?? [],
    matchingRecipes,
    knowledgeEntries,
    estimatedTokens,
    truncated,
  };
}
