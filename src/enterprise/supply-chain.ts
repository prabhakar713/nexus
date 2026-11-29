/**
 * Software Supply-Chain Security Intelligence (Phase 7).
 *
 * Strictly separates verified lockfile/registry facts from heuristic
 * supply-chain risk signals (lifecycle scripts, missing SHA-512 integrity,
 * untrusted registries, and potential dependency confusion).
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readLockfile } from '../core/lockfile.js';

export type SupplyChainSignalKind = 'verified-fact' | 'heuristic-risk';

export interface SupplyChainFinding {
  id: string;
  packageName: string;
  kind: SupplyChainSignalKind;
  category: 'install-script' | 'missing-integrity' | 'untrusted-registry' | 'dependency-confusion';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  message: string;
  remediation: string;
}

export interface SupplyChainSecurityReport {
  schema: 1;
  dir: string;
  totalPackagesInspected: number;
  verifiedFactsCount: number;
  heuristicRisksCount: number;
  findings: SupplyChainFinding[];
}

const TRUSTED_REGISTRY_HOSTS = new Set(['registry.npmjs.org', 'registry.yarnpkg.com']);
const INTERNAL_LOOKING_NAME = /^(?:internal|corp|bank|enbd|private)-/i;

export function analyzeSupplyChainSecurity(dir: string): SupplyChainSecurityReport {
  const absDir = path.resolve(dir);
  const findings: SupplyChainFinding[] = [];
  let seq = 1;
  const add = (
    packageName: string,
    kind: SupplyChainSignalKind,
    category: SupplyChainFinding['category'],
    severity: SupplyChainFinding['severity'],
    message: string,
    remediation: string,
  ) => {
    findings.push({
      id: `SUP-${String(seq++).padStart(3, '0')}`,
      packageName,
      kind,
      category,
      severity,
      message,
      remediation,
    });
  };

  let totalPackages = 0;

  // 1. Inspect lockfile entries if package-lock.json exists
  const lockPath = path.join(absDir, 'package-lock.json');
  if (existsSync(lockPath)) {
    try {
      const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as {
        packages?: Record<string, { version?: string; integrity?: string; resolved?: string; hasInstallScript?: boolean }>;
      };
      const entries = Object.entries(parsed.packages ?? {}).filter(([k]) => k !== '');
      totalPackages = entries.length;
      for (const [pkgPath, meta] of entries) {
        const name = pkgPath.replace(/^.*node_modules\//, '');
        if (meta.hasInstallScript) {
          add(
            name,
            'verified-fact',
            'install-script',
            'HIGH',
            `Package "${name}" declares an npm lifecycle install script (hasInstallScript=true).`,
            'Run npm install with --ignore-scripts or audit the install script in an isolated sandbox.',
          );
        }
        if (!meta.integrity) {
          add(
            name,
            'heuristic-risk',
            'missing-integrity',
            'MEDIUM',
            `Package "${name}" is missing a lockfile SHA-512 integrity hash.`,
            'Regenerate lockfile with a modern npm client to pin integrity hashes.',
          );
        }
        if (meta.resolved) {
          try {
            const u = new URL(meta.resolved);
            if (!TRUSTED_REGISTRY_HOSTS.has(u.hostname)) {
              add(
                name,
                'heuristic-risk',
                'untrusted-registry',
                'MEDIUM',
                `Package "${name}" resolves from non-default registry host "${u.hostname}".`,
                'Verify this host is an approved internal artifact registry.',
              );
            }
          } catch {
            // Non-URL tarball/git specifier
          }
        }
      }
    } catch {
      // Malformed lockfile handled by lockfile readers
    }
  }

  // 2. Inspect package.json for lifecycle scripts & unscoped internal-looking dependency names
  const pkgPath = path.join(absDir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      for (const hook of ['preinstall', 'install', 'postinstall'] as const) {
        if (pkg.scripts?.[hook]) {
          add(
            '(root)',
            'verified-fact',
            'install-script',
            'HIGH',
            `Root package.json defines "${hook}" lifecycle script.`,
            'Review lifecycle script and keep --ignore-scripts enabled during automated migration validation.',
          );
        }
      }
      const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if (totalPackages === 0) totalPackages = Object.keys(allDeps).length;
      for (const dep of Object.keys(allDeps)) {
        if (!dep.startsWith('@') && INTERNAL_LOOKING_NAME.test(dep)) {
          add(
            dep,
            'heuristic-risk',
            'dependency-confusion',
            'MEDIUM',
            `Unscoped package "${dep}" matches internal naming pattern (potential dependency confusion risk).`,
            'Scope internal packages under an @org/ namespace and pin registry scope in .npmrc.',
          );
        }
      }
    } catch {
      // ignore
    }
  } else {
    // Fallback to lockfile reader count if available
    try {
      const lf = readLockfile(absDir);
      totalPackages = lf.packages.length;
    } catch {
      // ignore
    }
  }

  return {
    schema: 1,
    dir: absDir,
    totalPackagesInspected: totalPackages,
    verifiedFactsCount: findings.filter((f) => f.kind === 'verified-fact').length,
    heuristicRisksCount: findings.filter((f) => f.kind === 'heuristic-risk').length,
    findings,
  };
}
