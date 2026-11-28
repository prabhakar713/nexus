import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stringify as yamlStringify } from 'yaml';
import { parseYamlBounded } from '../core/yaml-parse.js';
import { isInside } from '../core/inside.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import { redactSecrets } from '../core/egress.js';
import {
  appendOrgChain,
  hashObject,
  OrgCatalogSchema,
  OrgConfigSchema,
  resolveRepoDir,
  stripUrlCredentials,
  type OrgCatalog,
  type OrgConfig,
} from './types.js';

function readOriginUrl(repoDir: string): string | undefined {
  try {
    const cfg = path.join(repoDir, '.git', 'config');
    if (!existsSync(cfg) || lstatSync(cfg).isSymbolicLink()) return undefined;
    const text = readFileSync(cfg, 'utf8');
    let inOrigin = false;
    for (const line of text.split(/\r?\n/)) {
      const sec = /^\s*\[([^\]]+)\]/.exec(line);
      if (sec) {
        inOrigin = sec[1]!.trim() === 'remote "origin"';
        continue;
      }
      if (!inOrigin) continue;
      const m = /^\s*url\s*=\s*(.+)$/.exec(line);
      if (m) return stripUrlCredentials(m[1]!.trim());
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function discoverCandidateRepos(rootDir: string): string[] {
  const abs = path.resolve(rootDir);
  if (!existsSync(abs)) throw new Error(`ORG_NO_ROOT: root folder does not exist: ${abs}`);
  if (existsSync(path.join(abs, 'package.json'))) return [abs];
  const out: string[] = [];
  for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue;
    const child = path.join(abs, entry.name);
    if (lstatSync(child).isSymbolicLink()) continue;
    if (existsSync(path.join(child, 'package.json'))) out.push(child);
  }
  return out;
}

export function initOrg(opts: { orgDir: string; roots: string[]; scope?: string[]; orgName?: string; now?: string }): {
  orgDir: string;
  serviceCount: number;
  services: Array<{ name: string; kind: 'service' | 'library'; tier: number }>;
} {
  const orgDir = path.resolve(opts.orgDir);
  if (opts.roots.length === 0) throw new Error('ORG_NO_ROOT: provide at least one --root <dir>');
  const cfgPath = path.join(orgDir, 'nexus.org.yaml');
  const catPath = path.join(orgDir, 'catalog.yaml');
  if (existsSync(cfgPath) || existsSync(catPath)) {
    throw new Error('ORG_INIT_EXISTS: refusing to overwrite existing nexus.org.yaml or catalog.yaml');
  }

  const repoDirs: string[] = [];
  for (const r of opts.roots) {
    const absR = path.resolve(r);
    if (isInside(absR, orgDir)) throw new Error('ORG_OUT_INSIDE_REPO: --org directory cannot live inside a repository');
    repoDirs.push(...discoverCandidateRepos(absR));
  }
  const uniqueRepos = [...new Set(repoDirs)].sort();
  if (uniqueRepos.length === 0) throw new Error('ORG_NO_ROOT: no Node repositories found under --root');

  const services: OrgCatalog['services'] = uniqueRepos.map((repoDir) => {
    if (isInside(repoDir, orgDir)) throw new Error('ORG_OUT_INSIDE_REPO: --org directory cannot live inside a repository');
    const folderName = path.basename(repoDir).toLowerCase().replace(/[^a-z0-9._-]/g, '-');
    let pkgName = '';
    try {
      const pkg = JSON.parse(readFileSync(path.join(repoDir, 'package.json'), 'utf8').replace(/^\uFEFF/, '')) as { name?: unknown };
      if (typeof pkg.name === 'string') pkgName = pkg.name;
    } catch { /* fallback to service kind */ }
    const isScopedLib = (opts.scope ?? []).some((s) => pkgName.startsWith(s)) && !existsSync(path.join(repoDir, 'openapi.json'));
    const kind: 'service' | 'library' = isScopedLib ? 'library' : 'service';
    const origin = readOriginUrl(repoDir);
    return {
      name: folderName,
      kind,
      tier: 0, // Human must assign tier 1..5 before running org scan/validate (O-C02)
      owner: { team: 'unassigned' },
      tags: [],
      repo: {
        path: repoDir,
        ...(origin ? { url: origin } : {}),
      },
    };
  });

  const orgName = opts.orgName ?? path.basename(orgDir);
  const configObj: OrgConfig = {
    version: 1,
    org: {
      name: orgName,
      internalScopes: opts.scope ?? [],
      defaultTarget: 24,
    },
  };
  const catalogObj: OrgCatalog = {
    version: 1,
    org: { name: orgName },
    services,
  };

  mkdirSync(orgDir, { recursive: true });
  const cfgYaml = redactSecrets(yamlStringify(configObj));
  const catYaml = redactSecrets(yamlStringify(catalogObj));
  writeOutputAtomic(cfgPath, cfgYaml);
  writeOutputAtomic(catPath, catYaml);

  appendOrgChain(orgDir, 'org.init', null, {
    catalogSha256: hashObject(catalogObj),
    configSha256: hashObject(configObj),
    serviceCount: services.length,
  }, opts.now);

  return {
    orgDir,
    serviceCount: services.length,
    services: services.map((s) => ({ name: s.name, kind: s.kind, tier: s.tier })),
  };
}

export function loadOrgStore(orgDir: string): { orgDir: string; config: OrgConfig; catalog: OrgCatalog } {
  const absOrg = path.resolve(orgDir);
  const cfgPath = path.join(absOrg, 'nexus.org.yaml');
  const catPath = path.join(absOrg, 'catalog.yaml');
  if (!existsSync(cfgPath) || !existsSync(catPath)) {
    throw new Error('ORG_CATALOG_INVALID: missing nexus.org.yaml or catalog.yaml in --org folder');
  }
  const cfgParsed = OrgConfigSchema.safeParse(parseYamlBounded(readFileSync(cfgPath, 'utf8')));
  if (!cfgParsed.success) {
    throw new Error(`ORG_CATALOG_INVALID: nexus.org.yaml failed schema validation`);
  }
  const catParsed = OrgCatalogSchema.safeParse(parseYamlBounded(readFileSync(catPath, 'utf8')));
  if (!catParsed.success) {
    throw new Error(`ORG_CATALOG_INVALID: catalog.yaml failed schema validation`);
  }
  return { orgDir: absOrg, config: cfgParsed.data, catalog: catParsed.data };
}

export function validateOrg(orgDir: string): { ok: boolean; serviceCount: number; errors: string[] } {
  const errors: string[] = [];
  let store: ReturnType<typeof loadOrgStore>;
  try {
    store = loadOrgStore(orgDir);
  } catch (e) {
    return { ok: false, serviceCount: 0, errors: [e instanceof Error ? e.message : String(e)] };
  }

  const seenLower = new Map<string, string>();
  const seenPaths = new Set<string>();
  for (const s of store.catalog.services) {
    const low = s.name.toLowerCase();
    if (seenLower.has(low)) {
      errors.push(`ORG_CATALOG_INVALID: duplicate or case-colliding service name ${s.name}`);
    }
    seenLower.set(low, s.name);

    const repoPath = resolveRepoDir(store.orgDir, s.repo.path);
    if (seenPaths.has(repoPath)) {
      errors.push(`ORG_CATALOG_INVALID: shared repo.path ${s.name}`);
    }
    seenPaths.add(repoPath);

    if (isInside(repoPath, store.orgDir)) {
      errors.push(`ORG_OUT_INSIDE_REPO: --org folder is inside repo ${s.name}`);
    }
    if (s.tier < 1) {
      errors.push(`ORG_TIER_MISSING: service ${s.name} still has tier 0; assign tier 1..5`);
    }
    if (!existsSync(repoPath) || !existsSync(path.join(repoPath, 'package.json'))) {
      errors.push(`ORG_NO_ROOT: missing package.json for ${s.name}`);
    }
  }

  return { ok: errors.length === 0, serviceCount: store.catalog.services.length, errors };
}
