/**
 * Dedicated Framework & Build-Tool Intelligence Engine (Prompt 5 Sections 7 & 8).
 *
 * Detects web frameworks and build/test tooling from both manifest/lockfile
 * and actual source imports, reporting compatibility notes and linked NEXUS recipes.
 */

import path from 'node:path';
import semver from 'semver';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { buildDependencyGraph, type DependencyGraphReport } from './graph.js';

export type FrameworkCategory =
  | 'web-framework'
  | 'build-tool'
  | 'test-runner'
  | 'linter-formatter'
  | 'serverless'
  | 'desktop'
  | 'realtime';

export interface DetectedFramework {
  packageName: string;
  displayName: string;
  category: FrameworkCategory;
  declaredRange: string | null;
  installedVersion: string | null;
  importedInSource: boolean;
  linkedRecipes: string[];
  compatibilityNote: string;
  status: 'compatible' | 'upgrade-recommended' | 'manual-verification';
}

export interface FrameworksReport {
  schema: 1;
  dir: string;
  fromMajor: number | null;
  toMajor: number | null;
  detected: DetectedFramework[];
}

interface FrameworkSpec {
  pkg: string;
  name: string;
  category: FrameworkCategory;
  linkedRecipes: string[];
  evaluate: (major: number | null, toMajor: number) => { status: DetectedFramework['status']; note: string };
}

const FRAMEWORK_SPECS: FrameworkSpec[] = [
  {
    pkg: 'express', name: 'Express.js', category: 'web-framework', linkedRecipes: ['nexus.express-5'],
    evaluate: (m) => m !== null && m < 5
      ? { status: 'upgrade-recommended', note: 'Express 4 runs on Node 24, or migrate to Express 5 (requires Node >= 18) with nexus.express-5.' }
      : { status: 'compatible', note: 'Express 5 is compatible with Node >= 18.' },
  },
  {
    pkg: 'fastify', name: 'Fastify', category: 'web-framework', linkedRecipes: ['nexus.fastify-5'],
    evaluate: (m) => m !== null && m < 5
      ? { status: 'upgrade-recommended', note: 'Fastify 5 requires Node >= 20; run nexus.fastify-5 when upgrading from Fastify 4.' }
      : { status: 'compatible', note: 'Fastify 5 is compatible with Node >= 20.' },
  },
  {
    pkg: '@nestjs/core', name: 'NestJS', category: 'web-framework', linkedRecipes: ['nexus.nestjs-upgrade'],
    evaluate: (m) => m !== null && m < 11
      ? { status: 'manual-verification', note: 'Verify NestJS 10 -> 11 / Express 5 or Fastify 5 adapter compatibility with nexus.nestjs-upgrade.' }
      : { status: 'compatible', note: 'NestJS 11 supports Node >= 20.' },
  },
  {
    pkg: 'koa', name: 'Koa', category: 'web-framework', linkedRecipes: ['nexus.koa-next-upgrade'],
    evaluate: () => ({ status: 'manual-verification', note: 'Verify Koa middleware and router compatibility on target Node.' }),
  },
  {
    pkg: '@hapi/hapi', name: 'Hapi', category: 'web-framework', linkedRecipes: [],
    evaluate: () => ({ status: 'manual-verification', note: 'Verify @hapi/hapi version and plugin compatibility on target Node.' }),
  },
  {
    pkg: 'next', name: 'Next.js', category: 'web-framework', linkedRecipes: ['nexus.koa-next-upgrade'],
    evaluate: (m, to) => m !== null && m < 14 && to >= 20
      ? { status: 'upgrade-recommended', note: 'Next.js >= 14 is recommended for Node 20/22/24 SSR and App Router.' }
      : { status: 'manual-verification', note: 'Verify Next.js server runtime and webpack/turbopack configuration.' },
  },
  {
    pkg: 'nuxt', name: 'Nuxt', category: 'web-framework', linkedRecipes: [],
    evaluate: () => ({ status: 'manual-verification', note: 'Verify Nuxt/Nitro server preset compatibility with target Node.' }),
  },
  {
    pkg: 'typescript', name: 'TypeScript', category: 'build-tool', linkedRecipes: ['nexus.import-assertions-to-attributes'],
    evaluate: (m) => m !== null && m < 5
      ? { status: 'upgrade-recommended', note: 'TypeScript >= 5.3 is required for import attributes (`with { ... }`) and modern NodeNext resolution.' }
      : { status: 'compatible', note: 'TypeScript 5+ supports modern Node.js module resolution.' },
  },
  {
    pkg: 'ts-node', name: 'ts-node', category: 'build-tool', linkedRecipes: [],
    evaluate: () => ({ status: 'manual-verification', note: 'Verify ts-node ESM loader compatibility on Node 20+/22+/24+ (consider tsx or --experimental-strip-types).' }),
  },
  {
    pkg: 'tsx', name: 'tsx', category: 'build-tool', linkedRecipes: [],
    evaluate: () => ({ status: 'compatible', note: 'tsx supports Node 18–24 ESM/CJS execution.' }),
  },
  { pkg: '@babel/core', name: 'Babel', category: 'build-tool', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify @babel/preset-env targets match target Node.' }) },
  { pkg: 'webpack', name: 'Webpack', category: 'build-tool', linkedRecipes: [], evaluate: (m) => m !== null && m < 5 ? { status: 'upgrade-recommended', note: 'Webpack 4 fails with OpenSSL 3 ERR_OSSL_EVP_UNSUPPORTED on Node 17+; upgrade to Webpack 5.' } : { status: 'compatible', note: 'Webpack 5 supports Node 18–24.' } },
  { pkg: 'vite', name: 'Vite', category: 'build-tool', linkedRecipes: [], evaluate: (m) => m !== null && m < 5 ? { status: 'upgrade-recommended', note: 'Vite 5+ is recommended for Node 20+/22+/24.' } : { status: 'compatible', note: 'Vite 5+ supports Node 18–24.' } },
  { pkg: 'esbuild', name: 'esbuild', category: 'build-tool', linkedRecipes: [], evaluate: () => ({ status: 'compatible', note: 'Verify platform-specific esbuild binary matches deployment OS/CPU.' }) },
  { pkg: 'rollup', name: 'Rollup', category: 'build-tool', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify Rollup plugins on target Node.' }) },
  {
    pkg: 'jest', name: 'Jest', category: 'test-runner', linkedRecipes: ['nexus.jest-upgrade'],
    evaluate: (m) => m !== null && m < 29
      ? { status: 'upgrade-recommended', note: 'Upgrade Jest to >= 29 and run nexus.jest-upgrade for removed APIs.' }
      : { status: 'compatible', note: 'Jest 29/30 supports Node 18–24; run nexus.jest-upgrade if upgrading to v30.' },
  },
  { pkg: 'vitest', name: 'Vitest', category: 'test-runner', linkedRecipes: [], evaluate: () => ({ status: 'compatible', note: 'Vitest supports Node 18–24.' }) },
  { pkg: 'mocha', name: 'Mocha', category: 'test-runner', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify Mocha >= 10 for Node 20–24 ESM support.' }) },
  { pkg: 'eslint', name: 'ESLint', category: 'linter-formatter', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify ESLint parser/plugins on target Node.' }) },
  { pkg: 'prettier', name: 'Prettier', category: 'linter-formatter', linkedRecipes: [], evaluate: () => ({ status: 'compatible', note: 'Prettier supports Node 18–24.' }) },
  { pkg: '@adonisjs/core', name: 'AdonisJS', category: 'web-framework', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'AdonisJS detected; verify Adonis v5/v6 runtime and ESM compatibility on target Node.' }) },
  { pkg: 'sails', name: 'Sails.js', category: 'web-framework', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Sails.js detected; verify Waterline ORM and Express/Socket internals on target Node.' }) },
  { pkg: 'meteor-node-stubs', name: 'Meteor', category: 'web-framework', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Meteor detected; verify Fibers removal on Node >= 16/18/20/24.' }) },
  { pkg: 'socket.io', name: 'Socket.IO', category: 'realtime', linkedRecipes: [], evaluate: (m) => m !== null && m < 4 ? { status: 'upgrade-recommended', note: 'Upgrade Socket.IO to v4+ for Node 20/22/24.' } : { status: 'compatible', note: 'Socket.IO v4+ supports Node 18–24.' } },
  { pkg: 'electron', name: 'Electron', category: 'desktop', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Electron bundles its own Node.js/V8 ABI; align Electron major with target Node.' }) },
  { pkg: 'serverless', name: 'Serverless Framework', category: 'serverless', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify provider.runtime in serverless.yml matches target Node.' }) },
  { pkg: 'aws-lambda', name: 'AWS Lambda', category: 'serverless', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify AWS Lambda runtime (nodejs20.x/nodejs22.x/nodejs24.x) and AWS SDK v3.' }) },
  { pkg: '@azure/functions', name: 'Azure Functions', category: 'serverless', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify Azure Functions v4 Node.js worker compatibility.' }) },
  { pkg: '@google-cloud/functions-framework', name: 'Google Cloud Functions', category: 'serverless', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify GCF Node.js runtime target and HTTP signature.' }) },
  { pkg: '@swc/core', name: 'SWC', category: 'build-tool', linkedRecipes: [], evaluate: () => ({ status: 'compatible', note: 'Verify native @swc/core binary matches target OS/arch.' }) },
  { pkg: 'jasmine', name: 'Jasmine', category: 'test-runner', linkedRecipes: [], evaluate: () => ({ status: 'manual-verification', note: 'Verify Jasmine >= 5 for ESM and Node 20–24 support.' }) },
];

async function collectImportedPackages(dir: string): Promise<Set<string>> {
  const imported = new Set<string>();
  try {
    const files = await listSourceFiles(dir);
    const importRe = /(?:from\s+|require\s*\(\s*)['"]((?:@[^/'"]+\/[^/'"]+|[^./'"]+))/g;
    for (const rel of files.slice(0, 200)) {
      const read = readSourceFile(path.join(dir, rel));
      if (read.status !== 'ok') continue;
      let m: RegExpExecArray | null;
      while ((m = importRe.exec(read.text)) !== null) {
        imported.add(m[1]!);
      }
    }
  } catch {
    // non-fatal
  }
  return imported;
}

function majorOf(versionOrRange: string | null): number | null {
  if (!versionOrRange) return null;
  const coerced = semver.coerce(versionOrRange);
  return coerced ? coerced.major : null;
}

export async function detectFrameworksAndTooling(
  dir: string,
  fromMajor: number | null = null,
  toMajor = 24,
  existingGraph?: DependencyGraphReport,
): Promise<FrameworksReport> {
  const absDir = path.resolve(dir);
  const graph = existingGraph ?? buildDependencyGraph(absDir);
  const imported = await collectImportedPackages(absDir);
  const detected: DetectedFramework[] = [];

  for (const spec of FRAMEWORK_SPECS) {
    const node = graph.nodes[spec.pkg];
    const hasImport = imported.has(spec.pkg);
    if (!node && !hasImport) continue;

    const installedVersion = node?.installedVersions[0] ?? null;
    const declaredRange = node?.declaredRange ?? null;
    const m = majorOf(installedVersion ?? declaredRange);
    const evalRes = spec.evaluate(m, toMajor);

    detected.push({
      packageName: spec.pkg,
      displayName: spec.name,
      category: spec.category,
      declaredRange,
      installedVersion,
      importedInSource: hasImport,
      linkedRecipes: spec.linkedRecipes,
      compatibilityNote: evalRes.note,
      status: evalRes.status,
    });
  }

  return {
    schema: 1,
    dir: absDir,
    fromMajor,
    toMajor,
    detected,
  };
}
