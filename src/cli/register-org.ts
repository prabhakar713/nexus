import type { CliContext } from '../core/cmd.js';
import {
  cmdOrgBlast,
  cmdOrgContracts,
  cmdOrgFloor,
  cmdOrgGraph,
  cmdOrgInit,
  cmdOrgOrder,
  cmdOrgPlan,
  cmdOrgQuery,
  cmdOrgSbom,
  cmdOrgScan,
  cmdOrgValidate,
  cmdOrgVerify,
} from '../commands/org.js';

const collect = (val: string, acc: string[]): string[] => [...acc, val];

export function registerOrg(ctx: CliContext): void {
  const org = ctx.program
    .command('org')
    .description('Cross-repository org intelligence: catalog, facts, dependency graph, blast radius, library floor checks, contract drift, and fleet rollout planning.');

  ctx.withAudit(
    org.command('init').description('Discover repositories under --root and write draft nexus.org.yaml + catalog.yaml (never overwrites).'),
  )
    .option('--org <dir>', 'org store folder (or env NEXUS_ORG)')
    .option('--root <dir>', 'repository or root directory to scan (repeatable)', collect, [])
    .option('--scope <prefix>', 'internal npm scope/prefix (repeatable)', collect, [])
    .action((opts: { org?: string; root?: string[]; scope?: string[] }) => ctx.run(() => cmdOrgInit(opts)));

  ctx.withAudit(org.command('validate').description('Validate nexus.org.yaml and catalog.yaml.'))
    .option('--org <dir>', 'org store folder')
    .action((opts: { org?: string }) => ctx.run(() => cmdOrgValidate(opts)));

  ctx.withAudit(org.command('scan').description('Scan catalogued repositories into facts/, index.json, and chain.jsonl.'))
    .option('--org <dir>', 'org store folder')
    .option('--level <level>', 'light | standard | deep', 'standard')
    .option('--only <service>', 'limit scan to specific service (repeatable)', collect, [])
    .option('--now <iso>', 'override scan ISO timestamp')
    .action((opts: { org?: string; level?: string; only?: string[]; now?: string }) => ctx.run(() => cmdOrgScan(opts)));

  ctx.withAudit(org.command('graph').description('Build internal dependency graph and detect cycles.'))
    .option('--org <dir>', 'org store folder')
    .option('--include-dev', 'include devDependencies edges')
    .action((opts: { org?: string; includeDev?: boolean }) => ctx.run(() => cmdOrgGraph(opts)));

  ctx.withAudit(org.command('order').description('Compute topological rollout waves and 1-slot queue (exits 2 on cycle).'))
    .option('--org <dir>', 'org store folder')
    .action((opts: { org?: string }) => ctx.run(() => cmdOrgOrder(opts)));

  ctx.withAudit(org.command('blast <target>').description('Compute direct and transitive blast radius for a service or package name.'))
    .option('--org <dir>', 'org store folder')
    .action((target: string, opts: { org?: string }) => ctx.run(() => cmdOrgBlast(target, opts)));

  ctx.withAudit(org.command('floor <library>').description('Check whether a shared library breaks its oldest catalogued consumer (AST + engines + ESM + deps).'))
    .option('--org <dir>', 'org store folder')
    .option('--proposed-engines <range>', 'proposed engines.node range to check')
    .option('--fail-on-inconclusive', 'exit 1 when verdict is INCONCLUSIVE')
    .action((lib: string, opts: { org?: string; proposedEngines?: string; failOnInconclusive?: boolean }) => ctx.run(() => cmdOrgFloor(lib, opts)));

  ctx.withAudit(org.command('contracts').description('Compare OpenAPI specs, code routes, and outbound HTTP calls across catalogued services.'))
    .option('--org <dir>', 'org store folder')
    .option('--fail-on <kinds>', 'comma-separated mismatch kinds that cause exit 1')
    .action((opts: { org?: string; failOn?: string }) => ctx.run(() => cmdOrgContracts(opts)));

  ctx.withAudit(org.command('query <what>').description('Offline query over org facts (services|packages|findings|edges|libraries|unknowns).'))
    .option('--org <dir>', 'org store folder')
    .option('--uses <pkg[@range]>', 'filter services using package (optionally satisfying range)')
    .option('--at <field>', 'declared | locked | either', 'either')
    .option('--rule <id>', 'filter findings by rule id')
    .option('--node <major>', 'filter by runMajor')
    .option('--team <team>', 'filter by team')
    .option('--tier <tier>', 'filter by tier')
    .option('--fail-if-any', 'exit 1 if query returns >= 1 row')
    .option('--allow-incomplete', 'do not exit 2 on partial lockfiles with 0 rows')
    .action((what: string, opts: Record<string, any>) => ctx.run(() => cmdOrgQuery(what, opts)));

  ctx.withAudit(org.command('plan').description('Build 1-slot dependency-ordered fleet rollout plan with library raise-floor milestones.'))
    .option('--org <dir>', 'org store folder')
    .option('--now <iso>', 'override plan timestamp')
    .option('--out <dir>', 'write plan.json into this directory outside repos')
    .action((opts: { org?: string; now?: string; out?: string }) => ctx.run(() => cmdOrgPlan(opts)));

  ctx.withAudit(org.command('sbom').description('Write a merged CycloneDX 1.5 SBOM with svc: components and package purls.'))
    .option('--org <dir>', 'org store folder')
    .requiredOption('--out <file>', 'output BOM JSON path')
    .action((opts: { org?: string; out: string }) => ctx.run(() => cmdOrgSbom(opts)));

  ctx.withAudit(org.command('verify').description('Verify tamper-evident chain.jsonl for the org store.'))
    .option('--org <dir>', 'org store folder')
    .option('--anchor <sha256>', 'expected SHA-256 anchor hash')
    .action((opts: { org?: string; anchor?: string }) => ctx.run(() => cmdOrgVerify(opts)));
}
