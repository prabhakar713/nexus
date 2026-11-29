/**
 * RecipeCatalog — structured taxonomy, metadata enrichment, search, explainability,
 * and composite recipe definitions layered over `allRecipeMetas()`.
 *
 * No recipe execution logic is duplicated here.
 */

import { allRecipeMetas, optInRecipeMetas, selectRecipesForTransition, type RecipeListing } from './all.js';

export type RecipeCategory =
  | 'runtime'
  | 'core-api'
  | 'js-ts'
  | 'dependency'
  | 'framework'
  | 'config'
  | 'composite';

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  category: RecipeCategory;
  kind: 'code' | 'config' | 'composite';
  appliesTo: number;
  targetMajor: number;
  risk: 'low' | 'medium' | 'high';
  bankingSensitive: boolean;
  moduleOrFramework: string;
  detectRuleIds: string[];
  docsUrl: string;
  limitations: string[];
  children?: string[];
  outputFloor?: string;
}

export interface CompositeRecipeDef {
  id: string;
  name: string;
  description: string;
  appliesTo: number;
  targetMajor: number;
  risk: 'low' | 'medium' | 'high';
  bankingSensitive: boolean;
  moduleOrFramework: string;
  children: string[];
  docsUrl: string;
  limitations: string[];
}

export const COMPOSITE_RECIPES: CompositeRecipeDef[] = [
  {
    id: 'nexus.composite.node18-to-24',
    name: 'Node.js 18 → 24 Standard Migration',
    description: 'Composite recipe selecting all verified Node 18 → 24 code and configuration recipes.',
    appliesTo: 18,
    targetMajor: 24,
    risk: 'medium',
    bankingSensitive: true,
    moduleOrFramework: 'node-runtime',
    children: [], // dynamically resolved via selectRecipesForTransition(18, 24) when empty
    docsUrl: 'https://nodejs.org/en/blog/release/v24.0.0',
    limitations: ['Excludes REVIEW-only or banking-sensitive manual interventions.'],
  },
  {
    id: 'nexus.composite.node14-to-24',
    name: 'Node.js 14 → 24 Full Estate Migration',
    description: 'Composite recipe selecting all verified Node 14 → 24 code and configuration recipes across all intermediate hops.',
    appliesTo: 14,
    targetMajor: 24,
    risk: 'medium',
    bankingSensitive: true,
    moduleOrFramework: 'node-runtime',
    children: [], // dynamically resolved via selectRecipesForTransition(14, 24)
    docsUrl: 'https://nodejs.org/en/blog/release/v24.0.0',
    limitations: ['Native dependencies and OpenSSL 3 legacy provider usages require manual verification.'],
  },
  {
    id: 'nexus.composite.express-5-stack',
    name: 'Express 4 → 5 + Node 24 Stack',
    description: 'Combines Express 5 API codemods with Node 24 engines.node alignment.',
    appliesTo: 24,
    targetMajor: 24,
    risk: 'low',
    bankingSensitive: false,
    moduleOrFramework: 'express',
    children: ['nexus.express-5', 'nexus.cfg.engines-node'],
    docsUrl: 'https://expressjs.com/en/guide/migrating-5.html',
    limitations: ['Wildcard "*" routes and res.redirect("back") are flagged REVIEW for manual update.'],
  },
  {
    id: 'nexus.composite.fastify-5-stack',
    name: 'Fastify 4 → 5 + Node 24 Stack',
    description: 'Combines Fastify 5 API codemods with Node 24 engines.node alignment.',
    appliesTo: 22,
    targetMajor: 24,
    risk: 'low',
    bankingSensitive: false,
    moduleOrFramework: 'fastify',
    children: ['nexus.fastify-5', 'nexus.cfg.engines-node'],
    docsUrl: 'https://fastify.dev/docs/latest/Guides/Migration-Guide-V5/',
    limitations: ['reply.sent = true mutations are flagged REVIEW for manual reply.hijack() migration.'],
  },
];

interface TaxonomyMeta {
  category: RecipeCategory;
  moduleOrFramework: string;
  detectRuleIds: string[];
  docsUrl: string;
  limitations: string[];
}

const TAXONOMY_MAP: Record<string, TaxonomyMeta> = {
  'nexus.util-is-array': {
    category: 'core-api', moduleOrFramework: 'util', detectRuleIds: ['NX-R009'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0044-utilisarray',
    limitations: ['Destructured require and util["isArray"] stay REVIEW.'],
  },
  'nexus.import-assertions-to-attributes': {
    category: 'js-ts', moduleOrFramework: 'esm', detectRuleIds: ['NX-R058'],
    docsUrl: 'https://nodejs.org/api/esm.html#import-attributes',
    limitations: ['Requires Node >= 18.20 / TS >= 5.3; otherwise downgraded to REVIEW.'],
  },
  'nexus.fs-access-constants': {
    category: 'core-api', moduleOrFramework: 'fs', detectRuleIds: ['NX-R005'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0176-fsf_ok-fsr_ok-fsw_ok-fsx_ok',
    limitations: ['Named imports without a namespace binding stay REVIEW.'],
  },
  'nexus.util-extend': {
    category: 'core-api', moduleOrFramework: 'util', detectRuleIds: ['NX-R007'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0060-util_extend',
    limitations: ['Only 2-arg calls with a single-property object literal are SAFE.'],
  },
  'nexus.slowbuffer': {
    category: 'core-api', moduleOrFramework: 'buffer', detectRuleIds: ['NX-R004'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0030-slowbuffer',
    limitations: ['Files declaring a local Buffer symbol stay REVIEW.'],
  },
  'nexus.util-is-buffer': {
    category: 'core-api', moduleOrFramework: 'util', detectRuleIds: ['NX-R016'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0049-utilisbuffer',
    limitations: ['Files declaring a local Buffer symbol stay REVIEW.'],
  },
  'nexus.util-is-typeof': {
    category: 'core-api', moduleOrFramework: 'util', detectRuleIds: ['NX-R016'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0045-to-dep0058',
    limitations: ['isDate, isError, and isRegExp remain REVIEW.'],
  },
  'nexus.express-5': {
    category: 'framework', moduleOrFramework: 'express', detectRuleIds: [],
    docsUrl: 'https://expressjs.com/en/guide/migrating-5.html',
    limitations: ['res.redirect("back") and "*" wildcards are flagged REVIEW.'],
  },
  'nexus.fastify-5': {
    category: 'framework', moduleOrFramework: 'fastify', detectRuleIds: [],
    docsUrl: 'https://fastify.dev/docs/latest/Guides/Migration-Guide-V5/',
    limitations: ['reply.sent mutations are flagged REVIEW for reply.hijack().'],
  },
  'nexus.jest-upgrade': {
    category: 'framework', moduleOrFramework: 'jest', detectRuleIds: [],
    docsUrl: 'https://jestjs.io/docs/upgrading-to-jest29',
    limitations: ['Locally shadowed jest/expect identifiers are left untouched.'],
  },
  'nexus.nestjs-upgrade': {
    category: 'framework', moduleOrFramework: '@nestjs/core', detectRuleIds: [],
    docsUrl: 'https://docs.nestjs.com/migration-guide',
    limitations: ['Flags NestJS 10->11 migration sites as REVIEW for manual verification.'],
  },
  'nexus.process-assert': {
    category: 'core-api', moduleOrFramework: 'process', detectRuleIds: ['NX-R006'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0100-processassert',
    limitations: ['Requires an existing assert/node:assert binding; otherwise flagged REVIEW.'],
  },
  'nexus.url-parse': {
    category: 'core-api', moduleOrFramework: 'url', detectRuleIds: ['NX-R003'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0169-urlparse',
    limitations: ['Only 1-arg absolute http(s):// literals are SAFE; dynamic inputs stay REVIEW.'],
  },
  'nexus.buffer-ctor-literal': {
    category: 'core-api', moduleOrFramework: 'buffer', detectRuleIds: ['NX-R012'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0005-buffer-constructor',
    limitations: ['Variable arguments require --type-aware with string type proof.'],
  },
  'nexus.fs-truncate-fd': {
    category: 'core-api', moduleOrFramework: 'fs', detectRuleIds: ['NX-R018'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0182-fs-truncate-fd',
    limitations: ['Variable fd arguments require --type-aware with number type proof.'],
  },
  'nexus.dirent-path': {
    category: 'core-api', moduleOrFramework: 'fs', detectRuleIds: ['NX-R017'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0178-direntpath',
    limitations: ['Requires fs.Dirent binding provenance.'],
  },
  'nexus.dns-lookup-numeric-family': {
    category: 'core-api', moduleOrFramework: 'dns', detectRuleIds: ['NX-R032'],
    docsUrl: 'https://nodejs.org/api/dns.html#dnslookuphostname-options-callback',
    limitations: ['Dynamic options objects stay REVIEW.'],
  },
  'nexus.create-require-from-path': {
    category: 'core-api', moduleOrFramework: 'module', detectRuleIds: ['NX-R021'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0130-modulecreaterequirefrompath',
    limitations: ['Only direct module.createRequireFromPath calls are rewritten.'],
  },
  'nexus.util-is-types': {
    category: 'core-api', moduleOrFramework: 'util', detectRuleIds: ['NX-R016'],
    docsUrl: 'https://nodejs.org/api/util.html#utiltypes',
    limitations: ['Requires util.types support on target runtime.'],
  },
  'nexus.add-new-to-node-classes': {
    category: 'runtime', moduleOrFramework: 'node-classes', detectRuleIds: ['NX-R031'],
    docsUrl: 'https://nodejs.org/api/deprecations.html',
    limitations: ['Applies to zlib/repl classes requiring new in Node 24.'],
  },
  'nexus.crypto-hash-ctor': {
    category: 'core-api', moduleOrFramework: 'crypto', detectRuleIds: ['NX-R030'],
    docsUrl: 'https://nodejs.org/api/deprecations.html',
    limitations: ['Applies only to direct crypto.Hash/Hmac calls without new.'],
  },
  'nexus.rsa-pss-options': {
    category: 'core-api', moduleOrFramework: 'crypto', detectRuleIds: ['NX-R040'],
    docsUrl: 'https://nodejs.org/api/crypto.html',
    limitations: ['Dynamic keygen options stay REVIEW.'],
  },
  'nexus.process-mainmodule': {
    category: 'runtime', moduleOrFramework: 'process', detectRuleIds: ['NX-R034'],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0138-processmainmodule',
    limitations: ['CommonJS entry check replacement only.'],
  },
  'nexus.sys-to-util': {
    category: 'core-api', moduleOrFramework: 'sys', detectRuleIds: [],
    docsUrl: 'https://nodejs.org/api/deprecations.html#dep0025-sys',
    limitations: ['Rewrites require("sys") / import "sys" to "util".'],
  },
};

function toCatalogEntry(m: RecipeListing): CatalogEntry {
  const tax = TAXONOMY_MAP[m.id];
  const defaultCategory: RecipeCategory = m.kind === 'config' ? 'config' : 'core-api';
  const shortName = m.id.replace(/^nexus\.(cfg\.)?/, '').replace(/-/g, ' ');
  return {
    id: m.id,
    name: shortName,
    description: m.description,
    category: tax?.category ?? defaultCategory,
    kind: m.kind,
    appliesTo: m.appliesTo,
    targetMajor: 24,
    risk: m.risk,
    bankingSensitive: m.bankingSensitive,
    moduleOrFramework: tax?.moduleOrFramework ?? (m.kind === 'config' ? 'config' : 'node'),
    detectRuleIds: tax?.detectRuleIds ?? [],
    docsUrl: tax?.docsUrl ?? 'https://nodejs.org/en/docs/',
    limitations: tax?.limitations ?? ['See recipe description for preconditions and REVIEW cases.'],
    ...(m.outputFloor ? { outputFloor: m.outputFloor } : {}),
  };
}

export class RecipeCatalog {
  private readonly entries: CatalogEntry[];

  constructor() {
    const base = allRecipeMetas().map(toCatalogEntry);
    const composites: CatalogEntry[] = COMPOSITE_RECIPES.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      category: 'composite',
      kind: 'composite',
      appliesTo: c.appliesTo,
      targetMajor: c.targetMajor,
      risk: c.risk,
      bankingSensitive: c.bankingSensitive,
      moduleOrFramework: c.moduleOrFramework,
      detectRuleIds: [],
      docsUrl: c.docsUrl,
      limitations: c.limitations,
      children: this.resolveCompositeChildren(c),
    }));
    this.entries = [...base, ...composites];
  }

  private resolveCompositeChildren(c: CompositeRecipeDef): string[] {
    if (c.children.length > 0) return c.children;
    return selectRecipesForTransition(c.appliesTo, c.targetMajor, { includeConfig: true }).map((r) => r.id);
  }

  list(category?: RecipeCategory): CatalogEntry[] {
    if (!category) return this.entries;
    return this.entries.filter((e) => e.category === category);
  }

  search(query: string, category?: RecipeCategory): CatalogEntry[] {
    const q = query.trim().toLowerCase();
    return this.list(category).filter((e) =>
      !q ||
      e.id.toLowerCase().includes(q) ||
      e.name.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.moduleOrFramework.toLowerCase().includes(q) ||
      e.detectRuleIds.some((d) => d.toLowerCase().includes(q)),
    );
  }

  explain(id: string): CatalogEntry | undefined {
    return this.entries.find((e) => e.id === id) ??
      optInRecipeMetas().map(toCatalogEntry).find((e) => e.id === id);
  }

  /**
   * Expand composite recipe IDs recursively into leaf code/config recipe IDs,
   * detecting circular composite references.
   */
  expandComposite(id: string, visited = new Set<string>()): string[] {
    if (visited.has(id)) {
      throw new Error(`Circular composite recipe dependency detected: ${[...visited, id].join(' -> ')}`);
    }
    const entry = this.explain(id);
    if (!entry) throw new Error(`Unknown recipe: ${id}`);
    if (entry.kind !== 'composite') return [entry.id];

    const nextVisited = new Set(visited);
    nextVisited.add(id);
    const out: string[] = [];
    for (const childId of entry.children ?? []) {
      for (const leaf of this.expandComposite(childId, nextVisited)) {
        if (!out.includes(leaf)) out.push(leaf);
      }
    }
    return out;
  }
}

export function getRecipeCatalog(): RecipeCatalog {
  return new RecipeCatalog();
}
