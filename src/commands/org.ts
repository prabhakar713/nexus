import type { CommandResult } from '../core/cmd.js';
import { redactSecrets } from '../core/egress.js';
import { initOrg, validateOrg } from '../org/catalog.js';
import { scanOrg } from '../org/scan.js';
import { buildOrgGraph, orgBlast, orgOrder } from '../org/graph.js';
import { checkOrgFloor } from '../org/floor.js';
import { checkOrgContracts } from '../org/contracts.js';
import { buildOrgPlan, buildOrgSbom, queryOrg, verifyOrgChainFile, type OrgQueryOptions } from '../org/query.js';
import { isInside } from '../core/inside.js';
import { loadOrgStore } from '../org/catalog.js';
import { resolveRepoDir } from '../org/types.js';
import path from 'node:path';

function orgDirFrom(flag?: string): string {
  const dir = flag ?? process.env.NEXUS_ORG;
  if (!dir) throw new Error('--org <dir> is required (or set NEXUS_ORG)');
  return dir;
}

function wrap(fn: () => CommandResult | Promise<CommandResult>): Promise<CommandResult> {
  return Promise.resolve(fn()).catch((e) => ({
    exitCode: 2,
    stderr: [redactSecrets(e instanceof Error ? e.message : String(e))],
    summary: {},
  }));
}

export function cmdOrgInit(opts: { org?: string; root?: string[]; scope?: string[] }): Promise<CommandResult> {
  return wrap(() => {
    const res = initOrg({ orgDir: orgDirFrom(opts.org), roots: opts.root ?? [], scope: opts.scope ?? [] });
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgValidate(opts: { org?: string }): Promise<CommandResult> {
  return wrap(() => {
    const res = validateOrg(orgDirFrom(opts.org));
    return {
      exitCode: res.ok ? 0 : 2,
      stdout: res,
      ...(res.ok ? {} : { stderr: res.errors }),
      summary: {},
    };
  });
}

export function cmdOrgScan(opts: { org?: string; level?: string; only?: string[]; now?: string }): Promise<CommandResult> {
  return wrap(async () => {
    const level = (opts.level ?? 'standard') as 'light' | 'standard' | 'deep';
    if (!['light', 'standard', 'deep'].includes(level)) {
      return { exitCode: 2, stderr: ['--level must be light, standard, or deep'], summary: {} };
    }
    const res = await scanOrg({ orgDir: orgDirFrom(opts.org), level, only: opts.only, now: opts.now });
    const hasErr = res.statuses.some((s) => s.status === 'error');
    return { exitCode: hasErr ? 2 : 0, stdout: res, summary: {} };
  });
}

export function cmdOrgGraph(opts: { org?: string; includeDev?: boolean }): Promise<CommandResult> {
  return wrap(() => {
    const res = buildOrgGraph(orgDirFrom(opts.org), { includeDev: opts.includeDev });
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgOrder(opts: { org?: string }): Promise<CommandResult> {
  return wrap(() => {
    const res = orgOrder(orgDirFrom(opts.org));
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgBlast(target: string, opts: { org?: string }): Promise<CommandResult> {
  return wrap(() => {
    const res = orgBlast(orgDirFrom(opts.org), target);
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgFloor(lib: string, opts: { org?: string; proposedEngines?: string; failOnInconclusive?: boolean }): Promise<CommandResult> {
  return wrap(() => {
    const res = checkOrgFloor(orgDirFrom(opts.org), lib, { proposedEngines: opts.proposedEngines });
    const bad = res.verdict === 'REFUSE-AS-PATCH-OR-RELEASE-MAJOR'
      || (opts.failOnInconclusive && res.verdict === 'INCONCLUSIVE');
    return { exitCode: bad ? 1 : 0, stdout: res, summary: {} };
  });
}

export function cmdOrgContracts(opts: { org?: string; failOn?: string }): Promise<CommandResult> {
  return wrap(() => {
    const res = checkOrgContracts(orgDirFrom(opts.org));
    const failKinds = opts.failOn ? new Set(opts.failOn.split(',')) : null;
    const hit = failKinds ? res.mismatches.some((m) => failKinds.has(m.kind)) : false;
    return { exitCode: hit ? 1 : 0, stdout: res, summary: {} };
  });
}

export function cmdOrgQuery(what: string, opts: { org?: string; uses?: string; at?: string; rule?: string; node?: string; team?: string; tier?: string; failIfAny?: boolean; allowIncomplete?: boolean }): Promise<CommandResult> {
  return wrap(() => {
    const allowed = new Set(['services', 'packages', 'findings', 'edges', 'libraries', 'unknowns']);
    if (!allowed.has(what)) {
      return { exitCode: 2, stderr: [`unknown query target: ${what}`], summary: {} };
    }
    const res = queryOrg(orgDirFrom(opts.org), {
      what: what as OrgQueryOptions['what'],
      uses: opts.uses,
      at: opts.at as OrgQueryOptions['at'],
      rule: opts.rule,
      node: opts.node !== undefined ? Number(opts.node) : undefined,
      team: opts.team,
      tier: opts.tier !== undefined ? Number(opts.tier) : undefined,
      failIfAny: opts.failIfAny,
    });
    if (!res.complete && !opts.allowIncomplete && res.count === 0) {
      return { exitCode: 2, stdout: res, stderr: ['ORG_FACTS_INCOMPLETE: partial lockfiles prevent proving empty result'], summary: {} };
    }
    if (opts.failIfAny && res.count > 0) {
      return { exitCode: 1, stdout: res, summary: {} };
    }
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgPlan(opts: { org?: string; now?: string; out?: string }): Promise<CommandResult> {
  return wrap(() => {
    const orgDir = orgDirFrom(opts.org);
    if (opts.out) {
      const store = loadOrgStore(orgDir);
      const absOut = path.resolve(opts.out);
      for (const s of store.catalog.services) {
        if (isInside(resolveRepoDir(store.orgDir, s.repo.path), absOut)) {
          return { exitCode: 2, stderr: ['ORG_OUT_INSIDE_REPO: --out cannot be inside a catalog repository'], summary: {} };
        }
      }
    }
    const res = buildOrgPlan(orgDir, { now: opts.now, outDir: opts.out });
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgSbom(opts: { org?: string; out: string }): Promise<CommandResult> {
  return wrap(() => {
    const orgDir = orgDirFrom(opts.org);
    const store = loadOrgStore(orgDir);
    const absOut = path.resolve(opts.out);
    for (const s of store.catalog.services) {
      if (isInside(resolveRepoDir(store.orgDir, s.repo.path), absOut)) {
        return { exitCode: 2, stderr: ['ORG_OUT_INSIDE_REPO: --out cannot be inside a catalog repository'], summary: {} };
      }
    }
    const res = buildOrgSbom(orgDir, opts.out);
    return { exitCode: 0, stdout: res, summary: {} };
  });
}

export function cmdOrgVerify(opts: { org?: string; anchor?: string }): Promise<CommandResult> {
  return wrap(() => {
    const res = verifyOrgChainFile(orgDirFrom(opts.org), opts.anchor);
    return {
      exitCode: res.ok ? 0 : 1,
      stdout: res,
      ...(res.ok ? {} : { stderr: res.problems.map((p) => `${p.code}: ${p.detail}`) }),
      summary: {},
    };
  });
}
