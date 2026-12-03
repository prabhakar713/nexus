import fg from 'fast-glob';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { configKind, readConfigText } from '../core/config-read.js';
import { MAX_FILE_BYTES } from '../core/files.js';
import { parseYamlBounded } from '../core/yaml-parse.js';
import { SUPPORTED_SOURCE_MAJORS, SUPPORTED_TARGET_MAJOR } from '../kb/index.js';
import { resolveDeclared, type VersionClass } from '../core/node-version.js';
import type { FileStatus } from '../core/files.js';

export type NodeVersionKind = 'engines' | 'nvmrc' | 'node-version' | 'tool-versions' | 'dockerfile' | 'compose' | 'k8s';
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
  /** Root package.json script names. Empty when package.json has no scripts object. */
  scriptNames: string[];
  /** Workspace globs from package.json workspaces or pnpm-workspace.yaml. */
  workspaces: string[];
  /** Every lockfile that is a real file. packageManager is still chosen by precedence. */
  lockfiles: Array<{ file: string; manager: 'pnpm' | 'yarn' | 'npm' }>;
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
export const NOT_SCANNED = ['Terraform', 'AWS CloudFormation', 'Azure DevOps pipelines', 'Bamboo', 'TeamCity'];

/** Same paths as detect T38: a Kubernetes or Helm file, not an arbitrary YAML file. */
export const K8S_GLOB = [
  '**/{k8s,kubernetes,manifests,deploy,deployment,deployments,helm,charts,openshift,kustomize}/**/*.{yml,yaml}',
  '**/*{deployment,statefulset,daemonset,cronjob,rollout}*.{yml,yaml}',
];

/** Node image pins in a manifest. A Helm template line (it contains `{{`) is skipped: the value is not a version. */
export function k8sNodePins(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || trimmed.includes('{{')) continue;
    const image = trimmed.match(/(?:image|baseImage)\s*:\s*["']?(?:[^\s"']+\/)?node:([^\s"']+)/i);
    if (image) { found.push(image[1]!); continue; }
    const ver = trimmed.match(/nodeVersion\s*:\s*["']?(\d+(?:\.\d+){0,2}[\w.\-]*)/i);
    if (ver) found.push(ver[1]!);
  }
  return found;
}

const IGNORE = ['**/node_modules/**', '**/.git/**'];
const IGNORE_GENERATED = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/vendor/**'];
const FG = { ignore: IGNORE, followSymbolicLinks: false, dot: true } as const;
const FG_MANIFEST = { ignore: IGNORE_GENERATED, followSymbolicLinks: false, dot: true } as const;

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

/**
 * Text of a config file. A symbolic link is recorded as skipped and is not opened.
 * Missing and unreadable files return null without a status row (callers already treat those as absent).
 */
function configText(abs: string, rel: string, fileStatus: FileStatus[], warnings: string[]): string | null {
  const r = readConfigText(abs, MAX_FILE_BYTES);
  if (r.status === 'too-large') {
    fileStatus.push({ file: rel, status: 'skipped', reason: 'larger than 2 MiB' });
    warnings.push(`${rel} is larger than 2 MiB and was not read`);
    return null;
  }
  if (r.status === 'ok') return r.text;
  if (r.status === 'symlink') {
    fileStatus.push({ file: rel, status: 'skipped', reason: 'symbolic link' });
    warnings.push(`${rel} is a symbolic link and was not read`);
  }
  return null;
}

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

/** A version pin is a short line. A longer line is skipped so a space-filled line cannot stall the scan. */
const MAX_SCAN_LINE = 4096;

function jenkinsVersions(text: string): string[] {
  const found = new Set<string>();
  const patterns: RegExp[] = [
    /\bnodejs\s{0,20}\(?\s{0,20}(?:nodeJSInstallationName\s{0,20}:\s{0,20})?['"]([^'"]+)['"]/g,
    /\bNODE_VERSION\s{0,20}=\s{0,20}['"]?([\w.\-]+)/g,
    /\bnode:(\d[\w.\-]*)/g,
    /\bnvm use\s{1,20}([\w.\-/]+)/g,
  ];
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_SCAN_LINE) continue;
    for (const re of patterns) for (const m of line.matchAll(re)) found.add(m[1]);
  }
  return [...found];
}

export async function scanProject(rootDir: string): Promise<ScanReport> {
  const fileStatus: FileStatus[] = [];
  const pkgPath = path.join(rootDir, 'package.json');
  const pkgRead = readConfigText(pkgPath, MAX_FILE_BYTES);
  let pkg: any = null;
  const nodeVersions: NodeVersionSource[] = [];
  const warnings: string[] = [];
  if (pkgRead.status === 'missing') {
    fileStatus.push({ file: 'package.json', status: 'skipped', reason: 'not found' });
    warnings.push('package.json not found or not valid JSON');
  } else if (pkgRead.status === 'symlink') {
    fileStatus.push({ file: 'package.json', status: 'skipped', reason: 'symbolic link' });
    warnings.push('package.json is a symbolic link and was not read');
  } else if (pkgRead.status === 'too-large') {
    fileStatus.push({ file: 'package.json', status: 'skipped', reason: 'larger than 2 MiB' });
    warnings.push('package.json is larger than 2 MiB and was not read');
  } else if (pkgRead.status === 'ok') {
    try {
      const parsed = JSON.parse(pkgRead.text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      pkg = parsed;
      fileStatus.push({ file: 'package.json', status: 'ok' });
    } catch {
      fileStatus.push({ file: 'package.json', status: 'error', reason: 'not valid JSON' });
      warnings.push('package.json not found or not valid JSON');
    }
  } else {
    fileStatus.push({ file: 'package.json', status: 'error', reason: 'not valid JSON' });
    warnings.push('package.json not found or not valid JSON');
  }

  // Node.js version: engines.node ONLY (never engines.npm), plus other declared sources (root and nested).
  const moduleTypes: Array<{ file: string; type: 'module' | 'commonjs' }> = [];
  const noteType = (file: string, value: unknown): void => {
    if (value === 'module' || value === 'commonjs') moduleTypes.push({ file, type: value });
  };
  noteType('package.json', pkg?.type);
  if (pkg?.engines?.node) nodeVersions.push({ file: 'package.json (engines.node)', declared: String(pkg.engines.node), kind: 'engines' });
  for (const rel of (await fg(['**/package.json'], { cwd: rootDir, ...FG_MANIFEST })).sort()) {
    if (rel === 'package.json') continue;
    const text = configText(path.join(rootDir, rel), rel, fileStatus, warnings);
    if (text === null) continue;
    try {
      const parsed = JSON.parse(text) as { engines?: { node?: unknown }; type?: unknown } | null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (parsed.engines?.node) nodeVersions.push({ file: `${rel} (engines.node)`, declared: String(parsed.engines.node), kind: 'engines' });
        noteType(rel, parsed.type);
      }
      fileStatus.push({ file: rel, status: 'ok' });
    } catch {
      fileStatus.push({ file: rel, status: 'error', reason: 'not valid JSON' });
      warnings.push(`${rel} is not valid JSON`);
    }
  }
  for (const [pattern, rootFile, kind] of [['**/.nvmrc', '.nvmrc', 'nvmrc'], ['**/.node-version', '.node-version', 'node-version']] as const) {
    const matched = (await fg([pattern], { cwd: rootDir, ...FG_MANIFEST })).sort();
    if (!matched.includes(rootFile)) configText(path.join(rootDir, rootFile), rootFile, fileStatus, warnings);
    for (const rel of matched) {
      const t = configText(path.join(rootDir, rel), rel, fileStatus, warnings)?.split(/\r?\n/).find((l) => l.trim());
      if (t) nodeVersions.push({ file: rel, declared: t.trim(), kind });
    }
  }
  // asdf / mise: "nodejs 18.19.0" (or "node 18.19.0"). Only the first version on the line is read.
  const matchedTool = (await fg(['**/.tool-versions'], { cwd: rootDir, ...FG_MANIFEST })).sort();
  if (!matchedTool.includes('.tool-versions')) configText(path.join(rootDir, '.tool-versions'), '.tool-versions', fileStatus, warnings);
  for (const rel of matchedTool) {
    for (const line of (configText(path.join(rootDir, rel), rel, fileStatus, warnings) ?? '').split(/\r?\n/)) {
      const m = line.replace(/#.*/, '').trim().match(/^(?:nodejs|node)\s+(\S+)/);
      if (m) nodeVersions.push({ file: rel, declared: m[1], kind: 'tool-versions' });
    }
  }
  const dockerfiles = (await fg(['**/Dockerfile*'], { cwd: rootDir, ...FG })).sort();
  for (const d of dockerfiles) {
    for (const line of (configText(path.join(rootDir, d), d, fileStatus, warnings) ?? '').split(/\r?\n/)) {
      if (line.length > MAX_SCAN_LINE) continue;
      const m = line.match(/^\s{0,20}FROM\s{1,20}(?:--\S+\s{1,20})*\S*\bnode:(\S+)/i);
      if (m) nodeVersions.push({ file: d, declared: m[1], kind: 'dockerfile' });
    }
  }
  // docker-compose: services.*.image such as node:18-alpine
  for (const c of (await fg(['**/{docker-compose,compose}*.{yml,yaml}'], { cwd: rootDir, ...FG })).sort()) {
    const text = configText(path.join(rootDir, c), c, fileStatus, warnings);
    if (!text) continue;
    try {
      const doc = parseYamlBounded(text) as { services?: Record<string, { image?: unknown }> } | null;
      for (const svc of Object.values(doc?.services ?? {})) {
        const m = typeof svc?.image === 'string' ? svc.image.match(/(?:^|\/)node:(\S+)$/) : null;
        if (m) nodeVersions.push({ file: c, declared: m[1], kind: 'compose' });
      }
      fileStatus.push({ file: c, status: 'ok' });
      } catch { warnings.push(`could not parse YAML: ${c}`); fileStatus.push({ file: c, status: 'error', reason: 'not valid YAML' }); }
  }
  const seenManifests = new Set<string>();
  for (const f of (await fg(K8S_GLOB, { cwd: rootDir, ...FG })).sort()) {
    if (seenManifests.has(f)) continue;
    seenManifests.add(f);
    const text = configText(path.join(rootDir, f), f, fileStatus, warnings);
    if (text === null) continue;
    for (const declared of k8sNodePins(text)) nodeVersions.push({ file: f, declared, kind: 'k8s' });
    fileStatus.push({ file: f, status: 'ok' });
  }

  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies } as Record<string, string>;
  const frameworks: string[] = [];
  if (deps['express']) frameworks.push('Express');
  if (deps['@nestjs/core']) frameworks.push('NestJS');
  if (deps['fastify']) frameworks.push('Fastify');
  if (deps['koa']) frameworks.push('Koa');
  if (deps['next']) frameworks.push('Next.js');
  if (deps['@hapi/hapi']) frameworks.push('Hapi');
  if (deps['jest']) frameworks.push('Jest');
  if (deps['vitest']) frameworks.push('Vitest');
  if (deps['mocha']) frameworks.push('Mocha');
  if (deps['webpack']) frameworks.push('Webpack');
  if (deps['esbuild']) frameworks.push('esbuild');
  if (deps['typescript']) frameworks.push('TypeScript');

  const lock: Array<[string, 'pnpm' | 'yarn' | 'npm']> = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['package-lock.json', 'npm'],
    ['npm-shrinkwrap.json', 'npm'],
  ];
  const lockfiles: Array<{ file: string; manager: 'pnpm' | 'yarn' | 'npm' }> = [];
  for (const [file, manager] of lock) {
    const kind = configKind(path.join(rootDir, file));
    if (kind === 'symlink') {
      fileStatus.push({ file, status: 'skipped', reason: 'symbolic link' });
      warnings.push(`${file} is a symbolic link and was not read`);
    } else if (kind === 'file') lockfiles.push({ file, manager });
  }
  const lockPm = lockfiles[0]?.manager ?? null;
  const declaredPm = typeof pkg?.packageManager === 'string'
    ? pkg.packageManager.split('@')[0] ?? null
    : null;
  const packageManager = lockPm ?? (declaredPm && ['npm', 'yarn', 'pnpm', 'bun'].includes(declaredPm) ? declaredPm : null);

  // CI references
  const ci: CiReference[] = [];
  const workflows = (await fg(['.github/workflows/*.{yml,yaml}'], { cwd: rootDir, ...FG })).sort();
  for (const w of workflows) {
    const text = configText(path.join(rootDir, w), w, fileStatus, warnings);
    if (!text) continue;
    const versions: string[] = [];
    try { collectWorkflowVersions(parseYamlBounded(text), versions); fileStatus.push({ file: w, status: 'ok' }); } catch { warnings.push(`could not parse YAML: ${w}`); fileStatus.push({ file: w, status: 'error', reason: 'not valid YAML' }); }
    ci.push({ file: w, kind: 'github-actions', versions: [...new Set(versions)] });
  }
  for (const j of (await fg(['**/Jenkinsfile*'], { cwd: rootDir, ...FG })).sort()) {
    const text = configText(path.join(rootDir, j), j, fileStatus, warnings);
    if (text === null) continue;
    ci.push({ file: j, kind: 'jenkins', versions: jenkinsVersions(text) });
  }
  const gitlabText = configText(path.join(rootDir, '.gitlab-ci.yml'), '.gitlab-ci.yml', fileStatus, warnings);
  if (gitlabText !== null) {
    const vs = [...new Set([...gitlabText.matchAll(/\bnode:(\d[\w.\-]*)/g)].map((m) => m[1]))];
    ci.push({ file: '.gitlab-ci.yml', kind: 'gitlab-ci', versions: vs });
  }

  // Process managers (paths and flags only; no environment values are read or reported)
  const processManagers: ProcessManagerRef[] = [];
  for (const f of (await fg(['**/{ecosystem,pm2}.config.{js,cjs,mjs,json}'], { cwd: rootDir, ...FG })).sort()) {
    const text = configText(path.join(rootDir, f), f, fileStatus, warnings);
    if (text === null) continue;
    const interp = text.match(/\binterpreter\s*['"]?\s*:\s*['"]([^'"]+)['"]/);
    processManagers.push({ file: f, kind: 'pm2', ...(interp ? { interpreter: interp[1] } : {}) });
  }
  for (const f of (await fg(['**/*.service'], { cwd: rootDir, ...FG })).sort()) {
    const text = configText(path.join(rootDir, f), f, fileStatus, warnings);
    if (text === null) continue;
    const execLines = text.split(/\r?\n/).filter((l) => /^\s*ExecStart\s*=/.test(l));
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
  if (lockfiles.length > 1) {
    warnings.push(`more than one lockfile (${lockfiles.map((l) => l.file).join(', ')}); packageManager is ${packageManager} by file precedence, not proof of which tool installed the tree`);
  }
  if (declaredPm && lockPm && declaredPm !== lockPm) {
    warnings.push(`package.json packageManager is ${declaredPm} but the lockfile precedence selected ${lockPm}`);
  }
  const distinctTypes = new Set(moduleTypes.map((m) => m.type));
  if (distinctTypes.size > 1) {
    warnings.push(`package.json type fields disagree (${moduleTypes.map((m) => `${m.file}=${m.type}`).join(', ')}); do not treat the root type as the module system of every package`);
  }

  const workspaceGlobs: string[] = [];
  const ws: unknown = pkg?.workspaces;
  if (Array.isArray(ws)) {
    for (const g of ws) if (typeof g === 'string' && g.trim()) workspaceGlobs.push(g);
  } else if (ws && typeof ws === 'object' && Array.isArray((ws as { packages?: unknown }).packages)) {
    for (const g of (ws as { packages: unknown[] }).packages) if (typeof g === 'string' && g.trim()) workspaceGlobs.push(g);
  }
  const pnpmWs = configText(path.join(rootDir, 'pnpm-workspace.yaml'), 'pnpm-workspace.yaml', fileStatus, warnings);
  if (pnpmWs) {
    try {
      const doc = parseYamlBounded(pnpmWs) as { packages?: unknown } | null;
      fileStatus.push({ file: 'pnpm-workspace.yaml', status: 'ok' });
      if (Array.isArray(doc?.packages)) for (const g of doc.packages) if (typeof g === 'string' && g.trim() && !workspaceGlobs.includes(g)) workspaceGlobs.push(g);
    } catch {
      warnings.push('could not parse YAML: pnpm-workspace.yaml');
      fileStatus.push({ file: 'pnpm-workspace.yaml', status: 'error', reason: 'not valid YAML' });
    }
  }
  const scriptNames = pkg?.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
    ? Object.keys(pkg.scripts as Record<string, unknown>).sort()
    : [];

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
    moduleType, scriptNames, workspaces: workspaceGlobs, lockfiles, ci, processManagers, nativeHints, generatedDirs, warnings, upgrade,
    fileStatus, enginesClass, typesNode, suggestions, notScanned: NOT_SCANNED,
  };
}
