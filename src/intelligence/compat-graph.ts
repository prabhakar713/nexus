/**
 * Indexed Compatibility Knowledge Graph (Phase 10 Stage B).
 *
 * Connects Node.js versions <-> built-in APIs <-> packages <-> frameworks <->
 * build/test tools <-> native addons <-> migration recipes using in-memory
 * inverted indices for O(1) lookup without requiring a separate graph DB.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';

export type GraphEntityKind =
  | 'node-version'
  | 'builtin-api'
  | 'package'
  | 'framework'
  | 'build-tool'
  | 'test-framework'
  | 'native-addon'
  | 'recipe';

export interface CompatibilityRelation {
  id: string;
  sourceKind: GraphEntityKind;
  sourceId: string;
  targetKind: GraphEntityKind;
  targetId: string;
  relation: 'deprecates' | 'removes' | 'requires-upgrade' | 'remediated-by' | 'incompatible-with' | 'rebuilds-on';
  fromMajor: number;
  toMajor: number;
  provenance: 'verified-fact' | 'inferred';
  explanation: string;
  recipeIds: string[];
}

export interface ImpactTrace {
  entityKind: GraphEntityKind;
  entityId: string;
  relations: CompatibilityRelation[];
  recommendedRecipes: string[];
}

export class CompatibilityKnowledgeGraph {
  private readonly relations = new Map<string, CompatibilityRelation>();
  private readonly bySource = new Map<string, CompatibilityRelation[]>();
  private readonly byTarget = new Map<string, CompatibilityRelation[]>();
  private readonly byMajor = new Map<number, CompatibilityRelation[]>();
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const raw = JSON.parse(readFileSync(this.storePath, 'utf8')) as CompatibilityRelation[];
      for (const rel of raw) this.indexRelation(rel);
    }
  }

  private indexRelation(rel: CompatibilityRelation): void {
    this.relations.set(rel.id, rel);
    const sKey = `${rel.sourceKind}:${rel.sourceId}`;
    const tKey = `${rel.targetKind}:${rel.targetId}`;
    this.bySource.set(sKey, [...(this.bySource.get(sKey) ?? []), rel]);
    this.byTarget.set(tKey, [...(this.byTarget.get(tKey) ?? []), rel]);
    for (let m = rel.fromMajor; m <= rel.toMajor; m++) {
      this.byMajor.set(m, [...(this.byMajor.get(m) ?? []), rel]);
    }
  }

  addRelation(rel: CompatibilityRelation): void {
    this.indexRelation(rel);
    if (this.storePath) {
      const abs = path.resolve(this.storePath);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeOutputAtomic(abs, Buffer.from(JSON.stringify([...this.relations.values()], null, 2) + '\n', 'utf8'));
    }
  }

  queryByTarget(kind: GraphEntityKind, id: string, fromMajor?: number, toMajor?: number): CompatibilityRelation[] {
    const list = this.byTarget.get(`${kind}:${id}`) ?? [];
    if (fromMajor === undefined || toMajor === undefined) return list;
    return list.filter((r) => r.toMajor > fromMajor && r.fromMajor <= toMajor);
  }

  queryByMajor(major: number): CompatibilityRelation[] {
    return this.byMajor.get(major) ?? [];
  }

  explainImpact(input: {
    fromMajor: number;
    toMajor: number;
    apis?: string[];
    packages?: string[];
    frameworks?: string[];
    nativeAddons?: string[];
  }): ImpactTrace[] {
    const traces: ImpactTrace[] = [];
    const check = (kind: GraphEntityKind, ids: string[] = []) => {
      for (const id of ids) {
        const hits = this.queryByTarget(kind, id, input.fromMajor, input.toMajor);
        if (hits.length > 0) {
          traces.push({
            entityKind: kind,
            entityId: id,
            relations: hits,
            recommendedRecipes: [...new Set(hits.flatMap((h) => h.recipeIds))],
          });
        }
      }
    };
    check('builtin-api', input.apis);
    check('package', input.packages);
    check('framework', input.frameworks);
    check('native-addon', input.nativeAddons);
    return traces;
  }

  size(): number {
    return this.relations.size;
  }
}

export function createDefaultCompatibilityGraph(): CompatibilityKnowledgeGraph {
  const g = new CompatibilityKnowledgeGraph();
  const seeds: CompatibilityRelation[] = [
    {
      id: 'rel-url-parse',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'builtin-api',
      targetId: 'url.parse',
      relation: 'deprecates',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Legacy url.parse (DEP0169) emits runtime deprecation in Node 24; migrate to WHATWG new URL().',
      recipeIds: ['nexus.url-parse'],
    },
    {
      id: 'rel-util-is-array',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'builtin-api',
      targetId: 'util.isArray',
      relation: 'deprecates',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'util.isArray is runtime-deprecated in Node 24 (DEP0044); replace with Array.isArray().',
      recipeIds: ['nexus.util-is-array'],
    },
    {
      id: 'rel-express-5',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'framework',
      targetId: 'express',
      relation: 'requires-upgrade',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Express 4 -> 5 removes app.del() and req.param() and requires Node >= 18.',
      recipeIds: ['nexus.express-5'],
    },
    {
      id: 'rel-native-addon',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'native-addon',
      targetId: 'node-gyp',
      relation: 'rebuilds-on',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'V8 ABI bump requires rebuilding native C++ addons (or migrating to N-API).',
      recipeIds: [],
    },
    {
      id: 'rel-slowbuffer',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'builtin-api',
      targetId: 'SlowBuffer',
      relation: 'deprecates',
      fromMajor: 16,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'SlowBuffer is runtime-deprecated in Node 24 (DEP0030); replace with Buffer.allocUnsafeSlow().',
      recipeIds: ['nexus.slowbuffer'],
    },
    {
      id: 'rel-fs-constants',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'builtin-api',
      targetId: 'fs.F_OK',
      relation: 'deprecates',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Top-level fs.F_OK/R_OK/W_OK/X_OK are deprecated in Node 24 (DEP0176); use fs.constants.*',
      recipeIds: ['nexus.fs-access-constants'],
    },
    {
      id: 'rel-process-assert',
      sourceKind: 'node-version',
      sourceId: 'node-23',
      targetKind: 'builtin-api',
      targetId: 'process.assert',
      relation: 'removes',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'process.assert removed in Node 23; use node:assert ok().',
      recipeIds: ['nexus.process-assert'],
    },
    {
      id: 'rel-import-assert',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'builtin-api',
      targetId: 'import-assert',
      relation: 'removes',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Import assertions (assert { type: "json" }) replaced by import attributes (with).',
      recipeIds: ['nexus.import-assertions-to-attributes'],
    },
    {
      id: 'rel-crypto-hash-ctor',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'builtin-api',
      targetId: 'crypto.Hash',
      relation: 'removes',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Calling crypto.Hash/Hmac/Cipher without new fails; use new crypto.Hash() or createHash().',
      recipeIds: ['nexus.crypto-hash-ctor'],
    },
    {
      id: 'rel-fastify-5',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'framework',
      targetId: 'fastify',
      relation: 'requires-upgrade',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Fastify 5 requires Node >= 20.',
      recipeIds: ['nexus.fastify-5'],
    },
    {
      id: 'rel-nestjs-11',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'framework',
      targetId: '@nestjs/core',
      relation: 'requires-upgrade',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'NestJS 11 requires Node >= 20 and updates HttpModule usage.',
      recipeIds: ['nexus.nestjs-upgrade'],
    },
    {
      id: 'rel-jest-30',
      sourceKind: 'node-version',
      sourceId: 'node-22',
      targetKind: 'test-framework',
      targetId: 'jest',
      relation: 'requires-upgrade',
      fromMajor: 18,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Jest 29/30 updates timer and mock APIs for modern Node.',
      recipeIds: ['nexus.jest-upgrade'],
    },
    {
      id: 'rel-prisma-openssl',
      sourceKind: 'node-version',
      sourceId: 'node-24',
      targetKind: 'package',
      targetId: '@prisma/client',
      relation: 'incompatible-with',
      fromMajor: 14,
      toMajor: 24,
      provenance: 'verified-fact',
      explanation: 'Prisma native engine binary targets must match OpenSSL 3 on Node 18-24.',
      recipeIds: [],
    },
  ];
  for (const s of seeds) g.addRelation(s);
  return g;
}
