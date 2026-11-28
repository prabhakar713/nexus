import semver from 'semver';
import { configKind, type ConfigFinding } from './config-rules.js';
import { REPORTED_BY_NX_R044, flagsIn } from './t38-flags.js';
import { T38_RULES } from './t38-rules.js';

/**
 * T38 text rules for configuration files: NX-R052 (package.json tooling fingerprint) and the configuration half of NX-R056 (removed Node
 * flags in PM2 files, compose files and Kubernetes or Helm manifests). Pure functions of one file's text. A finding carries a line number
 * and a fixed message, never the matching text, and `.env` files are never read (they are not in any glob).
 */

/**
 * Extra glob patterns (fast-glob) for Kubernetes and Helm manifests, read for NX-R056 only. The integrator appends them to CONFIG_GLOB.
 * Narrow on purpose: an arbitrary YAML file is not read.
 */
export const T38_CONFIG_GLOB: string[] = [
  '**/{k8s,kubernetes,manifests,deploy,deployment,deployments,helm,charts,openshift,kustomize}/**/*.{yml,yaml}',
  '**/*{deployment,statefulset,daemonset,cronjob,rollout}*.{yml,yaml}',
];

const K8S_PATH = /(?:^|\/)(?:k8s|kubernetes|manifests|deploy|deployment|deployments|helm|charts|openshift|kustomize)\/.*\.ya?ml$|(?:^|\/)[^/]*(?:deployment|statefulset|daemonset|cronjob|rollout)[^/]*\.ya?ml$/i;

type T38Kind = 'package-json' | 'pm2' | 'compose' | 'k8s';
function t38Kind(rel: string): T38Kind | null {
  const posix = rel.replace(/\\/g, '/');
  const k = configKind(posix);
  if (k === 'package-json' || k === 'pm2' || k === 'compose') return k;
  if (k === null && K8S_PATH.test(posix)) return 'k8s';
  return null;
}

const ruleMeta = (id: string) => {
  const r = T38_RULES.find((x) => x.id === id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
};

// ---- NX-R052: tooling that predates Node 16 and later -------------------------------------------------------------------------

/**
 * Tools whose declared range starts below the given major. The thresholds are a JUDGEMENT about Node 14 era tooling, not a measured
 * result and not a compatibility database (see the rule's limitations). Every other tool is silent.
 */
export const TOOLING_THRESHOLDS: Readonly<Record<string, number>> = {
  jest: 27, 'ts-jest': 27, 'ts-node': 10, mocha: 9, webpack: 5, 'webpack-cli': 4,
};

function scanTooling(text: string, lines: string[], out: ConfigFinding[]): void {
  let pkg: unknown;
  try { pkg = JSON.parse(text); } catch { return; }
  if (pkg === null || typeof pkg !== 'object') return;
  const r = ruleMeta('NX-R052');
  for (const section of ['dependencies', 'devDependencies']) {
    const deps = (pkg as Record<string, unknown>)[section];
    if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) continue;
    const sectionLine = Math.max(0, lines.findIndex((l) => l.includes(`"${section}"`)));
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      const threshold = Object.hasOwn(TOOLING_THRESHOLDS, name) ? TOOLING_THRESHOLDS[name] : undefined;
      if (threshold === undefined || typeof range !== 'string') continue;
      const trimmed = range.trim();
      if (trimmed === '' || trimmed === '*' || trimmed === 'x' || trimmed === 'latest' || semver.validRange(trimmed) === null) continue;
      let major: number;
      try { const min = semver.minVersion(trimmed); if (!min || (min.major === 0 && min.minor === 0 && min.patch === 0)) continue; major = min.major; } catch { continue; }
      if (major >= threshold) continue;
      const rel = lines.slice(sectionLine).findIndex((l) => l.includes(`"${name}"`));
      out.push({ line: sectionLine + (rel === -1 ? 0 : rel) + 1, ruleId: r.id, severity: r.severity, message: r.message, confidence: 'UNPROVEN' });
    }
  }
}

// ---- NX-R056: removed flags in PM2, compose and Kubernetes files --------------------------------------------------------------------

const FLAG_MESSAGE = 'A Node.js flag that Node 24 rejects at start-up (exit code 9, executed on 24.22.3 on the command line and in NODE_OPTIONS) is set in this deployment file. The process or container will not start. Do not just delete a --no-experimental-* flag: removing it turns the feature on, so a deliberate opt-out becomes an opt-in. Decide per flag, and test the start-up on the target image.';

function isComment(kind: T38Kind, trimmed: string): boolean {
  if (kind === 'pm2') return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('#');
  return trimmed.startsWith('#');
}

function scanRemovedFlags(kind: T38Kind, lines: string[], out: ConfigFinding[]): void {
  const r = ruleMeta('NX-R056');
  const skip = kind === 'pm2' || kind === 'compose' ? REPORTED_BY_NX_R044 : [];
  lines.forEach((raw, i) => {
    const trimmed = raw.trim();
    if (trimmed === '' || isComment(kind, trimmed)) return;
    if (flagsIn(raw, skip).length > 0) out.push({ line: i + 1, ruleId: r.id, severity: r.severity, message: FLAG_MESSAGE, confidence: 'REVIEW' });
  });
}

/** Findings of the T38 text rules for one configuration file. Lines are 1-based. A file kind none of them reads returns an empty list. */
export function analyseT38Config(rel: string, text: string): ConfigFinding[] {
  const kind = t38Kind(rel);
  if (!kind) return [];
  const lines = text.split(/\r?\n/);
  const out: ConfigFinding[] = [];
  if (kind === 'package-json') scanTooling(text, lines, out);
  else scanRemovedFlags(kind, lines, out);
  return out.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
}
