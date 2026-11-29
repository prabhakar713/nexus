/**
 * Privacy-Conscious Migration Failure Intelligence (Phase 18).
 *
 * Classifies sanitized diagnostic failures into canonical categories,
 * redacts any accidental secrets, links affected recipes, and generates
 * minimal sanitized regression fixture templates.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../core/egress.js';
import { writeOutputAtomic } from '../core/safe-write.js';

export type FailurePatternCategory =
  | 'incorrect-project-detection'
  | 'incorrect-dependency-analysis'
  | 'missing-breaking-change-rule'
  | 'incorrect-ast-transform'
  | 'framework-incompatibility'
  | 'typescript-compile-failure'
  | 'native-addon-failure'
  | 'package-install-failure'
  | 'build-failure'
  | 'runtime-regression'
  | 'rollback-failure'
  | 'config-mismatch';

export interface SanitizedFailureRecord {
  id: string;
  category: FailurePatternCategory;
  summary: string;
  recipeId?: string;
  kbId?: string;
  nodeMajor: number;
  recordedAt: string;
  regressionFixtureHint: string;
}

export function classifyFailureCategory(message: string): FailurePatternCategory {
  const m = message.toLowerCase();
  if (/native|node-gyp|abi|prebuild/.test(m)) return 'native-addon-failure';
  if (/tsc|typescript|ts\d{4}/.test(m)) return 'typescript-compile-failure';
  if (/rollback|manifest|sha-?256/.test(m)) return 'rollback-failure';
  if (/npm ci|eresolve|peer dep|lockfile/.test(m)) return 'package-install-failure';
  if (/express|fastify|nestjs|koa|next/.test(m)) return 'framework-incompatibility';
  if (/ast|transform|rewrite|syntax/.test(m)) return 'incorrect-ast-transform';
  if (/config|yaml|dockerfile|\.nvmrc/.test(m)) return 'config-mismatch';
  if (/build|bundle|webpack|vite/.test(m)) return 'build-failure';
  if (/detect|scan/.test(m)) return 'incorrect-project-detection';
  if (/dep|package/.test(m)) return 'incorrect-dependency-analysis';
  if (/missing|unsupported|is not a function/.test(m)) return 'missing-breaking-change-rule';
  return 'runtime-regression';
}

export class FailureIntelligenceStore {
  private readonly records: SanitizedFailureRecord[] = [];
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const raw = JSON.parse(readFileSync(this.storePath, 'utf8')) as SanitizedFailureRecord[];
      this.records.push(...raw);
    }
  }

  private persist(): void {
    if (!this.storePath) return;
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeOutputAtomic(abs, Buffer.from(JSON.stringify(this.records, null, 2) + '\n', 'utf8'));
  }

  recordFailure(input: {
    id: string;
    message: string;
    category?: FailurePatternCategory;
    recipeId?: string;
    kbId?: string;
    nodeMajor?: number;
  }): SanitizedFailureRecord {
    const cleanSummary = redactSecrets(input.message).slice(0, 500);
    const category = input.category ?? classifyFailureCategory(cleanSummary);
    const entry: SanitizedFailureRecord = {
      id: input.id,
      category,
      summary: cleanSummary,
      ...(input.recipeId ? { recipeId: input.recipeId } : {}),
      ...(input.kbId ? { kbId: input.kbId } : {}),
      nodeMajor: input.nodeMajor ?? 24,
      recordedAt: new Date().toISOString(),
      regressionFixtureHint: `test/regressions/${category}-${input.id}.test.ts`,
    };
    this.records.push(entry);
    this.persist();
    return entry;
  }

  list(): SanitizedFailureRecord[] {
    return [...this.records];
  }

  summarizeByCategory(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of this.records) {
      out[r.category] = (out[r.category] ?? 0) + 1;
    }
    return out;
  }
}
