/**
 * Framework-Aware & TypeScript-Aware Migration Intelligence (Task 13).
 *
 * Extends Nexus to detect languages, frameworks (Express, Fastify, NestJS, Koa,
 * Hapi, Next.js, Nuxt), build/dev tools, testing frameworks, and package managers
 * from manifests/configs, perform binding-aware AST pattern analysis, separate
 * runtime vs compiler/tooling incompatibilities, and generate technology-specific
 * recommendations & validation profiles.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Node } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';
import { scanProject } from '../scanner/index.js';
import { analyzeTypeScriptAndModules } from './ts-module-analyzer.js';

export type FindingDomainFilter =
  | 'runtime'
  | 'framework'
  | 'typescript'
  | 'build-tool'
  | 'dependencies'
  | 'application-source';

export interface DetectedTechnology {
  name: string;
  category: 'framework' | 'build-tool' | 'test-tool' | 'package-manager';
  version: string | null;
  confidence: 'high' | 'medium';
  detectionMethod: 'manifest' | 'config-file' | 'lockfile';
  evidence: string;
}

export interface TypeScriptConfigSummary {
  found: boolean;
  compilerVersion: string | null;
  target: string | null;
  module: string | null;
  moduleResolution: string | null;
  lib: string[];
  types: string[];
  typeRoots: string[];
  pathsConfigured: boolean;
  baseUrl: string | null;
  rootDir: string | null;
  outDir: string | null;
  declaration: boolean;
  esModuleInterop: boolean;
  allowSyntheticDefaultImports: boolean;
  strict: boolean;
  skipLibCheck: boolean;
  incremental: boolean;
  projectReferencesCount: number;
}

export interface FrameworkAstPatternHit {
  framework: 'express' | 'fastify' | 'nestjs' | 'koa' | 'dynamic-import';
  pattern: string;
  file: string;
  line: number;
}

export interface FrameworkFinding {
  id: string;
  domain: FindingDomainFilter;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'informational';
  file: string;
  line: number;
  title: string;
  evidence: string;
  required: boolean;
  automationAvailable: boolean;
  recipeId?: string;
  recommendation: string;
  validationStep: string;
}

export interface FrameworkValidationProfile {
  technology: string;
  checks: string[];
  requiresIsolatedEnv: true;
}

export interface TechnologyStackReport {
  schema: 1;
  projectDir: string;
  targetMajor: number;
  language: 'javascript' | 'typescript' | 'mixed';
  frameworks: DetectedTechnology[];
  buildTools: DetectedTechnology[];
  testingTools: DetectedTechnology[];
  packageManager: DetectedTechnology | null;
  typescript: TypeScriptConfigSummary;
  astPatterns: FrameworkAstPatternHit[];
  findings: FrameworkFinding[];
  validationProfiles: FrameworkValidationProfile[];
}

function readPkg(projectDir: string): {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  packageManager?: string;
  type?: string;
} {
  const pkgPath = path.join(projectDir, 'package.json');
  if (!existsSync(pkgPath)) return {};
  try {
    return JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
      packageManager?: string;
      type?: string;
    };
  } catch {
    return {};
  }
}

export async function detectTechnologyStack(projectDir: string): Promise<{
  language: TechnologyStackReport['language'];
  frameworks: DetectedTechnology[];
  buildTools: DetectedTechnology[];
  testingTools: DetectedTechnology[];
  packageManager: DetectedTechnology | null;
}> {
  const absDir = path.resolve(projectDir);
  const pkg = readPkg(absDir);
  const allDeps: Record<string, string> = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const scan = await scanProject(absDir);
  const sourceFiles = await listSourceFiles(absDir);

  const hasTs = sourceFiles.some((f) => /\.(ts|tsx|cts|mts)$/.test(f)) || existsSync(path.join(absDir, 'tsconfig.json'));
  const hasJs = sourceFiles.some((f) => /\.(js|jsx|cjs|mjs)$/.test(f));
  const language: TechnologyStackReport['language'] =
    hasTs && hasJs ? 'mixed' : hasTs ? 'typescript' : 'javascript';

  const frameworks: DetectedTechnology[] = [];
  const fwSpecs: Array<{ pkg: string; name: string; cfg?: string }> = [
    { pkg: 'express', name: 'express' },
    { pkg: 'fastify', name: 'fastify' },
    { pkg: '@nestjs/core', name: 'nestjs', cfg: 'nest-cli.json' },
    { pkg: 'koa', name: 'koa' },
    { pkg: '@hapi/hapi', name: 'hapi' },
    { pkg: 'next', name: 'nextjs' },
    { pkg: 'nuxt', name: 'nuxt' },
  ];
  for (const fw of fwSpecs) {
    if (allDeps[fw.pkg]) {
      frameworks.push({
        name: fw.name,
        category: 'framework',
        version: allDeps[fw.pkg],
        confidence: 'high',
        detectionMethod: 'manifest',
        evidence: `package.json declares ${fw.pkg}@${allDeps[fw.pkg]}`,
      });
    } else if (fw.cfg && existsSync(path.join(absDir, fw.cfg))) {
      frameworks.push({
        name: fw.name,
        category: 'framework',
        version: null,
        confidence: 'medium',
        detectionMethod: 'config-file',
        evidence: `${fw.cfg} present`,
      });
    }
  }

  const buildTools: DetectedTechnology[] = [];
  const buildSpecs: Array<{ pkg: string; name: string; cfg?: string }> = [
    { pkg: 'typescript', name: 'typescript', cfg: 'tsconfig.json' },
    { pkg: '@babel/core', name: 'babel', cfg: 'babel.config.js' },
    { pkg: '@swc/core', name: 'swc' },
    { pkg: 'esbuild', name: 'esbuild' },
    { pkg: 'vite', name: 'vite', cfg: 'vite.config.js' },
    { pkg: 'webpack', name: 'webpack', cfg: 'webpack.config.js' },
    { pkg: 'rollup', name: 'rollup', cfg: 'rollup.config.js' },
    { pkg: 'ts-node', name: 'ts-node' },
    { pkg: 'tsx', name: 'tsx' },
  ];
  for (const bt of buildSpecs) {
    if (allDeps[bt.pkg]) {
      buildTools.push({
        name: bt.name,
        category: 'build-tool',
        version: allDeps[bt.pkg],
        confidence: 'high',
        detectionMethod: 'manifest',
        evidence: `package.json declares ${bt.pkg}@${allDeps[bt.pkg]}`,
      });
    } else if (bt.cfg && existsSync(path.join(absDir, bt.cfg))) {
      buildTools.push({
        name: bt.name,
        category: 'build-tool',
        version: null,
        confidence: 'medium',
        detectionMethod: 'config-file',
        evidence: `${bt.cfg} present`,
      });
    }
  }

  const testingTools: DetectedTechnology[] = [];
  const testSpecs = ['jest', 'vitest', 'mocha', 'ava'];
  for (const tt of testSpecs) {
    if (allDeps[tt]) {
      testingTools.push({
        name: tt,
        category: 'test-tool',
        version: allDeps[tt],
        confidence: 'high',
        detectionMethod: 'manifest',
        evidence: `package.json declares ${tt}@${allDeps[tt]}`,
      });
    }
  }
  if (pkg.scripts?.test && /\bnode\s+--test\b/.test(pkg.scripts.test)) {
    testingTools.push({
      name: 'node:test',
      category: 'test-tool',
      version: null,
      confidence: 'high',
      detectionMethod: 'manifest',
      evidence: 'package.json scripts.test uses node --test',
    });
  }

  let packageManager: DetectedTechnology | null = null;
  if (scan.packageManager) {
    packageManager = {
      name: scan.packageManager,
      category: 'package-manager',
      version: pkg.packageManager ?? null,
      confidence: 'high',
      detectionMethod: scan.lockfiles.length > 0 ? 'lockfile' : 'manifest',
      evidence: scan.lockfiles[0]?.file ?? 'package.json packageManager field',
    };
  }

  return { language, frameworks, buildTools, testingTools, packageManager };
}

export function analyzeTypeScriptConfigDeep(projectDir: string): TypeScriptConfigSummary {
  const absDir = path.resolve(projectDir);
  const pkg = readPkg(absDir);
  const compilerVersion = pkg.devDependencies?.typescript ?? pkg.dependencies?.typescript ?? null;
  const tsconfigPath = path.join(absDir, 'tsconfig.json');

  const base: TypeScriptConfigSummary = {
    found: existsSync(tsconfigPath),
    compilerVersion,
    target: null,
    module: null,
    moduleResolution: null,
    lib: [],
    types: [],
    typeRoots: [],
    pathsConfigured: false,
    baseUrl: null,
    rootDir: null,
    outDir: null,
    declaration: false,
    esModuleInterop: false,
    allowSyntheticDefaultImports: false,
    strict: false,
    skipLibCheck: false,
    incremental: false,
    projectReferencesCount: 0,
  };

  if (!base.found) return base;
  try {
    const raw = readFileSync(tsconfigPath, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const parsed = JSON.parse(raw) as {
      compilerOptions?: Record<string, unknown>;
      references?: unknown[];
    };
    const co = parsed.compilerOptions ?? {};
    base.target = typeof co.target === 'string' ? co.target : null;
    base.module = typeof co.module === 'string' ? co.module : null;
    base.moduleResolution = typeof co.moduleResolution === 'string' ? co.moduleResolution : null;
    base.lib = Array.isArray(co.lib) ? co.lib.filter((x): x is string => typeof x === 'string') : [];
    base.types = Array.isArray(co.types) ? co.types.filter((x): x is string => typeof x === 'string') : [];
    base.typeRoots = Array.isArray(co.typeRoots) ? co.typeRoots.filter((x): x is string => typeof x === 'string') : [];
    base.pathsConfigured = Boolean(co.paths && typeof co.paths === 'object');
    base.baseUrl = typeof co.baseUrl === 'string' ? co.baseUrl : null;
    base.rootDir = typeof co.rootDir === 'string' ? co.rootDir : null;
    base.outDir = typeof co.outDir === 'string' ? co.outDir : null;
    base.declaration = co.declaration === true;
    base.esModuleInterop = co.esModuleInterop === true;
    base.allowSyntheticDefaultImports = co.allowSyntheticDefaultImports === true;
    base.strict = co.strict === true;
    base.skipLibCheck = co.skipLibCheck === true;
    base.incremental = co.incremental === true;
    base.projectReferencesCount = Array.isArray(parsed.references) ? parsed.references.length : 0;
  } catch {
    // malformed tsconfig
  }
  return base;
}

export async function analyzeFrameworkAstPatterns(projectDir: string): Promise<FrameworkAstPatternHit[]> {
  const absDir = path.resolve(projectDir);
  const files = await listSourceFiles(absDir);
  const project = newAnalysisProject();
  const hits: FrameworkAstPatternHit[] = [];

  for (const rel of files.slice(0, 200)) {
    const abs = path.join(absDir, rel);
    const rd = readSourceFile(abs);
    if (rd.status !== 'ok') continue;
    const sf = project.createSourceFile(abs, rd.text, { overwrite: true });

    const importsExpress = /\bfrom\s+['"]express['"]|require\(\s*['"]express['"]\s*\)/.test(rd.text);
    const importsFastify = /\bfrom\s+['"]fastify['"]|require\(\s*['"]fastify['"]\s*\)/.test(rd.text);
    const importsNest = /@nestjs\//.test(rd.text);
    const importsKoa = /\bfrom\s+['"]koa['"]|require\(\s*['"]koa['"]\s*\)/.test(rd.text);

    sf.forEachDescendant((n) => {
      if (Node.isDecorator(n) && importsNest) {
        const name = n.getName();
        if (name === 'Module' || name === 'Controller' || name === 'Injectable') {
          hits.push({ framework: 'nestjs', pattern: `@${name}`, file: rel, line: n.getStartLineNumber() });
        }
      }
      if (Node.isCallExpression(n)) {
        const expr = n.getExpression();
        if (expr.getText() === 'import') {
          hits.push({ framework: 'dynamic-import', pattern: 'dynamic import()', file: rel, line: n.getStartLineNumber() });
        }
        if (Node.isPropertyAccessExpression(expr)) {
          const method = expr.getName();
          if (importsExpress && (method === 'use' || method === 'del' || method === 'listen')) {
            hits.push({ framework: 'express', pattern: `express.${method}()`, file: rel, line: n.getStartLineNumber() });
          } else if (importsFastify && (method === 'register' || method === 'addHook' || method === 'listen')) {
            hits.push({ framework: 'fastify', pattern: `fastify.${method}()`, file: rel, line: n.getStartLineNumber() });
          } else if (importsKoa && method === 'use') {
            hits.push({ framework: 'koa', pattern: 'koa.use()', file: rel, line: n.getStartLineNumber() });
          }
        }
      }
    });
  }

  return hits;
}

export async function analyzeFrameworkAndTsIntelligence(
  projectDir: string,
  targetMajor = 24,
): Promise<TechnologyStackReport> {
  const absDir = path.resolve(projectDir);
  const stack = await detectTechnologyStack(absDir);
  const typescript = analyzeTypeScriptConfigDeep(absDir);
  const tsModule = analyzeTypeScriptAndModules(absDir, targetMajor);
  const astPatterns = await analyzeFrameworkAstPatterns(absDir);

  const findings: FrameworkFinding[] = tsModule.findings.map((f) => ({
    id: f.id,
    domain: 'typescript',
    severity: f.severity === 'must-fix' ? 'high' : f.severity === 'requires-testing' ? 'medium' : 'low',
    file: f.file,
    line: f.line,
    title: f.title,
    evidence: f.evidence,
    required: f.severity === 'must-fix',
    automationAvailable: f.automationAvailable,
    recipeId: f.recipeId,
    recommendation: f.recommendedFix,
    validationStep: 'Run tsc --noEmit and verify compiled module loading on target Node.',
  }));

  // Framework-specific & build-tool advisory findings (distinct from Node.js runtime findings)
  const exp = stack.frameworks.find((f) => f.name === 'express');
  if (exp?.version && /\b4\./.test(exp.version)) {
    findings.push({
      id: 'FW-EXPRESS-4',
      domain: 'framework',
      severity: 'informational',
      file: 'package.json',
      line: 1,
      title: `Express ${exp.version} detected (optional Express 5 migration available)`,
      evidence: exp.evidence,
      required: false,
      automationAvailable: true,
      recipeId: 'nexus.express-5',
      recommendation: 'Express 4 runs on Node 24; upgrade to Express 5 only if desired using opt-in recipe nexus.express-5.',
      validationStep: 'Test HTTP routes, middleware order, and error handlers.',
    });
  }

  const tsNode = stack.buildTools.find((b) => b.name === 'ts-node');
  if (tsNode) {
    findings.push({
      id: 'BT-TSNODE',
      domain: 'build-tool',
      severity: 'medium',
      file: 'package.json',
      line: 1,
      title: `ts-node (${tsNode.version ?? 'installed'}) loader compatibility check for Node ${targetMajor}`,
      evidence: tsNode.evidence,
      required: false,
      automationAvailable: false,
      recommendation: `Verify ts-node ESM/loader flags on Node ${targetMajor} or evaluate tsx / compiled dist/ execution.`,
      validationStep: 'Run dev/test entry point under target Node runtime.',
    });
  }

  const validationProfiles: FrameworkValidationProfile[] = stack.frameworks.map((fw) => ({
    technology: fw.name,
    requiresIsolatedEnv: true,
    checks:
      fw.name === 'express'
        ? ['server-startup', 'middleware-registration', 'http-route-execution', 'error-handling', 'graceful-shutdown']
        : fw.name === 'fastify'
          ? ['server-startup', 'plugin-registration', 'route-execution', 'lifecycle-hooks', 'graceful-shutdown']
          : fw.name === 'nestjs'
            ? ['app-bootstrap', 'dependency-injection', 'module-init', 'controller-execution', 'graceful-shutdown']
            : ['app-startup', 'route-execution', 'graceful-shutdown'],
  }));

  if (typescript.found) {
    validationProfiles.push({
      technology: 'typescript',
      requiresIsolatedEnv: true,
      checks: ['typecheck', 'build-execution', 'compiled-module-load', 'runtime-startup'],
    });
  }

  return {
    schema: 1,
    projectDir: absDir,
    targetMajor,
    language: stack.language,
    frameworks: stack.frameworks,
    buildTools: stack.buildTools,
    testingTools: stack.testingTools,
    packageManager: stack.packageManager,
    typescript,
    astPatterns,
    findings,
    validationProfiles,
  };
}

export function filterFrameworkFindings(
  findings: FrameworkFinding[],
  domain?: FindingDomainFilter,
): FrameworkFinding[] {
  if (!domain) return findings;
  return findings.filter((f) => f.domain === domain);
}
