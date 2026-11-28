import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../core/canonical.js';
import { redactSecrets } from '../core/egress.js';
import { appendEntry, verifyChain, type ChainEntry, type ChainHead, type VerifyResult } from '../core/hashchain.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import type { Severity } from '../detect/rules.js';
import type { Confidence, Verdict } from '../core/confidence.js';

export const OrgConfigSchema = z.object({
  version: z.literal(1),
  org: z.object({
    name: z.string().min(1),
    internalScopes: z.array(z.string()).default([]),
    defaultTarget: z.number().int().min(18).max(30).default(24),
  }),
});
export type OrgConfig = z.infer<typeof OrgConfigSchema>;

export const CatalogServiceSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  kind: z.enum(['service', 'library']).default('service'),
  tier: z.number().int().min(0).max(5),
  owner: z.object({
    team: z.string().min(1),
  }).default({ team: 'unassigned' }),
  tags: z.array(z.string()).default([]),
  repo: z.object({
    path: z.string().min(1),
    url: z.string().optional(),
  }),
});
export type CatalogService = z.infer<typeof CatalogServiceSchema>;

export const OrgCatalogSchema = z.object({
  version: z.literal(1),
  org: z.object({ name: z.string().min(1) }),
  services: z.array(CatalogServiceSchema),
});
export type OrgCatalog = z.infer<typeof OrgCatalogSchema>;

export interface FactDep {
  name: string;
  declared: string;
  locked: string | null;
  kind: 'prod' | 'dev' | 'optional' | 'peer';
  enginesNode: string | null;
}

export interface FactRoute {
  method: string;
  route: string;
  file: string;
  line: number;
}

export interface FactHttpCall {
  method: string;
  route: string;
  file: string;
  line: number;
  envVar: string | null;
}

export interface FactApiFeature {
  id: string;
  api: string;
  addedIn: string;
  addedInMajor: number;
  file: string;
  line: number;
}

export interface OrgServiceFacts {
  schema: 1;
  kind: 'nexus-org-facts/1';
  service: string;
  packageName: string | null;
  packageVersion: string | null;
  team: string;
  tier: number;
  serviceKind: 'service' | 'library';
  tags: string[];
  level: 'light' | 'standard' | 'deep';
  scannedAt: string;
  gitHead: string | null;
  warnings: string[];
  runMajor: number | null;
  floorMajor: number | null;
  devMajor: number | null;
  enginesNode: string | null;
  moduleType: 'module' | 'commonjs' | null;
  packageManager: string | null;
  lockfileVersion: number | null;
  lockfilePartial: boolean;
  frameworks: string[];
  dependencies: FactDep[];
  findings: Array<{ ruleId: string; severity: Severity; confidence: Confidence; file: string; line: number }>;
  countsBySeverity: Record<Severity, number>;
  verdict: Verdict | null;
  mustFix: number;
  unproven: number;
  nativeCount: number;
  openApiOps: Array<{ method: string; route: string }>;
  codeRoutes: FactRoute[];
  httpCalls: FactHttpCall[];
  apiFeatures: FactApiFeature[];
  envVars: string[];
  factsSha256: string;
}

export interface OrgIndex {
  schema: 1;
  kind: 'nexus-org-index/1';
  builtAt: string;
  services: Array<{
    service: string;
    packageName: string | null;
    serviceKind: 'service' | 'library';
    team: string;
    tier: number;
    runMajor: number | null;
    floorMajor: number | null;
    mustFix: number;
    unproven: number;
    nativeCount: number;
    lockfileVersion: number | null;
    factsSha256: string;
    factsAt: string;
  }>;
}

export function normalizeUrlTemplate(rawPath: string): string {
  // Replace :param, {param}, ${...}, and empty/dynamic segments consistently with '{}'
  let cleaned = rawPath.replace(/\/+/g, '/');
  if (!cleaned.startsWith('/')) cleaned = '/' + cleaned;
  if (cleaned.length > 1 && cleaned.endsWith('/')) cleaned = cleaned.slice(0, -1);
  return cleaned
    .replace(/:([A-Za-z0-9_]+)/g, '{}')
    .replace(/\{[^}]+\}/g, '{}');
}

export function stripUrlCredentials(rawUrl: string): string {
  return rawUrl.replace(/^(https?:\/\/)[^/@\s]+@/i, '$1');
}

export function hashObject(obj: unknown): string {
  return sha256Hex(canonicalJson(obj));
}

export function appendOrgChain(
  orgDir: string,
  event: string,
  service: string | null,
  data: Record<string, unknown>,
  now?: string,
): ChainEntry {
  const chainFile = path.join(orgDir, 'chain.jsonl');
  mkdirSync(orgDir, { recursive: true });
  let head: ChainHead | null = null;
  if (existsSync(chainFile)) {
    const raw = readFileSync(chainFile, 'utf8');
    if (raw.trim().length > 0) {
      const v = verifyChain(raw);
      if (!v.ok || !v.headEntry) {
        throw new Error(`ORG_CHAIN_BROKEN: existing chain.jsonl failed verification`);
      }
      head = { seq: v.headEntry.seq, hash: v.headEntry.hash, ts: v.headEntry.ts };
    }
  }
  const ts = now ?? new Date().toISOString();
  const normalizedTs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(ts)
    ? ts
    : new Date(ts).toISOString();
  const { entry, line } = appendEntry(head, {
    ts: normalizedTs,
    actor: 'nexus-org',
    event,
    ...(service !== null ? { service } : { service: null }),
    data,
  });
  const safeLine = redactSecrets(line);
  const prev = existsSync(chainFile) ? readFileSync(chainFile, 'utf8') : '';
  writeOutputAtomic(chainFile, prev + safeLine);
  return entry;
}

export function verifyOrgChainFile(orgDir: string, anchor?: string): VerifyResult {
  const chainFile = path.join(path.resolve(orgDir), 'chain.jsonl');
  if (!existsSync(chainFile)) {
    return {
      ok: false,
      entries: 0,
      head: null,
      headEntry: null,
      problems: [{ code: 'LEDGER_EMPTY', seq: null, line: null, detail: 'chain.jsonl not found' }],
      warnings: [],
      hashes: [],
      parsed: [],
      nonCanonical: [],
    };
  }
  const st = lstatSync(chainFile);
  if (st.isSymbolicLink() || !st.isFile()) {
    return {
      ok: false,
      entries: 0,
      head: null,
      headEntry: null,
      problems: [{ code: 'LEDGER_FORMAT', seq: null, line: null, detail: 'chain.jsonl is not a regular file' }],
      warnings: [],
      hashes: [],
      parsed: [],
      nonCanonical: [],
    };
  }
  const raw = readFileSync(chainFile, 'utf8');
  return verifyChain(raw, anchor ? { anchor } : undefined);
}

export function readFacts(orgDir: string, service: string): OrgServiceFacts | null {
  const p = path.join(path.resolve(orgDir), 'facts', `${service}.json`);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8')) as OrgServiceFacts;
}

export function readOrgIndex(orgDir: string): OrgIndex | null {
  const p = path.join(path.resolve(orgDir), 'index.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8')) as OrgIndex;
}

export function resolveRepoDir(orgDir: string, catalogPath: string): string {
  return path.isAbsolute(catalogPath) ? path.resolve(catalogPath) : path.resolve(orgDir, catalogPath);
}

export function resolveGitHeadFromDisk(repoDir: string): string | null {
  try {
    const gitHead = path.join(repoDir, '.git', 'HEAD');
    if (!existsSync(gitHead) || lstatSync(gitHead).isSymbolicLink()) return null;
    const headText = readFileSync(gitHead, 'utf8').trim();
    if (/^[0-9a-f]{40}$/i.test(headText)) return headText.toLowerCase();
    const m = /^ref:\s*(.+)$/.exec(headText);
    if (!m) return null;
    const refPath = path.join(repoDir, '.git', m[1]!);
    if (existsSync(refPath)) {
      const sha = readFileSync(refPath, 'utf8').trim();
      if (/^[0-9a-f]{40}$/i.test(sha)) return sha.toLowerCase();
    }
    const packed = path.join(repoDir, '.git', 'packed-refs');
    if (existsSync(packed)) {
      for (const line of readFileSync(packed, 'utf8').split(/\r?\n/)) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const [sha, ref] = line.split(/\s+/);
        if (ref === m[1]! && sha && /^[0-9a-f]{40}$/i.test(sha)) return sha.toLowerCase();
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function isSymlinkEscape(declaredDir: string): boolean {
  try {
    const st = lstatSync(declaredDir);
    if (st.isSymbolicLink()) return true;
    const real = realpathSync(declaredDir);
    return path.resolve(declaredDir) !== real && !existsSync(real);
  } catch {
    return false;
  }
}
