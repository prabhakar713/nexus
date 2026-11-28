import { readFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';
import { readLockfile } from './lockfile.js';
import { writeOutputAtomic } from './safe-write.js';
import { redactSecrets } from './egress.js';

export const OsvAdvisorySchema = z.object({
  id: z.string().min(1),
  package: z.string().min(1),
  ecosystem: z.string().default('npm'),
  affectedRanges: z.array(z.string().min(1)).min(1),
  fixedVersion: z.string().optional(),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'unknown']).default('unknown'),
  summary: z.string().default(''),
  aliases: z.array(z.string()).default([]),
});

export const OsvDatabaseSchema = z.object({
  advisories: z.array(OsvAdvisorySchema),
});

export interface AdvisoryMatch {
  id: string;
  package: string;
  installedVersion: string;
  severity: string;
  fixedVersion: string | null;
  summary: string;
  aliases: string[];
}

export interface AdvisoriesReport {
  dir: string;
  lockfile: string;
  advisoriesChecked: number;
  matchCount: number;
  matches: AdvisoryMatch[];
  vexFile: string | null;
}

function purlFor(name: string, version: string): string {
  const encoded = name.startsWith('@') ? `%40${name.slice(1)}` : name;
  return `pkg:npm/${encoded}@${version}`;
}

/** Offline OSV-style advisory matching + optional CycloneDX 1.5 VEX document output (`E02`). */
export function checkAdvisories(
  projectDir: string,
  dbFile: string,
  opts: { vexOut?: string } = {},
): AdvisoriesReport {
  const root = path.resolve(projectDir);
  const lock = readLockfile(root);
  const dbRaw = JSON.parse(readFileSync(path.resolve(dbFile), 'utf8'));
  const db = OsvDatabaseSchema.parse(dbRaw);

  const byPkg = new Map<string, typeof db.advisories>();
  for (const adv of db.advisories) {
    if (adv.ecosystem !== 'npm') continue;
    const list = byPkg.get(adv.package) ?? [];
    list.push(adv);
    byPkg.set(adv.package, list);
  }

  const matches: AdvisoryMatch[] = [];
  const seen = new Set<string>();

  for (const pkg of lock.packages) {
    if (!pkg.version || !semver.valid(pkg.version)) continue;
    const list = byPkg.get(pkg.realName) ?? byPkg.get(pkg.name) ?? [];
    for (const adv of list) {
      const hit = adv.affectedRanges.some((range) => {
        try { return semver.satisfies(pkg.version!, range); } catch { return false; }
      });
      if (!hit) continue;
      const k = `${adv.id}:${pkg.name}:${pkg.version}`;
      if (seen.has(k)) continue;
      seen.add(k);
      matches.push({
        id: adv.id,
        package: pkg.name,
        installedVersion: pkg.version,
        severity: adv.severity,
        fixedVersion: adv.fixedVersion ?? null,
        summary: redactSecrets(adv.summary),
        aliases: adv.aliases,
      });
    }
  }

  matches.sort((a, b) => a.package.localeCompare(b.package) || a.id.localeCompare(b.id));

  let vexFile: string | null = null;
  if (opts.vexOut) {
    vexFile = path.resolve(opts.vexOut);
    const vexDoc = {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      version: 1,
      vulnerabilities: matches.map((m) => ({
        id: m.id,
        source: { name: 'OSV-Offline' },
        ratings: [{ severity: m.severity }],
        description: m.summary,
        analysis: { state: 'in_triage' },
        affects: [{ ref: purlFor(m.package, m.installedVersion) }],
        ...(m.fixedVersion ? { recommendation: `Upgrade ${m.package} to >= ${m.fixedVersion}` } : {}),
      })),
    };
    writeOutputAtomic(vexFile, redactSecrets(JSON.stringify(vexDoc, null, 2)) + '\n');
  }

  return {
    dir: root,
    lockfile: lock.lockfileName ?? 'package-lock.json',
    advisoriesChecked: db.advisories.length,
    matchCount: matches.length,
    matches,
    vexFile,
  };
}
