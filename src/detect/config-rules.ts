import path from 'node:path';
import type { Confidence } from '../core/confidence.js';
import type { Severity } from './rules.js';

/**
 * Text rules for configuration files (T27): command-line flags in scripts, base images and CI runners in Dockerfiles and
 * workflows, package.json exports. Pure functions of one file's text. A finding carries a line number and a fixed message,
 * never the matching text, and `.env` files are never read.
 */
export type ConfigKind = 'package-json' | 'dockerfile' | 'compose' | 'helm' | 'workflow' | 'ci' | 'systemd' | 'pm2' | 'procfile' | 'script';
export interface ConfigFinding { line: number; ruleId: string; severity: Severity; message: string; confidence: Confidence }
export interface ConfigContext {
  /** Does this path (relative to the scanned root, forward slashes) exist? Used for the package.json `main` check only. */
  exists(rel: string): boolean;
}

/** Glob patterns (fast-glob) for the files read as configuration. Dependencies, build output and `.env` files are excluded. */
export const CONFIG_GLOB = [
  '**/package.json', '**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile',
  '**/docker-compose*.{yml,yaml}', '**/compose*.{yml,yaml}', '**/values*.{yml,yaml}', '**/.github/workflows/*.{yml,yaml}', '**/.gitlab-ci.yml', '**/Jenkinsfile*',
  '**/*.service', '**/ecosystem.config.{js,cjs,mjs,json,yml,yaml}', '**/Procfile', '**/*.{sh,bash}',
];
export const CONFIG_IGNORE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.git/**'];

export function configKind(rel: string): ConfigKind | null {
  const posix = rel.replace(/\\/g, '/');
  const base = path.posix.basename(posix);
  const lower = base.toLowerCase();
  if (base === 'package.json') return 'package-json';
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || lower.endsWith('.dockerfile')) return 'dockerfile';
  if (/^(docker-)?compose.*\.ya?ml$/.test(lower)) return 'compose';
  if (/^values.*\.ya?ml$/.test(lower)) return 'helm';
  if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(posix)) return 'workflow';
  if (base === '.gitlab-ci.yml' || base.startsWith('Jenkinsfile')) return 'ci';
  if (lower.endsWith('.service')) return 'systemd';
  if (/^ecosystem\.config\./.test(base)) return 'pm2';
  if (base === 'Procfile') return 'procfile';
  if (/\.(sh|bash)$/.test(lower)) return 'script';
  return null;
}

// ---- command-line flags -----------------------------------------------------------------------------------------------------

interface FlagDef { flag: string; ruleId: string; severity: Severity; message: string }
const STARTUP = 'What Node does at start-up when it meets a removed flag was not confirmed on an official page: test the service start.';
const FLAGS: FlagDef[] = [
  { flag: '--experimental-specifier-resolution', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--experimental-specifier-resolution was removed in Node 19 (v19.0.0 release notes). Code that relied on extensionless relative imports needs file extensions or a loader. ${STARTUP}` },
  { flag: '--no-experimental-fetch', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--no-experimental-fetch was removed in Node 23 (v23.0.0 release notes); global fetch can no longer be turned off. ${STARTUP}` },
  { flag: '--no-experimental-global-customevent', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--no-experimental-global-customevent was removed in Node 23 (v23.0.0 release notes). ${STARTUP}` },
  { flag: '--no-experimental-global-webcrypto', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--no-experimental-global-webcrypto was removed in Node 23 (v23.0.0 release notes). ${STARTUP}` },
  { flag: '--trace-atomics-wait', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--trace-atomics-wait was removed in Node 23 (DEP0165, End-of-Life). Delete it. ${STARTUP}` },
  { flag: '--experimental-permission', ruleId: 'NX-R044', severity: 'requires-testing',
    message: `--experimental-permission was dropped in Node 24 in favour of --permission (v24.0.0 release notes). ${STARTUP}` },
  { flag: '--experimental-transform-types', ruleId: 'NX-R044', severity: 'recommended',
    message: '--experimental-transform-types is removed in Node 26 (v26.0.0 release notes); it still exists in Node 24. Plan the change before moving past 24.' },
  { flag: '--experimental-loader', ruleId: 'NX-R044', severity: 'requires-testing',
    message: 'ESM customization hooks supplied with --experimental-loader run on a dedicated thread since Node 20 and no longer share globals with application code (v20.0.0 release notes); globalPreload was removed. Retest every loader (ts-node/esm, APM, mocks).' },
  { flag: '--loader', ruleId: 'NX-R044', severity: 'requires-testing',
    message: 'ESM customization hooks supplied with --loader run on a dedicated thread since Node 20 and no longer share globals with application code (v20.0.0 release notes); globalPreload was removed. Retest every loader (ts-node/esm, APM, mocks).' },
  { flag: '--openssl-legacy-provider', ruleId: 'NX-R045', severity: 'requires-testing',
    message: '--openssl-legacy-provider is a workaround for OpenSSL 3 rejecting legacy algorithms (md4, DES, RC4 and others; ERR_OSSL_EVP_UNSUPPORTED). Node 24 bundles OpenSSL 3.5; whether the legacy provider loads depends on the build and the container image. Find and replace the code or dependency that needs it; get security sign-off before keeping it.' },
  { flag: '--openssl-config', ruleId: 'NX-R045', severity: 'requires-testing',
    message: '--openssl-config selects an OpenSSL configuration file. Node 24 bundles OpenSSL 3.5 (default security level 2), so provider and cipher settings in that file need a retest on the target image.' },
  { flag: '--tls-min-v1.0', ruleId: 'NX-R045', severity: 'requires-testing',
    message: '--tls-min-v1.0 lowers the minimum TLS version. With OpenSSL 3.5 at security level 2 this may not behave as before; retest against every peer, and get security sign-off before keeping it.' },
  { flag: '--tls-min-v1.1', ruleId: 'NX-R045', severity: 'requires-testing',
    message: '--tls-min-v1.1 lowers the minimum TLS version. With OpenSSL 3.5 at security level 2 this may not behave as before; retest against every peer, and get security sign-off before keeping it.' },
  { flag: '--tls-cipher-list', ruleId: 'NX-R045', severity: 'requires-testing',
    message: '--tls-cipher-list replaces the default cipher list. OpenSSL 3.5 at security level 2 can reject entries that were accepted before; retest TLS handshakes with every peer.' },
  { flag: '--unhandled-rejections', ruleId: 'NX-R034', severity: 'requires-testing',
    message: 'The unhandled-rejections mode is set explicitly. Since Node 15 the default is throw; a service that depended on warn or none needs its promise error handling fixed, not the flag kept without a review.' },
];
const FLAG_RES = FLAGS.map((f) => ({ def: f, re: new RegExp(`(?<![\\w-])${f.flag.replace(/[.]/g, '\\.')}(?![\\w-])`) }));

const isCommentLine = (kind: ConfigKind, trimmed: string): boolean => {
  if (kind === 'pm2') return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('#');
  if (kind === 'package-json') return false;
  return trimmed.startsWith('#') || (kind === 'systemd' && trimmed.startsWith(';')) || (kind === 'ci' && trimmed.startsWith('//'));
};

function scanFlags(kind: ConfigKind, lines: string[], out: ConfigFinding[]): void {
  lines.forEach((raw, i) => {
    const trimmed = raw.trim();
    if (trimmed === '' || isCommentLine(kind, trimmed)) return;
    for (const { def, re } of FLAG_RES) {
      if (re.test(raw)) out.push({ line: i + 1, ruleId: def.ruleId, severity: def.severity, message: def.message, confidence: 'SAFE' });
    }
  });
}

// ---- NX-R047: base images and CI runners ---------------------------------------------------------------------------------------

const GLIBC = 'Official Node.js Linux binaries need glibc 2.28 or newer from Node 18. This image is older (centos:7 and amazonlinux:2 ship older glibc). Move to a newer base image.';
const ALPINE = 'Alpine uses musl. Node.js lists musl as experimental/unofficial for Node 14 to 24 (BUILDING.md), so native addons and glibc-only binaries need testing on this image; the Node binary may be built by the image maintainers. Prefer a Debian slim image for banking workloads unless musl is validated.';
const FLOATING = 'The Node image tag floats across major versions (lts, latest, current or no tag): a rebuild can change the Node major. Pin the major, and pin the digest under the change policy.';

interface FromRef { image: string; tag: string | null; digest: boolean }
function parseFrom(line: string, stages: Set<string>): FromRef | null {
  const m = /^\s*FROM\s+(?:--\S+\s+)*([^\s]+)(?:\s+AS\s+(\S+))?/i.exec(line);
  if (!m) return null;
  const ref = m[1];
  if (m[2]) stages.add(m[2].toLowerCase());
  if (ref.includes('$') || ref.toLowerCase() === 'scratch' || stages.has(ref.toLowerCase())) return null;
  const digest = ref.includes('@');
  const noDigest = ref.split('@')[0];
  const slash = noDigest.lastIndexOf('/');
  const last = noDigest.slice(slash + 1);
  const colon = last.indexOf(':');
  return colon === -1 ? { image: last.toLowerCase(), tag: null, digest } : { image: last.slice(0, colon).toLowerCase(), tag: last.slice(colon + 1).toLowerCase(), digest };
}

function scanDockerfile(lines: string[], out: ConfigFinding[]): void {
  const stages = new Set<string>();
  lines.forEach((raw, i) => {
    if (raw.trim().startsWith('#')) return;
    const varFrom = /^\s*FROM\s+(?:--\S+\s+)*([^\s]+)(?:\s+AS\s+(\S+))?/i.exec(raw);
    if (varFrom && varFrom[1]!.includes('$')) {
      const noDigest = varFrom[1]!.split('@')[0]!;
      const last = noDigest.slice(noDigest.lastIndexOf('/') + 1);
      const colon = last.indexOf(':');
      const img = (colon === -1 ? last : last.slice(0, colon)).toLowerCase();
      if (img === 'node') {
        out.push({
          line: i + 1, ruleId: 'NX-R047',
          severity: /alpine/i.test(varFrom[1]!) ? 'requires-testing' : 'verify',
          confidence: 'REVIEW',
          message: 'Dockerfile FROM tag contains a build variable: confirm the resolved Node version and base OS (Debian slim vs Alpine musl) before upgrading to Node 24.',
        });
      }
      return;
    }
    const f = parseFrom(raw, stages);
    if (!f) return;
    const add = (severity: Severity, message: string) => out.push({ line: i + 1, ruleId: 'NX-R047', severity, message, confidence: 'SAFE' });
    const tag = f.tag ?? '';
    if ((f.image === 'centos' && /^(6|7)([.-]|$)/.test(tag)) || (f.image === 'amazonlinux' && /^(2([.-]|$)|2018)/.test(tag))) { add('must-fix', GLIBC); return; }
    if (/arm\/v7|armv7|armhf/.test(raw)) { add('must-fix', 'There are no prebuilt Node.js binaries for 32-bit armv7 Linux from Node 24 (KB-100). Use a 64-bit platform or plan a source build.'); return; }
    if (tag.includes('alpine') || f.image === 'alpine') { add('requires-testing', ALPINE); return; }
    if (f.image === 'node' && !f.digest && (tag === '' || tag === 'lts' || tag === 'latest' || tag === 'current' || /^lts-/.test(tag))) add('recommended', FLOATING);
  });
}

function scanCiRunners(lines: string[], out: ConfigFinding[]): void {
  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (t.startsWith('#')) return;
    const add = (severity: Severity, message: string) => out.push({ line: i + 1, ruleId: 'NX-R047', severity, message, confidence: 'SAFE' });
    if (/(^|\s|-)(architecture|arch):\s*['"]?(x86|ia32)['"]?\s*$/i.test(t)) add('must-fix', 'There are no prebuilt 32-bit Windows binaries from Node 23 (KB-089); a CI job on this architecture cannot install Node 24.');
    else if (/linux\/arm\/v7|armv7/.test(t)) add('must-fix', 'There are no prebuilt Node.js binaries for 32-bit armv7 Linux from Node 24 (KB-100).');
    else if (/runs-on:\s*['"]?macos-(10\.15|11|12)\b/.test(t)) add('requires-testing', 'Node 24 needs macOS 13.5 or newer (KB-100); this runner image is older.');
  });
}

// ---- NX-R046: package.json -------------------------------------------------------------------------------------------------------

function lineOf(lines: string[], needle: string): number {
  const i = lines.findIndex((l) => l.includes(needle));
  return i === -1 ? 1 : i + 1;
}

function walkExportsMap(node: unknown, lines: string[], out: ConfigFinding[], field: string): void {
  if (Array.isArray(node)) { for (const v of node) walkExportsMap(v, lines, out, field); return; }
  if (node === null) return;
  if (typeof node === 'string') {
    if (node.startsWith('./') && node.includes('//')) {
      out.push({ line: lineOf(lines, JSON.stringify(node)), ruleId: 'NX-R046', severity: 'requires-testing', confidence: 'SAFE',
        message: `A ${field} target contains a double slash (DEP0166, runtime-deprecated). Write the path with single slashes.` });
    }
    return;
  }
  if (typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if ((k.startsWith('./') || k.startsWith('#')) && k.endsWith('/')) {
      out.push({ line: lineOf(lines, JSON.stringify(k)), ruleId: 'NX-R046', severity: 'must-fix', confidence: 'SAFE',
        message: `A ${field} key ends with a slash: folder mappings were removed in Node 17 (DEP0148, End-of-Life). Use a subpath pattern with * instead.` });
    }
    walkExportsMap(v, lines, out, field);
  }
}

function scanPackageJson(rel: string, text: string, lines: string[], ctx: ConfigContext | undefined, out: ConfigFinding[]): void {
  let pkg: unknown;
  try { pkg = JSON.parse(text); } catch { return; }
  if (pkg === null || typeof pkg !== 'object') return;
  const o = pkg as Record<string, unknown>;
  if ('exports' in o) walkExportsMap(o.exports, lines, out, 'exports');
  if ('imports' in o) walkExportsMap(o.imports, lines, out, 'imports');
  // DEP0128: a main that does not resolve while index.js exists next to package.json
  if (typeof o.main === 'string' && ctx) {
    const dir = path.posix.dirname(rel.replace(/\\/g, '/'));
    const at = (p: string) => ctx.exists(dir === '.' ? p : `${dir}/${p}`);
    const main = o.main.replace(/^\.\//, '');
    const resolves = at(main) || at(`${main}.js`) || at(`${main}.json`) || at(`${main}.node`) || at(`${main}/index.js`);
    if (!resolves && at('index.js')) {
      out.push({ line: lineOf(lines, '"main"'), ruleId: 'NX-R046', severity: 'requires-testing', confidence: 'SAFE',
        message: 'The main field points to a file that does not exist while index.js does (DEP0128, runtime-deprecated). Fix main so it names the real entry point.' });
    }
  }
}

function scanHelmValues(lines: string[], out: ConfigFinding[]): void {
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*tag\s*:\s*['"]?([0-9]{2}(?:\.[0-9]+)*[^'"\s#]*)['"]?/.exec(lines[i]!);
    if (!m) continue;
    const tag = m[1]!;
    const major = Number(/^(\d+)/.exec(tag)?.[1] ?? '0');
    if (tag.toLowerCase().includes('alpine') && (major === 0 || (major >= 10 && major < 26))) {
      out.push({ line: i + 1, ruleId: 'NX-R047', severity: 'requires-testing', confidence: 'SAFE', message: ALPINE });
    } else if (major >= 10 && major < 20) {
      out.push({
        line: i + 1,
        ruleId: 'NX-R047',
        severity: 'verify',
        confidence: 'SAFE',
        message: 'Helm values tag pins an EOL Node.js major (< 20); update to a Node 24 tag and verify container startup.',
      });
    }
  }
}

/** Findings for one configuration file. Lines are 1-based. */
export function analyseConfigText(rel: string, text: string, ctx?: ConfigContext): ConfigFinding[] {
  const kind = configKind(rel);
  if (!kind) return [];
  const lines = text.split(/\r?\n/);
  const out: ConfigFinding[] = [];
  scanFlags(kind, lines, out);
  if (kind === 'dockerfile') scanDockerfile(lines, out);
  if (kind === 'helm') scanHelmValues(lines, out);
  if (kind === 'workflow' || kind === 'ci' || kind === 'compose') scanCiRunners(lines, out);
  if (kind === 'package-json') scanPackageJson(rel, text, lines, ctx, out);
  return out.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
}
