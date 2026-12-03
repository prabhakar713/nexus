export type PackageHygieneKind = 'redundant-dependency' | 'relocated-or-eol-package';

export interface PackageHygieneFinding {
  kind: PackageHygieneKind;
  packageName: string;
  section?: string;
  replacement?: string;
  reason: string;
}

const RELOCATED_OR_EOL: Record<string, string> = {
  'aws-sdk': '@aws-sdk/client-*',
  request: 'undici / fetch',
  'request-promise': 'undici / fetch',
  'request-promise-native': 'undici / fetch',
  tslint: 'eslint',
  'node-uuid': 'uuid / crypto.randomUUID',
};

/**
 * Pure `package.json` hygiene checker for redundant and relocated/EOL dependencies.
 * Adapted from OpenRewrite rewrite-java-dependencies (`RelocatedDependencyCheck`, `RemoveRedundantDependencies`).
 */
export function inspectPackageJsonHygiene(rawJson: string): PackageHygieneFinding[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const pkg = parsed as Record<string, unknown>;

  const deps = (pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}) as Record<string, unknown>;
  const devDeps = (pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {}) as Record<string, unknown>;

  const findings: PackageHygieneFinding[] = [];

  for (const name of Object.keys(deps).sort()) {
    if (Object.prototype.hasOwnProperty.call(devDeps, name)) {
      findings.push({
        kind: 'redundant-dependency',
        packageName: name,
        section: 'dependencies+devDependencies',
        reason: 'declared-in-both-dependencies-and-devDependencies',
      });
    }
  }

  for (const [section, map] of [['dependencies', deps], ['devDependencies', devDeps]] as const) {
    for (const name of Object.keys(map).sort()) {
      const replacement = RELOCATED_OR_EOL[name];
      if (replacement) {
        findings.push({
          kind: 'relocated-or-eol-package',
          packageName: name,
          section,
          replacement,
          reason: 'relocated-or-eol-npm-package',
        });
      }
    }
  }

  return findings;
}
