import fg from 'fast-glob';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { SUPPORTED_SOURCE_MAJORS, SUPPORTED_TARGET_MAJOR } from '../kb/index.js';
import { resolveDeclared, type VersionClass } from '../core/node-version.js';
import type { FileStatus } from '../core/files.js';

export type NodeVersionKind = 'engines' | 'nvmrc' | 'node-version' | 'tool-versions' | 'dockerfile' | 'compose';
export interface NodeVersionSource { file: string; declared: string; kind: NodeVersionKind }
/** A change NEXUS proposes but never makes. Text only; the file is not edited. */
export interface Suggestion { file: string; kind: NodeVersionKind | 'types-node'; text: string }
export interface CiReference { file: string; kind: 'github-actions' | 'jenkins' | 'gitlab-ci'; versions: string[] }
export interface ProcessManagerRef { file: string; kind: 'pm2' | 'systemd'; interpreter?: string; referencesNode?: boolean; usesNvm?: boolean }

export interface ScanReport {
  nodeVersions: NodeVersionSource[];
  hasTypescript: boolean;
  frameworks: string[];
  packageManager: string | null;
  files: string[];
  moduleType: 'module' | 'commonjs' | null;
  ci: CiReference[];
  processManagers: ProcessManagerRef[];
  nativeHints: string[];
  generatedDirs: string[];
  warnings: string[];
  /** Status of each configuration file the scan parses (package.json, workflows, compose): ok, skipped (absent) or error (cannot be parsed). */
  fileStatus: FileStatus[];
  /** engines.node classified as a plain major, a range or unusual (T22). Null when package.json declares none. */
  enginesClass: { declared: string; class: VersionClass; major: number | null } | null;
  /** @types/node as declared, and its major (T22). Null when not declared. */
  typesNode: { declared: string; major: number | null; matchesTarget: boolean } | null;
  /** Propose-only text. NEXUS never edits these files. */
  suggestions: Suggestion[];
  /** Places that can pin a Node.js version and that this scan does NOT read. */
  notScanned: string[];
  /** Whether the declared Node majors can move to Node 24. Sources are 14 through 23, including 14, 16, 18, 20 and 22. */
  upgrade: { target: number; supportedSources: number[]; declaredMajors: number[]; canUpgradeTo24: boolean };
}

/** Not read by `scan`. Said out loud so a clean scan is never mistaken for full coverage. */
export const NOT_SCANNED = ['Kubernetes manifests', 'Helm charts', 'Terraform', 'AWS CloudFormation', 'Azure DevOps pipelines', 'Bamboo', 'TeamCity'];

const IGNORE = ['**/node_modules/**', '**/.git/**'];
const FG = { ignore: IGNORE, followSymbolicLinks: false, dot: true } as const;

/** Packages that commonly contain native code or prebuilt binaries. A lead for review, not proof. */
export const NATIVE_HINTS = [
  'bcrypt', 'sharp', 'canvas', 'sqlite3', 'better-sqlite3', 'node-sass', 'grpc', 'node-rdkafka', 'oracledb',
  'ibm_db', 'ibmmq', 'pkcs11js', 'graphene-pk11', 'kerberos', 'node-gyp', 'node-pre-gyp', '@mapbox/node-pre-gyp',
  'prebuild-install', 'esbuild', 'fibers', 'leveldown', 'argon2', 'cpu-features', 'ssh2',
  // Added in T30 from the dependency research (docs/DEPENDENCY-COMPAT.md): native addons or install-time binary downloads.
  '@confluentinc/kafka-javascript', '@sentry/profiling-node', 'appdynamics', 'pg-native', 'bufferutil', 'utf-8-validate', 'fsevents',
  're2', 'keytar', 'libxmljs', 'libxmljs2', 'lz4', 'zlib-sync', 'node-hid', 'usb', 'farmhash', 'iconv', 'heapdump', 'bignum',
  'node-expat', 'oracle', 'newrelic', 'snappy', 'puppeteer', 'mongodb-memory-server', '@datadog/pprof', '@newrelic/fn-inspect',
];

const readJson = (p: string): any | null => {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
};
const readText = (p: string): string | null => {
  try { return readFileSync(p, 'utf8'); } catch { return null; }
};

/** Collect node versions from a parsed GitHub Actions workflow: node-version, node-version-file, matrix.node(-version). */
function collectWorkflowVersions(obj: unknown, out: string[], inMatrix = false): void {
  if (Array.isArray(obj)) { for (const v of obj) collectWorkflowVersions(v, out, inMatrix); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const isVersionKey = k === 'node-version' || (inMatrix && (k === 'node' || k === 'node-version'));
    if (isVersionKey) {
      for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' || typeof x === 'number') out.push(String(x));
    } else if (k === 'node-version-file' && typeof v === 'string') {
      out.push(`file:${v}`);
    } else {
      collectWorkflowVersions(v, out, k === 'matrix');
    }
  }
}

function jenkinsVersions(text: string): string[] {
  const found = new Set<string>();
  const patterns: RegExp[] = [
    /\bnodejs\s*\(?\s*(?:nodeJSInstallationName\s*:\s*)?['"]([^'"]+)['"]/g,
    /\bNODE_VERSION\s*=\s*['"]?([\w.\-]+)/g,
    /\bnode:(\d[\w.\-]*)/g,
    /\bnvm use\s+([\w.\-/]+)/g,
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) found.add(m[1]);
  return [...found];
}

export async function scanProject(rootDir: string): Promise<ScanReport> {
  const fileStatus: FileStatus[] = [];
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = readJson(pkgPath);
  fileStatus.push(!existsSync(pkgPath) ? { file: 'package.json', status: 'skipped', reason: 'not found' } : pkg ? { file: 'package.json', status: 'ok' } : { file: 'package.json', status: 'error', reason: 'not valid JSON' });
  const nodeVersions: NodeVersionSource[] = [];
  const warnings: string[] = [];
  if (!pkg) warnings.push('package.json not found or not valid JSON');

  // Node.js version: engines.node ONLY (never engines.npm), plus other declared sources.
  if (pkg?.engines?.node) nodeVersions.push({ file: 'package.json (engines.node)', declared: String(pkg.engines.node), kind: 'engines' });
  for (const [f, kind] of [['.nvmrc', 'nvmrc'], ['.node-version', 'node-version']] as const) {
    const t = readText(path.join(rootDir, f))?.split(/\r?\n/).find((l) => l.trim());
    if (t) nodeVersions.push({ file: f, declared: t.trim(), kind });
  }
  // asdf / mise: "nodejs 18.19.0" (or "node 18.19.0"). Only the first version on the line is read.
  for (const line of (readText(path.join(rootDir, '.tool-versions')) ?? '').split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').trim().match(/^(?:nodejs|node)\s+(\S+)/);
    if (m) nodeVersions.push({ file: '.tool-versions', declared: m[1], kind: 'tool-versions' });
  }
  const dockerfiles = (await fg(['**/Dockerfile*'], { cwd: rootDir, ...FG })).sort();
  for (const d of dockerfiles) {
    for (const line of (readText(path.join(rootDir, d)) ?? '').split(/\r?\n/)) {
      const m = line.match(/^\s*FROM\s+(?:--\S+\s+)*\S*\bnode:(\S+)/i);
      if (m) nodeVersions.push({ file: d, declared: m[1], kind: 'dockerfile' });
    }
  }
  // docker-compose: services.*.image such as node:18-alpine
  for (const c of (await fg(['**/{docker-compose,compose}*.{yml,yaml}'], { cwd: rootDir, ...FG })).sort()) {
    const text = readText(path.join(rootDir, c));
    if (!text) continue;
    try {
      const doc = parseYaml(text) as { services?: Record<string, { image?: unknown }> } | null;
      for (const svc of Object.values(doc?.services ?? {})) {
        const m = typeof svc?.image === 'string' ? svc.image.match(/(?:^|\/)node:(\S+)$/) : null;
        if (m) nodeVersions.push({ file: c, declared: m[1], kind: 'compose' });
      }
      fileStatus.push({ file: c, status: 'ok' });
    } catch { warnings.push(`could not parse YAML: ${c}`); fileStatus.push({ file: c, status: 'error', reason: 'not valid YAML' }); }
  }

  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies } as Record<string, string>;
  const frameworks: string[] = [];
  if (deps['express']) frameworks.push('Express');
  if (deps['@nestjs/core']) frameworks.push('NestJS');
  if (deps['fastify']) frameworks.push('Fastify');

  const lock: Array<[string, string]> = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm']];
  const packageManager = lock.find(([f]) => existsSync(path.join(rootDir, f)))?.[1] ?? null;

  // CI references
  const ci: CiReference[] = [];
  const workflows = (await fg(['.github/workflows/*.{yml,yaml}'], { cwd: rootDir, ...FG })).sort();
  for (const w of workflows) {
    const text = readText(path.join(rootDir, w));
    if (!text) continue;
    const versions: string[] = [];
    try { collectWorkflowVersions(parseYaml(text), versions); fileStatus.push({ file: w, status: 'ok' }); } catch { warnings.push(`could not parse YAML: ${w}`); fileStatus.push({ file: w, status: 'error', reason: 'not valid YAML' }); }
    ci.push({ file: w, kind: 'github-actions', versions: [...new Set(versions)] });
  }
  for (const j of (await fg(['**/Jenkinsfile*'], { cwd: rootDir, ...FG })).sort()) {
    ci.push({ file: j, kind: 'jenkins', versions: jenkinsVersions(readText(path.join(rootDir, j)) ?? '') });
  }
  if (existsSync(path.join(rootDir, '.gitlab-ci.yml'))) {
    const vs = [...new Set([...(readText(path.join(rootDir, '.gitlab-ci.yml')) ?? '').matchAll(/\bnode:(\d[\w.\-]*)/g)].map((m) => m[1]))];
    ci.push({ file: '.gitlab-ci.yml', kind: 'gitlab-ci', versions: vs });
  }

  // Process managers (paths and flags only; no environment values are read or reported)
  const processManagers: ProcessManagerRef[] = [];
  for (const f of (await fg(['**/{ecosystem,pm2}.config.{js,cjs,mjs,json}'], { cwd: rootDir, ...FG })).sort()) {
    const interp = (readText(path.join(rootDir, f)) ?? '').match(/\binterpreter\s*['"]?\s*:\s*['"]([^'"]+)['"]/);
    processManagers.push({ file: f, kind: 'pm2', ...(interp ? { interpreter: interp[1] } : {}) });
  }
  for (const f of (await fg(['**/*.service'], { cwd: rootDir, ...FG })).sort()) {
    const execLines = (readText(path.join(rootDir, f)) ?? '').split(/\r?\n/).filter((l) => /^\s*ExecStart\s*=/.test(l));
    processManagers.push({
      file: f, kind: 'systemd',
      referencesNode: execLines.some((l) => /\b(node|npm|pm2)\b/.test(l)),
      usesNvm: execLines.some((l) => /nvm/i.test(l)),
    });
  }

  const nativeHints = NATIVE_HINTS.filter((n) => Object.prototype.hasOwnProperty.call(deps, n)).sort();
  const generatedDirs = ['dist', 'build', 'coverage'].filter((d) => existsSync(path.join(rootDir, d)));

  // Compare by leading major number so '>=18', '18' and '18-alpine' count as consistent.
  const distinct = new Set(nodeVersions.map((v) => v.declared.match(/\d+/)?.[0] ?? v.declared));
  if (nodeVersions.length === 0) warnings.push('no Node.js version declared in package.json, .nvmrc, .node-version or a Dockerfile');
  if (distinct.size > 1) warnings.push('Node.js versions declared in different places name different major versions; confirm which one production uses');
  if (packageManager === null && pkg) warnings.push('no lockfile found');

  const files = (await fg(['**/*.{js,ts,json,yml}'], { cwd: rootDir, onlyFiles: true, ignore: IGNORE, followSymbolicLinks: false })).sort();
  const moduleType = pkg?.type === 'module' ? 'module' : pkg?.type === 'commonjs' ? 'commonjs' : null;
  const declaredMajors = [...new Set(nodeVersions.map((v) => {
    const m = v.declared.match(/\d+/);
    return m ? Number(m[0]) : null;
  }).filter((n): n is number => n !== null))].sort((a, b) => a - b);
  for (const m of declaredMajors) {
    if (!SUPPORTED_SOURCE_MAJORS.includes(m) && m !== SUPPORTED_TARGET_MAJOR) {
      warnings.push(`Node.js major ${m} is outside the supported upgrade path (14 through 23, to 24)`);
    }
  }
  const upgrade = {
    target: SUPPORTED_TARGET_MAJOR,
    supportedSources: SUPPORTED_SOURCE_MAJORS,
    declaredMajors,
    canUpgradeTo24: declaredMajors.length > 0 && declaredMajors.every((m) => SUPPORTED_SOURCE_MAJORS.includes(m)),
  };
  const target = SUPPORTED_TARGET_MAJOR;
  const enginesSource = nodeVersions.find((v) => v.kind === 'engines');
  const enginesClass = enginesSource ? (() => { const r = resolveDeclared(enginesSource.declared); return { declared: enginesSource.declared, class: r.class, major: r.major }; })() : null;
  const typesDeclared = typeof pkg?.dependencies?.['@types/node'] === 'string' ? pkg.dependencies['@types/node'] : typeof pkg?.devDependencies?.['@types/node'] === 'string' ? pkg.devDependencies['@types/node'] : null;
  const typesNode = typesDeclared === null ? null : (() => { const major = resolveDeclared(typesDeclared).major; return { declared: typesDeclared as string, major, matchesTarget: major === target }; })();
  const suggestions: Suggestion[] = [];
  for (const v of nodeVersions) {
    const major = resolveDeclared(v.declared).major;
    if (major !== null && major < target) {
      suggestions.push({ file: v.file, kind: v.kind, text: `Proposed: change the declared Node.js version "${v.declared}" to a Node ${target} value when the service moves to Node ${target}. NEXUS does not edit this file.` });
    }
  }
  if (typesNode && !typesNode.matchesTarget) {
    suggestions.push({ file: 'package.json', kind: 'types-node', text: `Proposed: @types/node is declared as "${typesNode.declared}" (major ${typesNode.major ?? 'unknown'}); use a version matching Node ${target} so type checks see the Node ${target} API. NEXUS does not edit package.json.` });
  }
  return {
    nodeVersions, hasTypescript: existsSync(path.join(rootDir, 'tsconfig.json')), frameworks, packageManager, files,
    moduleType, ci, processManagers, nativeHints, generatedDirs, warnings, upgrade,
    fileStatus, enginesClass, typesNode, suggestions, notScanned: NOT_SCANNED,
  };
}
