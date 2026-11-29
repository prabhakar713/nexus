/**
 * Standardized Framework Adapter Architecture (Phase 4).
 *
 * Wraps NEXUS's existing verified recipes and framework detection into a uniform
 * adapter contract with explicit support levels (`verified-codemod`, `partial-review`,
 * `advisory-only`, `unsupported`), breaking changes, and unsupported scenarios.
 */

import semver from 'semver';
import type { DependencyGraphReport } from '../deps/graph.js';
import type { FrameworkCategory } from '../deps/frameworks.js';

export type AdapterSupportLevel =
  | 'verified-codemod'
  | 'partial-review'
  | 'advisory-only'
  | 'unsupported';

export interface FrameworkAdapter {
  id: string;
  packageName: string;
  displayName: string;
  category: FrameworkCategory;
  supportLevel: AdapterSupportLevel;
  recipes: string[];
  breakingChanges: string[];
  unsupportedScenarios: string[];
  detectVersion: (graph: DependencyGraphReport) => string | null;
  evaluate: (installedMajor: number | null, targetNodeMajor: number) => {
    status: 'compatible' | 'upgrade-recommended' | 'manual-verification';
    note: string;
  };
}

function versionFromGraph(pkg: string): (graph: DependencyGraphReport) => string | null {
  return (graph) => graph.nodes[pkg]?.installedVersions[0] ?? graph.nodes[pkg]?.declaredRange ?? null;
}

const BUILTIN_ADAPTERS: FrameworkAdapter[] = [
  {
    id: 'adapter.express',
    packageName: 'express',
    displayName: 'Express.js',
    category: 'web-framework',
    supportLevel: 'verified-codemod',
    recipes: ['nexus.express-5'],
    breakingChanges: [
      'req.host -> req.hostname, req.del() -> req.delete(), req.param() removed',
      'Wildcard "*" routes and res.redirect("back") require manual review',
    ],
    unsupportedScenarios: ['Dynamic route string concatenation at runtime'],
    detectVersion: versionFromGraph('express'),
    evaluate: (m) => m !== null && m < 5
      ? { status: 'upgrade-recommended', note: 'Migrate Express 4 -> 5 with nexus.express-5.' }
      : { status: 'compatible', note: 'Express 5 is compatible with Node >= 18.' },
  },
  {
    id: 'adapter.fastify',
    packageName: 'fastify',
    displayName: 'Fastify',
    category: 'web-framework',
    supportLevel: 'verified-codemod',
    recipes: ['nexus.fastify-5'],
    breakingChanges: [
      'Positional fastify.listen(port, host) -> fastify.listen({ port, host })',
      'req.connection -> req.socket; reply.sent = true -> reply.hijack()',
    ],
    unsupportedScenarios: ['Custom Fastify v3/v4 C++ plugin internals'],
    detectVersion: versionFromGraph('fastify'),
    evaluate: (m) => m !== null && m < 5
      ? { status: 'upgrade-recommended', note: 'Migrate Fastify 4 -> 5 with nexus.fastify-5.' }
      : { status: 'compatible', note: 'Fastify 5 supports Node >= 20.' },
  },
  {
    id: 'adapter.koa',
    packageName: 'koa',
    displayName: 'Koa',
    category: 'web-framework',
    supportLevel: 'verified-codemod',
    recipes: ['nexus.koa-next-upgrade'],
    breakingChanges: ['Legacy ctx.throw(msg, status) argument order reversed to ctx.throw(status, msg)'],
    unsupportedScenarios: ['Generator-based Koa v1 middleware'],
    detectVersion: versionFromGraph('koa'),
    evaluate: () => ({ status: 'manual-verification', note: 'Run nexus.koa-next-upgrade and verify middleware.' }),
  },
  {
    id: 'adapter.nestjs',
    packageName: '@nestjs/core',
    displayName: 'NestJS',
    category: 'web-framework',
    supportLevel: 'partial-review',
    recipes: ['nexus.nestjs-upgrade'],
    breakingChanges: ['NestJS 10 -> 11 CacheModule & Express 5/Fastify 5 adapter changes'],
    unsupportedScenarios: ['Custom NestJS decorator metaprogramming rewrites'],
    detectVersion: versionFromGraph('@nestjs/core'),
    evaluate: (m) => m !== null && m < 11
      ? { status: 'manual-verification', note: 'Verify NestJS 10 -> 11 adapter compatibility.' }
      : { status: 'compatible', note: 'NestJS 11 supports Node >= 20.' },
  },
  {
    id: 'adapter.nextjs',
    packageName: 'next',
    displayName: 'Next.js',
    category: 'web-framework',
    supportLevel: 'partial-review',
    recipes: ['nexus.koa-next-upgrade'],
    breakingChanges: ['next/legacy/image deprecated; App Router & Node runtime version alignment'],
    unsupportedScenarios: ['Automated Pages Router -> App Router conversion'],
    detectVersion: versionFromGraph('next'),
    evaluate: (m, to) => m !== null && m < 14 && to >= 20
      ? { status: 'upgrade-recommended', note: 'Next.js >= 14 recommended for Node 20/22/24.' }
      : { status: 'manual-verification', note: 'Verify Next.js server runtime.' },
  },
  {
    id: 'adapter.jest',
    packageName: 'jest',
    displayName: 'Jest',
    category: 'test-runner',
    supportLevel: 'verified-codemod',
    recipes: ['nexus.jest-upgrade'],
    breakingChanges: ['jest.resetModuleRegistry() -> jest.resetModules(); .toThrowError() -> .toThrow()'],
    unsupportedScenarios: ['Custom Jest environment internals'],
    detectVersion: versionFromGraph('jest'),
    evaluate: (m) => m !== null && m < 29
      ? { status: 'upgrade-recommended', note: 'Upgrade Jest >= 29 and run nexus.jest-upgrade.' }
      : { status: 'compatible', note: 'Jest 29/30 compatible.' },
  },
];

export class FrameworkAdapterRegistry {
  private readonly adapters: FrameworkAdapter[] = [...BUILTIN_ADAPTERS];

  register(adapter: FrameworkAdapter): void {
    if (this.adapters.some((a) => a.id === adapter.id)) {
      throw new Error(`Framework adapter "${adapter.id}" is already registered.`);
    }
    this.adapters.push(adapter);
  }

  list(): FrameworkAdapter[] {
    return [...this.adapters];
  }

  matchProject(graph: DependencyGraphReport, targetNodeMajor = 24): Array<{
    adapter: FrameworkAdapter;
    installedVersion: string | null;
    evaluation: ReturnType<FrameworkAdapter['evaluate']>;
  }> {
    const hits: Array<{
      adapter: FrameworkAdapter;
      installedVersion: string | null;
      evaluation: ReturnType<FrameworkAdapter['evaluate']>;
    }> = [];
    for (const adapter of this.adapters) {
      if (!graph.nodes[adapter.packageName]) continue;
      const ver = adapter.detectVersion(graph);
      const major = ver ? (semver.coerce(ver)?.major ?? null) : null;
      hits.push({
        adapter,
        installedVersion: ver,
        evaluation: adapter.evaluate(major, targetNodeMajor),
      });
    }
    return hits;
  }
}
