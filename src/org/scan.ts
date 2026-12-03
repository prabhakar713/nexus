import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind, type Expression, type SourceFile } from 'ts-morph';
import { detectInDirCached as detectInDir } from '../core/detect-cached.js';
import type { Verdict } from '../core/confidence.js';
import { readLockfile } from '../core/lockfile.js';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { readConfigText } from '../core/config-read.js';
import { newAnalysisProject } from '../core/project.js';
import { resolveDeclared } from '../core/node-version.js';
import { NATIVE_HINTS, scanProject } from '../scanner/index.js';
import { parseYamlBounded } from '../core/yaml-parse.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import { redactSecrets } from '../core/egress.js';
import {
  appendOrgChain,
  hashObject,
  isSymlinkEscape,
  normalizeUrlTemplate,
  resolveGitHeadFromDisk,
  resolveRepoDir,
  type FactApiFeature,
  type FactDep,
  type FactHttpCall,
  type FactRoute,
  type OrgIndex,
  type OrgServiceFacts,
} from './types.js';
import { loadOrgStore, validateOrg } from './catalog.js';

function isShadowedGlobal(sf: SourceFile, name: string, site: Node): boolean {
  let cur: Node | undefined = site.getParent();
  while (cur) {
    if (Node.isFunctionDeclaration(cur) || Node.isMethodDeclaration(cur) || Node.isArrowFunction(cur) || Node.isFunctionExpression(cur)) {
      if (cur.getParameters().some((p) => p.getName() === name)) return true;
    }
    if (Node.isBlock(cur) || Node.isSourceFile(cur)) {
      for (const vd of cur.getVariableDeclarations()) {
        if (vd.getName() === name && vd.getStart() < site.getStart()) return true;
      }
      for (const fn of cur.getFunctions()) {
        if (fn.getName() === name) return true;
      }
    }
    cur = cur.getParent();
  }
  // Check top-level imports/declarations in source file
  for (const imp of sf.getImportDeclarations()) {
    if (imp.getDefaultImport()?.getText() === name) return true;
    if (imp.getNamedImports().some((n) => (n.getAliasNode()?.getText() ?? n.getName()) === name)) return true;
  }
  return false;
}

/** Convert literal string / concatenation / template literal expression to normalized path template and env var hint. */
function extractUrlTemplate(expr: Expression, envBindings: Map<string, string>): { route: string | null; envVar: string | null } {
  let envVar: string | null = null;

  const collect = (node: Node): Array<{ kind: 'lit'; text: string } | { kind: 'dyn' }> => {
    if (Node.isParenthesizedExpression(node)) return collect(node.getExpression());
    if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
      return [{ kind: 'lit', text: node.getLiteralValue() }];
    }
    if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.PlusToken) {
      return [...collect(node.getLeft()), ...collect(node.getRight())];
    }
    if (Node.isTemplateExpression(node)) {
      const parts: Array<{ kind: 'lit'; text: string } | { kind: 'dyn' }> = [];
      const head = node.getHead().getLiteralText();
      if (head) parts.push({ kind: 'lit', text: head });
      for (const span of node.getTemplateSpans()) {
        collect(span.getExpression());
        parts.push({ kind: 'dyn' });
        const tail = span.getLiteral().getLiteralText();
        if (tail) parts.push({ kind: 'lit', text: tail });
      }
      return parts;
    }
    const text = node.getText();
    const envMatch = /^process\.env\.([A-Z0-9_]+)$/.exec(text);
    if (envMatch) envVar = envVar ?? envMatch[1]!;
    else if (Node.isIdentifier(node) && envBindings.has(node.getText())) {
      envVar = envVar ?? envBindings.get(node.getText())!;
    }
    return [{ kind: 'dyn' }];
  };

  const parts = collect(expr);
  let joined = '';
  for (const p of parts) {
    joined += p.kind === 'lit' ? p.text : '{}';
  }
  // Drop leading dynamic base placeholder (`{}/v1/...`) or URL scheme+host (`https://host/v1/...`)
  joined = joined.replace(/^\{\}/, '');
  joined = joined.replace(/^https?:\/\/[^/]+/i, '');
  if (!joined.includes('/')) return { route: null, envVar };
  const slash = joined.indexOf('/');
  const route = normalizeUrlTemplate(joined.slice(slash));
  return { route, envVar };
}

function analyseSourceFeatures(repoDir: string, relFiles: string[]): {
  codeRoutes: FactRoute[];
  httpCalls: FactHttpCall[];
  apiFeatures: FactApiFeature[];
  envVars: string[];
} {
  const codeRoutes: FactRoute[] = [];
  const httpCalls: FactHttpCall[] = [];
  const apiFeatures: FactApiFeature[] = [];
  const envSet = new Set<string>();
  const project = newAnalysisProject();

  for (const rel of relFiles) {
    const abs = path.join(repoDir, rel);
    const read = readSourceFile(abs);
    if (read.status !== 'ok') continue;
    let sf: SourceFile;
    try {
      sf = project.createSourceFile(rel, read.text, { overwrite: true });
    } catch {
      continue;
    }

    const envBindings = new Map<string, string>();
    for (const vd of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const init = vd.getInitializer();
      if (init) {
        const m = /^process\.env\.([A-Z0-9_]+)$/.exec(init.getText());
        if (m) {
          envBindings.set(vd.getName(), m[1]!);
          envSet.add(m[1]!);
        }
      }
    }
    for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
      const m = /^process\.env\.([A-Z0-9_]+)$/.exec(pa.getText());
      if (m) envSet.add(m[1]!);
    }

    const httpMethods = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'all']);
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expr = call.getExpression();
      const line = call.getStartLineNumber();
      const args = call.getArguments();

      if (Node.isPropertyAccessExpression(expr)) {
        const prop = expr.getName();
        const recv = expr.getExpression().getText();

        // Express / Fastify route definition
        if ((recv === 'app' || recv === 'router' || recv === 'server') && httpMethods.has(prop) && args.length >= 2) {
          const arg0 = args[0];
          if (arg0 && (Node.isStringLiteral(arg0) || Node.isNoSubstitutionTemplateLiteral(arg0))) {
            const raw = arg0.getLiteralValue();
            if (raw.startsWith('/')) {
              codeRoutes.push({ method: prop.toUpperCase(), route: normalizeUrlTemplate(raw), file: rel, line });
            }
          }
        }

        // axios.<method>(url)
        if ((recv === 'axios' || recv === 'httpClient' || recv === 'client') && httpMethods.has(prop) && args.length >= 1) {
          const { route, envVar } = extractUrlTemplate(args[0] as Expression, envBindings);
          if (route) httpCalls.push({ method: prop.toUpperCase(), route, file: rel, line, envVar });
        }

        // Floor D3 API checks (binding-aware: property access + not shadowed global)
        if (prop === 'at' && args.length === 1 && !['Math', 'Buffer', 'process', 'console'].includes(recv)) {
          const argText = args[0]?.getText().trim() ?? '';
          if (/^-?\d+$/.test(argText) || /^[a-zA-Z_$][\w$]*$/.test(argText)) {
            apiFeatures.push({ id: 'BK-001', api: 'Array.prototype.at', addedIn: '16.6.0', addedInMajor: 16, file: rel, line });
          }
        }
        if (recv === 'Object' && prop === 'hasOwn' && !isShadowedGlobal(sf, 'Object', expr)) {
          apiFeatures.push({ id: 'BK-002', api: 'Object.hasOwn', addedIn: '16.9.0', addedInMajor: 16, file: rel, line });
        }
        if (['toSorted', 'toReversed', 'toSpliced', 'findLast', 'findLastIndex'].includes(prop) && args.length <= 1) {
          apiFeatures.push({ id: 'BK-005', api: `Array.prototype.${prop}`, addedIn: '20.0.0', addedInMajor: 20, file: rel, line });
        }
        if (recv === 'Object' && prop === 'groupBy' && !isShadowedGlobal(sf, 'Object', expr)) {
          apiFeatures.push({ id: 'BK-006', api: 'Object.groupBy', addedIn: '21.0.0', addedInMajor: 21, file: rel, line });
        }
        if (recv === 'Promise' && prop === 'withResolvers' && !isShadowedGlobal(sf, 'Promise', expr)) {
          apiFeatures.push({ id: 'BK-007', api: 'Promise.withResolvers', addedIn: '22.0.0', addedInMajor: 22, file: rel, line });
        }
      } else if (Node.isIdentifier(expr)) {
        const fnName = expr.getText();
        if (fnName === 'fetch' && !isShadowedGlobal(sf, 'fetch', expr)) {
          apiFeatures.push({ id: 'BK-004', api: 'global.fetch', addedIn: '18.0.0', addedInMajor: 18, file: rel, line });
          if (args.length >= 1) {
            let method = 'GET';
            const optArg = args[1];
            if (optArg && Node.isObjectLiteralExpression(optArg)) {
              const mp = optArg.getProperty('method');
              if (mp && Node.isPropertyAssignment(mp)) {
                const init = mp.getInitializer();
                if (init && (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init))) {
                  method = init.getLiteralValue().toUpperCase();
                }
              }
            }
            const { route, envVar } = extractUrlTemplate(args[0] as Expression, envBindings);
            if (route) httpCalls.push({ method, route, file: rel, line, envVar });
          }
        }
        if (fnName === 'structuredClone' && !isShadowedGlobal(sf, 'structuredClone', expr)) {
          apiFeatures.push({ id: 'BK-003', api: 'global.structuredClone', addedIn: '17.0.0', addedInMajor: 17, file: rel, line });
        }
      }
    }
  }

  return {
    codeRoutes: codeRoutes.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    httpCalls: httpCalls.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    apiFeatures: apiFeatures.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id)),
    envVars: [...envSet].sort(),
  };
}

function readOpenApiOps(repoDir: string): Array<{ method: string; route: string }> {
  const ops: Array<{ method: string; route: string }> = [];
  for (const name of ['openapi.json', 'openapi.yaml', 'openapi.yml', 'swagger.json']) {
    const file = path.join(repoDir, name);
    if (!existsSync(file)) continue;
    const read = readConfigText(file);
    if (read.status !== 'ok') continue;
    try {
      const doc = name.endsWith('.json')
        ? (JSON.parse(read.text) as { paths?: Record<string, Record<string, unknown>> })
        : (parseYamlBounded(read.text) as { paths?: Record<string, Record<string, unknown>> });
      for (const [rawPath, methodsObj] of Object.entries(doc?.paths ?? {})) {
        if (!methodsObj || typeof methodsObj !== 'object') continue;
        const normRoute = normalizeUrlTemplate(rawPath);
        for (const m of Object.keys(methodsObj)) {
          const upper = m.toUpperCase();
          if (['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(upper)) {
            ops.push({ method: upper, route: normRoute });
          }
        }
      }
    } catch { /* ignore broken spec */ }
  }
  return ops.sort((a, b) => `${a.method} ${a.route}`.localeCompare(`${b.method} ${b.route}`));
}

export async function scanOrg(opts: {
  orgDir: string;
  level?: 'light' | 'standard' | 'deep';
  only?: string[];
  now?: string;
}): Promise<{
  orgDir: string;
  level: 'light' | 'standard' | 'deep';
  scanned: number;
  statuses: Array<{ service: string; status: 'ok' | 'error'; reason?: string }>;
}> {
  const validation = validateOrg(opts.orgDir);
  if (!validation.ok) {
    throw new Error(validation.errors[0] ?? 'ORG_CATALOG_INVALID');
  }
  const store = loadOrgStore(opts.orgDir);
  const level = opts.level ?? 'standard';
  const scannedAt = opts.now ?? new Date().toISOString();
  const normalizedTs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(scannedAt)
    ? scannedAt
    : new Date(scannedAt).toISOString();

  const onlySet = opts.only && opts.only.length > 0 ? new Set(opts.only) : null;
  const targets = onlySet ? store.catalog.services.filter((s) => onlySet.has(s.name)) : store.catalog.services;

  mkdirSync(path.join(store.orgDir, 'facts'), { recursive: true });
  const statuses: Array<{ service: string; status: 'ok' | 'error'; reason?: string }> = [];
  const indexServices: OrgIndex['services'] = [];

  for (const svc of targets) {
    const repoDir = resolveRepoDir(store.orgDir, svc.repo.path);
    if (isSymlinkEscape(repoDir)) {
      statuses.push({ service: svc.name, status: 'error', reason: 'ORG_PATH_ESCAPE' });
      continue;
    }

    const pkgRead = readConfigText(path.join(repoDir, 'package.json'));
    if (pkgRead.status !== 'ok') {
      statuses.push({ service: svc.name, status: 'error', reason: 'PACKAGE_JSON_INVALID' });
      continue;
    }

    let pkg: {
      name?: unknown;
      version?: unknown;
      type?: unknown;
      engines?: { node?: unknown };
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    try {
      pkg = JSON.parse(pkgRead.text.replace(/^\uFEFF/, '')) as typeof pkg;
    } catch {
      statuses.push({ service: svc.name, status: 'error', reason: 'PACKAGE_JSON_INVALID' });
      continue;
    }

    const warnings: string[] = [];
    const gitHead = resolveGitHeadFromDisk(repoDir);
    if (!gitHead) warnings.push('NO_GIT');

    const scan = await scanProject(repoDir);
    const enginesNode = typeof pkg.engines?.node === 'string' ? pkg.engines.node : null;
    const floorMajor = enginesNode ? resolveDeclared(enginesNode).major : null;

    // devMajor from .nvmrc / .node-version / .tool-versions / workflows; runMajor prefers engines/lowest non-dev pin for services or lowest for libs
    const nvmPin = scan.nodeVersions.find((v) => v.kind === 'nvmrc' || v.kind === 'node-version' || v.kind === 'tool-versions');
    const devMajor = nvmPin ? resolveDeclared(nvmPin.declared).major : null;
    const nonEnginesMajors = scan.nodeVersions
      .filter((v) => v.kind !== 'engines')
      .map((v) => resolveDeclared(v.declared).major)
      .filter((m): m is number => m !== null);
    const allMajors = [floorMajor, ...nonEnginesMajors].filter((m): m is number => m !== null);
    const runMajor = floorMajor ?? (allMajors.length > 0 ? Math.min(...allMajors) : null);

    let lockfileVersion: number | null = null;
    let lockfilePartial = false;
    const lockedByName = new Map<string, { version: string | null; enginesNode: string | null }>();
    try {
      const lock = readLockfile(repoDir);
      lockfileVersion = lock.lockfileVersion;
      lockfilePartial = lock.partial;
      for (const p of lock.packages) {
        if (!lockedByName.has(p.name)) lockedByName.set(p.name, { version: p.version, enginesNode: p.enginesNode });
      }
    } catch {
      warnings.push('NO_LOCKFILE');
    }

    const dependencies: FactDep[] = [];
    const addDeps = (rec: Record<string, string> | undefined, kind: FactDep['kind']) => {
      for (const [name, declared] of Object.entries(rec ?? {})) {
        const locked = lockedByName.get(name);
        dependencies.push({
          name,
          declared,
          locked: locked?.version ?? null,
          kind,
          enginesNode: locked?.enginesNode ?? null,
        });
      }
    };
    addDeps(pkg.dependencies, 'prod');
    addDeps(pkg.devDependencies, 'dev');
    addDeps(pkg.optionalDependencies, 'optional');
    addDeps(pkg.peerDependencies, 'peer');
    dependencies.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));

    const nativeCount = [...new Set(dependencies.map((d) => d.name).filter((n) => NATIVE_HINTS.includes(n)))].length;

    let findings: OrgServiceFacts['findings'] = [];
    let countsBySeverity: OrgServiceFacts['countsBySeverity'] = { 'must-fix': 0, 'requires-testing': 0, verify: 0, recommended: 0 };
    let verdict: Verdict | null = null;
    let unproven = 0;
    let codeRoutes: FactRoute[] = [];
    let httpCalls: FactHttpCall[] = [];
    let apiFeatures: FactApiFeature[] = [];
    let envVars: string[] = [];

    if (level !== 'light') {
      const detect = await detectInDir(repoDir);
      findings = detect.findings.map((f) => ({ ruleId: f.ruleId, severity: f.severity, confidence: f.confidence, file: f.file, line: f.line }));
      countsBySeverity = detect.countsBySeverity;
      verdict = detect.verdict;
      unproven = detect.unproven.length;
      const sourceFiles = await listSourceFiles(repoDir);
      const features = analyseSourceFeatures(repoDir, sourceFiles);
      codeRoutes = features.codeRoutes;
      httpCalls = features.httpCalls;
      apiFeatures = features.apiFeatures;
      envVars = features.envVars;
    }

    const openApiOps = readOpenApiOps(repoDir);

    const factsBody = {
      schema: 1 as const,
      kind: 'nexus-org-facts/1' as const,
      service: svc.name,
      packageName: typeof pkg.name === 'string' ? pkg.name : null,
      packageVersion: typeof pkg.version === 'string' ? pkg.version : null,
      team: svc.owner.team,
      tier: svc.tier,
      serviceKind: svc.kind,
      tags: [...svc.tags].sort(),
      level,
      scannedAt: normalizedTs,
      gitHead,
      warnings: [...new Set(warnings)].sort(),
      runMajor,
      floorMajor,
      devMajor,
      enginesNode,
      moduleType: pkg.type === 'module' ? ('module' as const) : ('commonjs' as const),
      packageManager: scan.packageManager,
      lockfileVersion,
      lockfilePartial,
      frameworks: [...scan.frameworks].sort(),
      dependencies,
      findings,
      countsBySeverity,
      verdict,
      mustFix: countsBySeverity['must-fix'],
      unproven,
      nativeCount,
      openApiOps,
      codeRoutes,
      httpCalls,
      apiFeatures,
      envVars,
    };

    const factsSha256 = hashObject(factsBody);
    const fullFacts: OrgServiceFacts = { ...factsBody, factsSha256 };
    writeOutputAtomic(
      path.join(store.orgDir, 'facts', `${svc.name}.json`),
      redactSecrets(JSON.stringify(fullFacts, null, 2)) + '\n',
    );

    appendOrgChain(store.orgDir, 'org.scan', svc.name, {
      level,
      factsSha256,
    }, normalizedTs);

    indexServices.push({
      service: svc.name,
      packageName: fullFacts.packageName,
      serviceKind: svc.kind,
      team: svc.owner.team,
      tier: svc.tier,
      runMajor,
      floorMajor,
      mustFix: fullFacts.mustFix,
      unproven: fullFacts.unproven,
      nativeCount,
      lockfileVersion,
      factsSha256,
      factsAt: normalizedTs,
    });
    statuses.push({ service: svc.name, status: 'ok' });
  }

  indexServices.sort((a, b) => a.service.localeCompare(b.service));
  const indexDoc: OrgIndex = {
    schema: 1,
    kind: 'nexus-org-index/1',
    builtAt: normalizedTs,
    services: indexServices,
  };
  writeOutputAtomic(path.join(store.orgDir, 'index.json'), redactSecrets(JSON.stringify(indexDoc, null, 2)) + '\n');

  return {
    orgDir: store.orgDir,
    level,
    scanned: statuses.filter((s) => s.status === 'ok').length,
    statuses,
  };
}
