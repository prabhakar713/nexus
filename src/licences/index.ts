import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readLockfile } from '../core/lockfile.js';
import { readConfigText } from '../core/config-read.js';

export const LicencePolicySchema = z.object({
  allow: z.array(z.string().min(1)).optional(),
  deny: z.array(z.string().min(1)).default([]),
  warnUnknown: z.boolean().default(true),
});
export type LicencePolicy = z.infer<typeof LicencePolicySchema>;

export interface PackageLicenceEntry {
  name: string;
  version: string | null;
  license: string | null;
  status: 'allowed' | 'denied' | 'unknown';
}

export interface LicencesReport {
  dir: string;
  lockfile: string;
  packageCount: number;
  violations: PackageLicenceEntry[];
  unknown: PackageLicenceEntry[];
  entries: PackageLicenceEntry[];
  ok: boolean;
}

function readLockJsonLicences(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const r = readConfigText(path.join(root, 'package-lock.json'));
  if (r.status !== 'ok') return out;
  try {
    const raw = JSON.parse(r.text) as { packages?: Record<string, { license?: unknown; name?: unknown }> };
    for (const [key, val] of Object.entries(raw.packages ?? {})) {
      if (!val || key === '') continue;
      if (typeof val.license === 'string' && val.license.trim()) {
        const pkgName = key.split('node_modules/').pop() ?? key;
        out.set(pkgName, val.license.trim());
      }
    }
  } catch { /* ignore */ }
  return out;
}

function readNodeModulesLicence(root: string, pkgName: string): string | null {
  const pkgPath = path.join(root, 'node_modules', ...pkgName.split('/'), 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    if (lstatSync(pkgPath).isSymbolicLink()) return null;
    const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { license?: unknown };
    return typeof raw.license === 'string' && raw.license.trim() ? raw.license.trim() : null;
  } catch {
    return null;
  }
}

export function checkLicences(projectDir: string, policyFile?: string): LicencesReport {
  const root = path.resolve(projectDir);
  const lock = readLockfile(root);
  const policy: LicencePolicy = policyFile
    ? LicencePolicySchema.parse(JSON.parse(readFileSync(path.resolve(policyFile), 'utf8')))
    : { deny: [], warnUnknown: true };

  const lockLicences = readLockJsonLicences(root);
  const denySet = new Set(policy.deny.map((x) => x.toUpperCase()));
  const allowSet = policy.allow ? new Set(policy.allow.map((x) => x.toUpperCase())) : null;

  const entries: PackageLicenceEntry[] = [];
  const seen = new Set<string>();

  for (const pkg of lock.packages) {
    const id = `${pkg.name}@${pkg.version ?? 'unknown'}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const license = lockLicences.get(pkg.name) ?? readNodeModulesLicence(root, pkg.name);
    let status: PackageLicenceEntry['status'] = 'unknown';
    if (license) {
      const upper = license.toUpperCase();
      if (denySet.has(upper) || (allowSet && !allowSet.has(upper))) status = 'denied';
      else status = 'allowed';
    }
    entries.push({ name: pkg.name, version: pkg.version, license, status });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  const violations = entries.filter((e) => e.status === 'denied');
  const unknown = entries.filter((e) => e.status === 'unknown');

  return {
    dir: root,
    lockfile: lock.lockfileName ?? 'package-lock.json',
    packageCount: entries.length,
    violations,
    unknown,
    entries,
    ok: violations.length === 0,
  };
}
