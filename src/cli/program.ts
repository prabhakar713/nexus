#!/usr/bin/env node
import { realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import { scanProject } from '../scanner/index.js';
import { detectInDirCached as detectInDir } from '../core/detect-cached.js';
import { SEVERITY_ORDER, type Severity } from '../detect/rules.js';
import { planMigration } from '../kb/index.js';
import { allRecipeMetas, selectRecipesForTransition } from '../recipes/all.js';
import { runRecipes } from '../core/runner.js';
import { applyPlan } from '../core/apply.js';
import { NEXUS_VERSION } from '../core/version.js';
import { appendChainedAudit, assertAuditWritable, buildAuditRecord, type AuditSummary } from '../core/audit.js';
import { redactSecrets } from '../core/egress.js';
import { loadConfig } from '../core/config.js';
import { writeReport, type ReportFormat } from '../commands/report.js';
import { planProject, PLAN_EXIT_CODES } from '../commands/project-plan.js';
import { studyEvidence } from '../commands/study.js';
import { analyseLockfile } from '../commands/deps.js';
import { inventoryCerts } from '../commands/certs.js';
import { validateProject } from '../commands/validate.js';
import { migrateAll } from '../commands/migrate.js';
import { buildSbomResult } from '../commands/sbom.js';
import { bumpRuntime } from '../commands/bump-runtime.js';
import { runReportRun, legacyReportMissing } from '../commands/report-run.js';
import { assertDetectReadSomething, assertProjectDir } from '../core/project-dir.js';
import { TARGET_MAJOR } from '../core/target.js';
import { detectToVscode, reportToVscode } from '../core/format-vscode.js';
import { renderSarif } from '../core/sarif.js';
import { renderDetectPretty, renderRunPretty } from '../core/pretty.js';
import { runTestGen } from '../commands/test-gen.js';
import { runFix } from '../commands/fix.js';
import { startMcpServer } from '../commands/mcp.js';
import { writeCompareReport } from '../commands/report.js';
import { generateMigrationPreview } from '../core/preview.js';
import { auditBankingSecurity } from '../enterprise/banking-security.js';
import type { CiCdProvider } from '../enterprise/cicd.js';
import type { AiProviderKind } from '../ai/provider.js';
import { makeCliContext } from './context.js';
import { registerExplain } from './register-explain.js';
import { registerInit } from './register-init.js';
import { registerDoctorV2 } from './register-doctor-v2.js';
import { registerSuggest } from './register-suggest.js';
import { registerUpgrade } from './register-upgrade.js';
import { registerBaseline } from './register-baseline.js';
import { registerLeap } from './register-leap.js';
import { registerSelftest } from './register-selftest.js';
import { registerInventory } from './register-inventory.js';
import { registerReview } from './register-review.js';
import { resolveOut } from '../core/safe-out.js';
import { registerFleet } from './register-fleet.js';
import { registerMemory } from './register-memory.js';
import { registerProbe } from './register-probe.js';
import { registerReplay } from './register-replay.js';
import { registerOpen } from './register-open.js';
import { registerGuard } from './register-guard.js';
import { registerAudit } from './register-audit.js';
import { registerWorkspace } from './register-workspace.js';
import { registerRuntimeMap } from './register-runtime-map.js';
import { registerOrg } from './register-org.js';
import { registerRecipeSdk } from './register-recipe-sdk.js';
import { registerDepsIntel } from './register-deps-intel.js';
import { registerCompat } from './register-compat.js';
import { registerRecipes } from './register-recipes.js';
import { registerDepsEngine } from './register-deps-engine.js';
import { registerEnterprise } from './register-enterprise.js';
import { registerHealing } from './register-healing.js';
import { registerPlugins } from './register-plugins.js';
import { registerIntelligence } from './register-intelligence.js';
import { registerControlPlane } from './register-control-plane.js';
import { registerRuntime } from './register-runtime.js';
import { registerUndo } from './register-undo.js';
import { applyTypeAwarePass } from '../detect/type-aware.js';
import { findUnusedDirectDeps, findWhyPaths } from '../core/dep-graph.js';
import { assertBaselineReady } from '../commands/require-baseline.js';
import { leapForDeps, leapOptionsFromFlags } from '../leap/check.js';

const VALIDATE_WARNING = 'Running a service\'s scripts runs its code. Do this only in a sandbox with synthetic data.';

function auditFrom(argv: string[]): string | undefined {
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--audit-log') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) return next;
    } else if (a.startsWith('--audit-log=')) return a.slice('--audit-log='.length);
  }
  const env = process.env.NEXUS_AUDIT_LOG;
  return env && env.length > 0 ? env : undefined;
}

function commandPath(cmd: Command): string {
  const parts: string[] = [];
  let cur: Command | null = cmd;
  while (cur && cur.parent) {
    parts.push(cur.name());
    cur = cur.parent;
  }
  return parts.reverse().join(' ') || 'nexus';
}

/** --quiet and -q are read from argv so they work before or after the command name. */
function quietFrom(argv: string[]): boolean {
  return argv.slice(2).some((a) => a === '--quiet' || a === '-q');
}

function withAudit(cmd: Command): Command {
  return cmd
    .option('--audit-log <path>', 'append one JSON audit line per run (env NEXUS_AUDIT_LOG)')
    .option('-q, --quiet', 'suppress the banner and informational notes only. Errors, results and exit codes are never affected.');
}

function print(value: unknown): void {
  console.log(redactSecrets(JSON.stringify(value, null, 2)));
}

export async function main(argv: string[] = process.argv): Promise<void> {
  process.exitCode = 0;
  if (argv.length <= 2) {
    process.stdout.write(
      [
        `NEXUS Migration Platform v${NEXUS_VERSION}`,
        'Guided Next Steps:',
        '  1. nexus scan .                              Inspect Node pins, lockfiles, and frameworks',
        '  2. nexus doctor .                            Verify Node, git, and AI CLI readiness',
        '  3. nexus detect .                            Find breaking/deprecated Node APIs',
        '  4. nexus report . --from 18 --to 24 --out ./out  Generate full HTML/SARIF/JSON reports',
        '  5. nexus fix . --write                       Apply SAFE deterministic AST rewrites',
        'Run `nexus --help` for all commands.',
        '',
      ].join('\n'),
    );
    return;
  }
  if (argv.length === 3 && (argv[2] === '--version' || argv[2] === '-V')) {
    process.stdout.write(NEXUS_VERSION + '\n');
    return;
  }
  const started = Date.now();
  const auditFile = auditFrom(argv);
  const quiet = quietFrom(argv);
  /** Informational note on stderr. The only output --quiet removes besides the banner. */
  const note = (message: string): void => { if (!quiet) console.error('nexus: ' + redactSecrets(message)); };
  let auditOk = false;
  let commandName = 'nexus';
  const summary: AuditSummary = {};

  const program = new Command();
  program.name('nexus').description('NEXUS Code Modernization CLI').version(NEXUS_VERSION);
  program.exitOverride();
  program.configureOutput({
    writeOut: (s) => process.stdout.write(s),
    writeErr: () => { /* usage text is reprinted as nexus: */ },
  });
  program.option('--audit-log <path>', 'append one JSON audit line per run (env NEXUS_AUDIT_LOG)');
  program.option('-q, --quiet', 'suppress the banner and informational notes only. Errors, results and exit codes are never affected.');
  program.hook('preAction', (_thisCommand, actionCommand) => {
    commandName = commandPath(actionCommand);
    if (auditFile) {
      if (commandName === 'review pr' || commandName === 'review plan') {
        // Only explicitly requested external evidence is allowed; never mutate the reviewed worktree.
        const projectDir = commandName === 'review pr' ? actionCommand.args[0] : process.cwd();
        if (!projectDir) throw new Error('Review audit requires an external evidence path.');
        try { resolveOut(auditFile, { projectDirs: [projectDir], kind: 'file', overwrite: true }); }
        catch { throw new Error('Review audit requires a safe evidence path outside the project.'); }
      }
      assertAuditWritable(auditFile);
      auditOk = true;
    }
  });

  withAudit(program.command('info').description('Show environment info').allowUnknownOption(true).allowExcessArguments(true)).action(() => {
    if (quiet) return;
    console.log(`NEXUS Migration Platform v${NEXUS_VERSION}`);
    console.log('Node version:', process.version);
    console.log('Platform:', process.platform);
  });

  withAudit(program.command('scan <projectDir>').description('Scan a project (read-only) and report its configuration'))
    .option('--json', 'emit JSON output (default)')
    .action(async (projectDir: string) => {
      assertProjectDir(projectDir);
      const report = await scanProject(projectDir);
      summary.filesScanned = report.files.length;
      print(report);
      if (report.fileStatus.some((f) => f.status === 'error')) process.exitCode = 2;
    });

  withAudit(program.command('analyze <projectDir>').description('Analyze a project (scan + detect) for Node.js compatibility. Read-only.'))
    .option('--from <major>', 'source Node.js major', '18')
    .option('--to <major>', 'target Node.js major', '24')
    .option('--type-aware', 'load tsconfig.json if available to refine type-dependent rules')
    .option('--cache', 'enable incremental content-hash detect cache (default)')
    .option('--no-cache', 'disable incremental detect cache')
    .option('--workers <n>', 'AST worker_threads pool size (1 disables worker pool)')
    .option('--json', 'output JSON report')
    .action(async (projectDir: string, opts: { from: string; to: string; typeAware?: boolean; cache?: boolean; workers?: string; json?: boolean }) => {
      assertProjectDir(projectDir);
      const scan = await scanProject(projectDir);
      const workers = opts.workers !== undefined ? Number(opts.workers) : undefined;
      const rawDetect = await detectInDir(projectDir, { useCache: opts.cache, workers });
      assertDetectReadSomething(rawDetect);
      const detect = opts.typeAware ? applyTypeAwarePass(projectDir, rawDetect) : rawDetect;
      summary.filesScanned = detect.filesScanned;
      summary.findingsBySeverity = detect.countsBySeverity;
      print({
        schema: 1,
        dir: path.resolve(projectDir),
        fromMajor: Number(opts.from),
        toMajor: Number(opts.to),
        scan,
        detect,
      });
      if (detect.errors.length > 0) process.exitCode = 2;
    });

  withAudit(program.command('migrate <projectDir>').description('Run migration recipes for a Node.js upgrade (--dry-run by default; pass --write to apply).'))
    .option('--from <major>', 'source Node.js major')
    .option('--to <major>', 'target Node.js major')
    .option('--dry-run', 'preview edits without writing to disk (default)')
    .option('--write', 'write SAFE edits to disk (requires clean git tree unless --force)')
    .option('--force', 'skip clean-git check when writing')
    .option('--type-aware', 'enable TypeScript TypeChecker resolution')
    .option('--include-config', 'also include config/runtime recipes (engines.node, .nvmrc, Dockerfile, CI)')
    .option('--config <file>', 'path to nexus.config.{json,mjs,cjs,js} or node-migration.config.*')
    .option('--json', 'output JSON report')
    .action(async (projectDir: string, opts: { from?: string; to?: string; dryRun?: boolean; write?: boolean; force?: boolean; typeAware?: boolean; includeConfig?: boolean; config?: string; json?: boolean }) => {
      assertProjectDir(projectDir);
      const { loadProjectConfigAsync } = await import('../enterprise/project-config.js');
      const loaded = await loadProjectConfigAsync(projectDir, opts.config);
      const fromMajor = Number(opts.from ?? loaded.config.sourceMajor ?? 18);
      const toMajor = Number(opts.to ?? loaded.config.targetMajor ?? 24);
      const write = Boolean(opts.write) && !opts.dryRun;
      const selected = selectRecipesForTransition(fromMajor, toMajor, { includeConfig: Boolean(opts.includeConfig) }).map((r) => r.id);
      const rep = await runRecipes(projectDir, selected, {
        write,
        force: Boolean(opts.force),
        typeAware: opts.typeAware ?? loaded.config.typeAware,
      });
      summary.filesScanned = rep.filesScanned;
      print(rep);
    });

  withAudit(program.command('detect <projectDir>').description('Find uses of removed or deprecated Node.js APIs (read-only). Reports file and line only, never code.'))
    .option('--fail-on <severity>', 'exit with code 1 if any finding at or above this severity exists (must-fix, requires-testing, verify, recommended)')
    .option('--fail-on-inconclusive', 'exit with code 1 when the verdict is INCONCLUSIVE (a site could not be resolved, or a file was skipped)')
    .option('--format <kind>', 'json (default when piped), vscode, sarif, or pretty (default on TTY)')
    .option('--type-aware', 'load tsconfig.json if available to refine type-dependent rules like NX-R011')
    .option('--from <major>', 'source Node major used only to annotate validation (does not change which rules run)')
    .option('--to <major>', 'target Node major for validation (default 24). A rule whose documented change is after this major is not-applicable.')
    .option('--cache', 'enable incremental content-hash detect cache (default)')
    .option('--no-cache', 'disable incremental detect cache')
    .option('--workers <n>', 'AST worker_threads pool size (1 disables worker pool)')
    .action(async (projectDir: string, opts: { failOn?: string; failOnInconclusive?: boolean; format?: string; typeAware?: boolean; from?: string; to?: string; cache?: boolean; workers?: string }) => {
      assertProjectDir(projectDir);
      const format = opts.format ?? (process.stdout.isTTY ? 'pretty' : 'json');
      if (format !== 'json' && format !== 'vscode' && format !== 'sarif' && format !== 'pretty') throw new Error('--format must be json, vscode, sarif or pretty');
      const sourceMajor = opts.from === undefined ? null : Number(opts.from);
      const targetMajor = opts.to === undefined ? undefined : Number(opts.to);
      if (sourceMajor !== null && !Number.isInteger(sourceMajor)) throw new Error('--from must be an integer');
      if (targetMajor !== undefined && !Number.isInteger(targetMajor)) throw new Error('--to must be an integer');
      const workers = opts.workers !== undefined ? Number(opts.workers) : undefined;
      const rawReport = await detectInDir(projectDir, { sourceMajor, targetMajor, useCache: opts.cache, workers });
      assertDetectReadSomething(rawReport);
      const report = opts.typeAware ? applyTypeAwarePass(projectDir, rawReport) : rawReport;
      summary.filesScanned = report.filesScanned;
      summary.findingsBySeverity = report.countsBySeverity;
      if (format === 'vscode') {
        const v = detectToVscode(report, { projectDir: path.resolve(projectDir) });
        for (const l of v.lines) console.log(redactSecrets(l));
        for (const w of v.warnings) note(w);
      } else if (format === 'sarif') {
        process.stdout.write(renderSarif(report));
      } else if (format === 'pretty') {
        process.stdout.write(redactSecrets(renderDetectPretty(report)));
      } else print(report);
      if (report.errors.length > 0) process.exitCode = 2;
      if (opts.failOnInconclusive && report.verdict === 'INCONCLUSIVE') process.exitCode = process.exitCode || 1;
      if (opts.failOn) {
        if (!SEVERITY_ORDER.includes(opts.failOn as Severity)) throw new Error(`--fail-on must be one of: ${SEVERITY_ORDER.join(', ')}`);
        const limit = SEVERITY_ORDER.indexOf(opts.failOn as Severity);
        if (report.findings.some((f) => SEVERITY_ORDER.indexOf(f.severity) <= limit)) process.exitCode = process.exitCode || 1;
      }
    });

  withAudit(program.command('plan').description('Plan a Node.js upgrade to 24. Use --project <dir> to read the current major from the project, or --from and --to. Every major in between is evaluated.'))
    .option('--project <dir>', 'read the current major from engines.node, .nvmrc, .node-version, .tool-versions, Dockerfile, docker-compose and CI. Exit 2 when it is unknown, ambiguous or unsupported.')
    .option('--from <major>', 'source major, for example 14, 16, 18, 20 or 22')
    .option('--to <major>', 'target major, for example 24')
    .action(async (opts: { project?: string; from?: string; to?: string }) => {
      if (opts.project !== undefined) {
        if (opts.from !== undefined || opts.to !== undefined) throw new Error('--project cannot be combined with --from or --to');
        assertProjectDir(opts.project);
        const plan = await planProject(opts.project);
        print(plan);
        process.exitCode = PLAN_EXIT_CODES[plan.status];
        return;
      }
      if (opts.from === undefined || opts.to === undefined) throw new Error('plan needs --project <dir>, or both --from <major> and --to <major>');
      print(planMigration(Number(opts.from), Number(opts.to)));
    });

  // `nexus recipes` (list, search, explain, conflicts) registered via registerRecipes(ctx) below.

  withAudit(program.command('run <projectDir>').description('Apply recipes. Dry run by default; --write needs a clean git working tree. Never pushes.'))
    .option('--recipe <ids...>', 'one or more recipe ids')
    .option('--from <major>', 'auto-select recipes for source major -> --to')
    .option('--to <major>', 'target major when using --from (default 24)')
    .option('--write', 'write changes to disk (default is a dry run)')
    .option('--force', 'skip the clean-git check (only with a backup)')
    .option('--branch <name>', 'create this branch before writing (requires --write)')
    .option('--commit', 'commit the changed files with message "nexus: <recipe ids>" (requires --write; never pushes)')
    .option('--diff', 'include a unified diff in the JSON report under patch; does not by itself write source files')
    .option('--patch-out <file>', 'write a git-apply patch to this file')
    .option('--check', 'dry run that exits 1 when any edit would be made (for CI); cannot be combined with --write')
    .option('--plan-out <file>', 'write a plan file (no source text) for "nexus apply"; needs a clean git tree; the file must be outside the project')
    .option('--pin <version>', 'exact approved release for exact-pin files, for example 24.22.3 (.tool-versions, volta); without it those sites stay REVIEW')
    .option('--stage <stage>', "rung or final. 'final' (the default when absent) also changes flags and engines for the end state; 'rung' leaves them")
    .option('--runtime <version>', 'the Node version the code runs on today (for example 20 or 20.11.1); overrides what is read from the project')
    .option('--require-baseline <evidenceDir>', 'refuse (exit 2, BASELINE_NOT_READY) unless "nexus baseline check" is READY for this evidence folder. Applies to a dry run too.')
    .option('--type-aware', 'load tsconfig.json when available for type-aware context')
    .option('--include-config', 'include config file recipes when auto-selecting via --from', false)
    .option('--format <kind>', 'json (default) or pretty: human-readable file-by-file view', 'json')
    .action(async (projectDir: string, opts: { recipe?: string[]; from?: string; to?: string; write?: boolean; force?: boolean; branch?: string; commit?: boolean; diff?: boolean; patchOut?: string; check?: boolean; planOut?: string; pin?: string; stage?: string; runtime?: string; requireBaseline?: string; typeAware?: boolean; includeConfig?: boolean; format?: string }) => {
      assertProjectDir(projectDir);
      if (opts.format && opts.format !== 'json' && opts.format !== 'pretty') throw new Error('--format must be json or pretty');
      if (opts.requireBaseline !== undefined) assertBaselineReady(projectDir, opts.requireBaseline);
      let recipeIds = opts.recipe ?? [];
      if (recipeIds.length === 0) {
        if (opts.from === undefined) throw new Error('run needs --recipe <ids...> or --from <major>');
        recipeIds = selectRecipesForTransition(Number(opts.from), Number(opts.to ?? TARGET_MAJOR), {
          includeConfig: opts.includeConfig === true,
        }).map((r) => r.id);
      }
      const report = await runRecipes(projectDir, recipeIds, {
        write: opts.write === true,
        force: opts.force === true,
        branch: opts.branch,
        commit: opts.commit === true,
        diff: opts.diff === true,
        patchOut: opts.patchOut,
        check: opts.check === true,
        planOut: opts.planOut,
        typeAware: opts.typeAware === true,
        beforeWrite: auditFile && auditOk ? () => {
          appendChainedAudit(auditFile, buildAuditRecord({
            command: commandName,
            args: argv.slice(2),
            exitCode: 0,
            durationMs: Date.now() - started,
            summary,
          }));
        } : undefined,
        context: {
          ...(opts.pin !== undefined ? { pin: opts.pin } : {}),
          ...(opts.stage !== undefined ? { stage: opts.stage as 'rung' | 'final' } : {}),
          ...(opts.runtime !== undefined ? { effectiveNode: opts.runtime } : {}),
        },
      });
      summary.filesScanned = report.filesScanned;
      summary.edits = report.totalEdits;
      if (opts.format === 'pretty') process.stdout.write(redactSecrets(renderRunPretty(report)));
      else print(report);
      if (report.plan) note(`plan written to ${report.plan.file} (${report.plan.files} file(s)); review it, then run: nexus apply <dir> --plan <file>`);
      if (report.rollbackManifest) note(`rollback manifest: ${report.rollbackManifest}`);
      if (report.rolledBack) note('a write failed verification; every file written in this run was restored');
      if (report.recovered) note(`restored ${report.recovered.length} file(s) from an interrupted write`);
      if (report.errors.length > 0) process.exitCode = 2;
      else if (report.check?.wouldChange) process.exitCode = 1;
    });

  withAudit(program.command('bump-runtime <projectDir>').description('Opt-in config recipe: move the Node version in Dockerfile, .nvmrc, .node-version, .tool-versions, package.json engines.node and GitHub setup-node to 24. Plain literals only; never touches a digest. Dry run by default; --write needs a clean git working tree. Never commits or pushes.'))
    .option('--write', 'write changes to disk (default is a dry run)')
    .option('--force', 'skip the clean-git check (only with a backup)')
    .option('--check', 'dry run that exits 1 when any edit would be made; cannot be combined with --write')
    .option('--pin <version>', 'the approved exact 24.x.y release, used to rewrite exact version pins (otherwise those are left for review)')
    .action(async (projectDir: string, opts: { write?: boolean; force?: boolean; check?: boolean; pin?: string }) => {
      assertProjectDir(projectDir);
      const report = await bumpRuntime(projectDir, { write: opts.write === true, force: opts.force === true, check: opts.check === true, pin: opts.pin });
      summary.filesScanned = report.filesScanned;
      summary.edits = report.totalEdits;
      print(report);
      if (report.rollbackManifest) note(`rollback manifest: ${report.rollbackManifest}`);
      if (report.rolledBack) note('a write failed verification; every file written in this run was restored');
      if (report.errors.length > 0) process.exitCode = 2;
      else if (report.check?.wouldChange) process.exitCode = 1;
    });

  withAudit(program.command('apply <projectDir>').description('Apply a plan made by "nexus run --plan-out". Refuses unless git HEAD, a clean tree, every file hash and the recomputed edits all match. Never pushes.'))
    .requiredOption('--plan <file>', 'the plan file')
    .action(async (projectDir: string, opts: { plan: string }) => {
      const report = await applyPlan(projectDir, opts.plan);
      summary.filesScanned = report.filesScanned;
      summary.edits = report.totalEdits;
      print(report);
      if (report.rollbackManifest) note(`rollback manifest: ${report.rollbackManifest}`);
      if (report.rolledBack) note('a write failed verification; every file written in this run was restored');
      else note(`applied ${report.totalEdits} edit(s) in ${report.changed.length} file(s); review with git diff, then commit`);
      if (report.errors.length > 0) process.exitCode = 2;
    });

  const configCmd = program.command('config').description('Multi-service configuration');
  withAudit(configCmd.command('validate <file>').description('Validate nexus.config.yaml and print the normalised config, or a list of {path, message}'))
    .action((file: string) => {
      const result = loadConfig(file);
      if (!result.ok) {
        print(result.errors);
        process.exitCode = 2;
        return;
      }
      print(result.config);
    });

  withAudit(program.command('report [projectDir]').description('Write report.json and report.md outside the project. Findings are file and line only. With --run <serviceDir>: write upgrade/service-report.html and .md for an upgrade run.'))
    .option('--from <major>', 'source Node major')
    .option('--to <major>', 'target Node major')
    .option('--out <dir>', 'evidence directory outside the project (with --run: the evidence folder of the run)')
    .option('--format <kind>', 'json (default: report.json and report.md), jsonl (findings.jsonl), csv (findings.csv), sarif (findings.sarif), junit (findings.junit.xml), full-html (full-report.html), all (all artefacts) or vscode (Problems lines). No code snippets. With --run: html (default), md or json.', 'json')
    .option('--run <serviceDir>', 'render the service report of an upgrade run after verifying its manifest')
    .action(async (projectDir: string | undefined, opts: { from?: string; to?: string; out?: string; format: string; run?: string }, cmd: Command) => {
      if (opts.run !== undefined) {
        if (projectDir !== undefined || opts.from !== undefined || opts.to !== undefined) throw new Error('--run cannot be combined with <projectDir>, --from or --to');
        const format = cmd.getOptionValueSource('format') === 'default' ? 'html' : opts.format;
        await ctx.run(() => runReportRun({ run: opts.run!, format, out: opts.out }));
        return;
      }
      const missing = legacyReportMissing(projectDir, opts);
      if (missing !== null) throw new Error(missing);
      assertProjectDir(projectDir!);
      if (!['json', 'jsonl', 'csv', 'sarif', 'junit', 'full-html', 'all', 'vscode'].includes(opts.format)) {
        throw new Error('--format must be json, jsonl, csv, sarif, junit, full-html, all or vscode');
      }
      const report = await writeReport(projectDir!, Number(opts.from), Number(opts.to), opts.out!, (opts.format === 'vscode' ? 'json' : opts.format) as ReportFormat);
      summary.filesScanned = report.detect.filesScanned;
      summary.findingsBySeverity = report.detect.countsBySeverity;
      if (opts.format === 'json') print(report);
      else if (opts.format === 'vscode') {
        const v = reportToVscode(report, { projectDir: path.resolve(projectDir!) });
        for (const l of v.lines) console.log(redactSecrets(l));
        for (const w of v.warnings) note(w);
      } else if (opts.format === 'all') {
        const outDir = path.resolve(opts.out!);
        print({
          format: 'all',
          files: ['report.json', 'report.md', 'findings.jsonl', 'findings.csv', 'findings.sarif', 'findings.junit.xml', 'full-report.html'].map((f) => path.join(outDir, f)),
          rows: report.register.length,
          verdict: report.detect.verdict,
        });
      } else {
        const fileName = opts.format === 'jsonl'
          ? 'findings.jsonl'
          : opts.format === 'csv'
            ? 'findings.csv'
            : opts.format === 'sarif'
              ? 'findings.sarif'
              : opts.format === 'full-html'
                ? 'full-report.html'
                : 'findings.junit.xml';
        print({ format: opts.format, file: path.join(path.resolve(opts.out!), fileName), rows: report.register.length, verdict: report.detect.verdict, files: report.detect.files });
      }
      if (report.detect.errors.length > 0) process.exitCode = 2;
    });

  withAudit(program.command('compare-report').description('Generate an offline Before vs After HTML compare report from two report.json files.'))
    .requiredOption('--before <file>', 'path to the before report.json')
    .requiredOption('--after <file>', 'path to the after report.json')
    .requiredOption('--out <dir>', 'directory to write compare-report.html')
    .action((opts: { before: string; after: string; out: string }) => {
      const dest = writeCompareReport(opts.before, opts.after, opts.out);
      print({ format: 'compare-html', file: dest });
    });

  withAudit(program.command('fix <projectDir>').description('Guided fixer for REVIEW sites (Buffer constructor, util.isError, fs.truncate(fd)). Dry run by default; --write needs a clean git tree unless --force.'))
    .option('--write', 'write accepted changes to disk (default is a dry run)')
    .option('--force', 'skip the clean-git check (only with a backup)')
    .option('--interactive', 'prompt interactively for each REVIEW site')
    .option('--accept-all', 'accept all discovered REVIEW sites without prompting')
    .action(async (projectDir: string, opts: { write?: boolean; force?: boolean; interactive?: boolean; acceptAll?: boolean }) => {
      assertProjectDir(projectDir);
      const report = await runFix(projectDir, {
        write: opts.write === true,
        force: opts.force === true,
        interactive: opts.interactive === true,
        acceptAll: opts.acceptAll === true,
      });
      print(report);
    });

  program.command('mcp').description('Start a local stdio JSON-RPC 2.0 MCP server exposing NEXUS read-only tools for AI coding agents.')
    .option('--root <dir>', 'workspace root directory to confine MCP projectDir arguments (defaults to NEXUS_MCP_ROOT or cwd)')
    .action(async (opts: { root?: string }) => {
      await startMcpServer({ allowedRoot: opts.root });
    });

  withAudit(program.command('study <evidenceRoot>').description('Count findings by rule, severity and confidence across the services in an evidence folder (from migrate-all or report --format jsonl). Reads no source code.'))
    .action((evidenceRoot: string) => {
      const report = studyEvidence(evidenceRoot);
      print(report);
      if (report.files.some((f) => f.status === 'error')) process.exitCode = 2;
    });

  withAudit(program.command('deps <projectDir>').description('Report dependency engines, install scripts, native hints and dependency-database verdicts from package-lock.json. Does not regenerate a lockfile.'))
    .requiredOption('--target <major>', 'target Node major, for example 24 (the dependency database describes Node 24 only)')
    .option('--compat-file <path>', 'use this dependency database instead of the built-in one (validated; refused when invalid)')
    .option('--today <date>', 'YYYY-MM-DD used for the database staleness rules (default: the clock)')
    .option('--strict', 'exit 1 when the database is older than 180 days, or when any package has a blocker verdict')
    .option('--fail-on <verdict>', 'exit 1 when any package has this verdict or a more severe one (blocker, replace, upgrade, verify)')
    .option('--leap <catalog>', 'also check every dependency against this LEAP catalog export (offline); adds a "leap" object to the report')
    .option('--depdb <file>', 'with --leap: dependency database (nexus-depdb or dependency-compat.json); default NEXUS_DEPDB')
    .option('--leap-host <host>', 'with --leap: a host name or registry URL that is LEAP (repeatable); default NEXUS_LEAP_HOSTS', (v: string, p: string[] = []) => [...p, v])
    .option('--max-age-days <n>', 'with --leap: the catalog is stale when older than this many days (default 30)')
    .option('--now <iso>', 'with --leap: the instant for the catalog age (ISO-8601; default the clock)')
    .option('--unused', 'report declared direct dependencies not imported in source files or scripts')
    .option('--why <pkg>', 'explain shortest dependency chains from root dependencies to <pkg>')
    .action(async (projectDir: string, opts: { target: string; compatFile?: string; today?: string; strict?: boolean; failOn?: string; leap?: string; depdb?: string; leapHost?: string[]; maxAgeDays?: string; now?: string; unused?: boolean; why?: string }) => {
      assertProjectDir(projectDir);
      const target = Number(opts.target);
      if (!Number.isInteger(target)) throw new Error('--target must be an integer');
      let today: Date | undefined;
      if (opts.today !== undefined) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.today) || Number.isNaN(Date.parse(opts.today + 'T00:00:00Z'))) throw new Error('--today must be a date such as 2026-11-28');
        today = new Date(opts.today + 'T00:00:00Z');
      }
      const order = ['blocker', 'replace', 'upgrade', 'verify'];
      if (opts.failOn !== undefined && !order.includes(opts.failOn)) throw new Error(`--fail-on must be one of: ${order.join(', ')}`);
      const report = analyseLockfile(projectDir, target, { compatFile: opts.compatFile, today });
      summary.filesScanned = 1;
      const leap = opts.leap === undefined ? undefined
        : leapForDeps(projectDir, leapOptionsFromFlags({ catalog: opts.leap, depdb: opts.depdb, leapHost: opts.leapHost, maxAgeDays: opts.maxAgeDays, now: opts.now, target: String(target) }));
      const extra: Record<string, unknown> = {};
      if (leap !== undefined) extra.leap = leap;
      if (opts.unused) extra.unusedDirect = await findUnusedDirectDeps(projectDir);
      if (opts.why) extra.whyPaths = findWhyPaths(projectDir, opts.why);
      print(Object.keys(extra).length > 0 ? { ...report, ...extra } : report);
      const c = report.compat;
      if (c.evaluated && c.database && c.counts) {
        if (c.database.stale) note(c.database.note);
        if (opts.strict && (c.database.staleness === 'fail' || c.counts.blocker > 0)) process.exitCode = 1;
        if (opts.failOn !== undefined) {
          const limit = order.indexOf(opts.failOn);
          if (order.slice(0, limit + 1).some((v) => (c.counts as Record<string, number>)[v]! > 0)) process.exitCode = 1;
        }
      }
    });

  withAudit(program.command('certs <projectDir>').description('Inventory certificates and key files. Reports file, type and size only. Never prints PEM or key material.'))
    .action(async (projectDir: string) => {
      assertProjectDir(projectDir);
      const report = await inventoryCerts(projectDir);
      summary.filesScanned = report.files.length;
      print(report);
      if (report.errors.length > 0) process.exitCode = 2;
    });

  withAudit(program.command('validate <projectDir>')
    .description(`${VALIDATE_WARNING} Without --execute, every stage is not run.`))
    .option('--node <major>', 'target Node major', String(TARGET_MAJOR))
    .option('--provider <kind>', 'docker, path or none', 'none')
    .option('--node-bin <path>', 'node binary used by the path provider')
    .option('--execute', 'run install, lint, test and build. This runs the service code.')
    .option('--allow-scripts', 'allow dependency install scripts (default is npm ci --ignore-scripts)')
    .option('--out <dir>', 'evidence directory outside the project')
    .action((projectDir: string, opts: { node: string; provider: string; nodeBin?: string; execute?: boolean; allowScripts?: boolean; out?: string }) => {
      assertProjectDir(projectDir);
      const node = Number(opts.node);
      if (!Number.isInteger(node)) throw new Error('--node must be an integer');
      if (opts.provider !== 'docker' && opts.provider !== 'path' && opts.provider !== 'none') {
        throw new Error('--provider must be docker, path or none');
      }
      const report = validateProject(projectDir, {
        node,
        provider: opts.provider,
        nodeBin: opts.nodeBin,
        execute: opts.execute === true,
        allowScripts: opts.allowScripts === true,
        out: opts.out,
      });
      print(report);
      if (report.stages.some((s) => s.status === 'failed')) process.exitCode = 1;
    });

  withAudit(program.command('migrate-all').description('Run scan, detect, recipes and a report for every service in a config file. One failure does not stop the others. Never pushes.'))
    .requiredOption('--config <file>', 'path to nexus.config.yaml')
    .requiredOption('--out <dir>', 'evidence directory outside every service')
    .option('--write', 'write recipe changes (default is dry run; requires a clean git tree per service)')
    .option('--concurrency <n>', 'maximum services in flight', '2')
    .action(async (opts: { config: string; out: string; write?: boolean; concurrency: string }) => {
      const concurrency = Number(opts.concurrency);
      if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency must be a positive integer');
      const result = await migrateAll(opts.config, { out: opts.out, write: opts.write === true, concurrency });
      print(result);
      if (result.failed > 0) process.exitCode = 2;
    });

  withAudit(program.command('sbom <projectDir>').description('Write a minimal CycloneDX 1.5 inventory from package-lock.json. Not a replacement for the bank\'s approved SCA tooling.'))
    .requiredOption('--out <file>', 'where to write the JSON document')
    .action((projectDir: string, opts: { out: string }) => {
      assertProjectDir(projectDir);
      const result = buildSbomResult(projectDir);
      writeFileSync(path.resolve(opts.out), JSON.stringify(result.doc, null, 2) + '\n', 'utf8');
      // Version 1 is partial: the printed result says so at the top level (the file stays a pure CycloneDX document).
      print(result.partial ? { partial: true, missing: result.missing, lockfileVersion: result.lockfileVersion, ...result.doc } : result.doc);
      if (result.partial) note('package-lock.json is lockfileVersion 1: the inventory is partial (no engines, install-script or peer data)');
    });

  withAudit(program.command('test-gen <projectDir>').description('Discover HTTP routes and public exports via inventory and generate a runnable Node.js characterization test suite outside the project.'))
    .requiredOption('--out <dir>', 'directory outside the project to write generated characterization tests')
    .option('--format <kind>', 'json (default) or pretty', 'json')
    .action((projectDir: string, opts: { out: string; format: string }) => {
      assertProjectDir(projectDir);
      const r = runTestGen({ dir: projectDir, out: opts.out, format: opts.format });
      if (r.stderr) for (const l of r.stderr) note(l);
      if (r.stdout !== undefined) {
        if (typeof r.stdout === 'string') process.stdout.write(redactSecrets(r.stdout));
        else print(r.stdout);
      }
      process.exitCode = r.exitCode;
    });

  withAudit(program.command('preview <projectDir>').description('Generate a non-mutating migration diff preview with risk classification and estimated edits.'))
    .option('--from <major>', 'current Node.js major', '18')
    .option('--to <major>', 'target Node.js major', String(TARGET_MAJOR))
    .option('--include-config', 'include config file recipes', false)
    .action(async (projectDir: string, opts: { from: string; to: string; includeConfig: boolean }) => {
      assertProjectDir(projectDir);
      const report = await generateMigrationPreview(projectDir, {
        fromMajor: Number(opts.from),
        toMajor: Number(opts.to),
        includeConfig: opts.includeConfig === true,
      });
      print(report);
    });

  withAudit(program.command('audit-security <projectDir>').description('Run banking-grade security audit (weak crypto, hardcoded secrets, native/install-script risks). Read-only.'))
    .option('--strict', 'exit 1 if critical or high findings require security review', false)
    .action(async (projectDir: string, opts: { strict: boolean }) => {
      assertProjectDir(projectDir);
      const report = await auditBankingSecurity(projectDir);
      print(report);
      if (opts.strict && report.requiresSecurityReview) process.exitCode = 1;
    });

  withAudit(program.command('cicd <provider>').description('Generate CI/CD pipeline templates (github-actions, jenkins, gitlab-ci, azure-devops, bitbucket-pipelines, generic).'))
    .option('--to <major>', 'target Node.js major', String(TARGET_MAJOR))
    .option('--out <file>', 'write template to file instead of stdout')
    .action(async (provider: string, opts: { to: string; out?: string }) => {
      const validProviders: CiCdProvider[] = ['github-actions', 'jenkins', 'gitlab-ci', 'azure-devops', 'bitbucket-pipelines', 'generic'];
      if (!validProviders.includes(provider as CiCdProvider)) {
        throw new Error(`Unsupported CI/CD provider "${provider}". Expected one of: ${validProviders.join(', ')}`);
      }
      const { generateCiCdTemplate } = await import('../enterprise/cicd.js');
      const template = generateCiCdTemplate(provider as CiCdProvider, Number(opts.to));
      if (opts.out) {
        writeFileSync(path.resolve(opts.out), template, 'utf8');
        print({ provider, targetMajor: Number(opts.to), writtenTo: path.resolve(opts.out) });
      } else {
        process.stdout.write(template);
      }
    });

  withAudit(program.command('ai-diagnose <projectDir>').description('Run the 8-agent MultiAgentCoordinator diagnostic workflow (zero-egress deterministic mode by default).'))
    .option('--from <major>', 'current Node.js major', '18')
    .option('--to <major>', 'target Node.js major', String(TARGET_MAJOR))
    .option('--ai-provider <kind>', 'AI provider (none, openai, azure-openai, anthropic, local, enterprise-hosted)', 'none')
    .option('--model <name>', 'AI model name')
    .option('--endpoint <url>', 'custom AI endpoint URL')
    .option('--auth-env <var>', 'environment variable holding the AI API key')
    .action(async (projectDir: string, opts: { from: string; to: string; aiProvider: string; model?: string; endpoint?: string; authEnv?: string }) => {
      assertProjectDir(projectDir);
      const [{ createAiProvider }, { MultiAgentCoordinator }] = await Promise.all([
        import('../ai/provider.js'),
        import('../ai/agents.js'),
      ]);
      const provider = createAiProvider({
        kind: opts.aiProvider as AiProviderKind,
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
        ...(opts.authEnv ? { authEnvVar: opts.authEnv } : {}),
      });
      const coordinator = new MultiAgentCoordinator(provider);
      const report = await coordinator.run(projectDir, {
        fromMajor: Number(opts.from),
        toMajor: Number(opts.to),
      });
      print(report);
    });

  program.command('serve').description('Start the local NEXUS HTTP Control-Plane API & Web Dashboard (binds 127.0.0.1 by default).')
    .option('--port <port>', 'HTTP port to listen on', '4310')
    .option('--host <host>', 'host interface to bind', '127.0.0.1')
    .option('--auth-env <var>', 'environment variable holding the HMAC signing secret for Bearer auth')
    .option('--state-dir <dir>', 'persistent control-plane state directory', '.nexus-control-plane')
    .option('--campaign-root <dir>', 'control-plane root directory for migration campaigns')
    .option('--rate-limit <n>', 'per-IP HTTP requests per minute limit', '120')
    .action(async (opts: { port: string; host: string; authEnv?: string; stateDir?: string; campaignRoot?: string; rateLimit?: string }) => {
      const { startNexusServer } = await import('../api/server.js');
      const authSecret = opts.authEnv ? process.env[opts.authEnv] : undefined;
      const campaignRoot = opts.campaignRoot ?? opts.stateDir;
      const rateLimitPerMin = opts.rateLimit ? Number(opts.rateLimit) : undefined;
      const handle = await startNexusServer({
        port: Number(opts.port),
        host: opts.host,
        allowedRoots: Array.from(new Set([path.resolve(campaignRoot ?? '.'), process.cwd(), os.tmpdir()])),
        ...(opts.stateDir ? { stateDir: opts.stateDir } : {}),
        ...(campaignRoot ? { campaignRoot } : {}),
        ...(rateLimitPerMin && Number.isFinite(rateLimitPerMin) ? { rateLimitPerMin } : {}),
        ...(authSecret ? { authSecret } : {}),
      });
      print({
        status: 'listening',
        url: handle.url,
        port: handle.port,
        authRequired: handle.authRequired,
        ...(handle.authToken ? { authToken: handle.authToken } : {}),
        stateDir: opts.stateDir,
        campaignRoot,
      });
    });

  program.command('worker').description('Run a remote NEXUS worker against a Control-Plane server (`nexus serve`).')
    .requiredOption('--server <url>', 'Control-Plane base URL (e.g. http://127.0.0.1:4310)')
    .option('--id <workerId>', 'unique worker identifier', `worker-${process.pid}`)
    .option('--token-env <var>', 'environment variable holding the Bearer token')
    .option('--write', 'apply SAFE writes on leased jobs (default: read-only detect)')
    .option('--loop', 'continuously poll for jobs until SIGINT/SIGTERM')
    .option('--poll-ms <ms>', 'idle poll interval in milliseconds for --loop', '2000')
    .option('--once', 'process at most one leased job and exit', true)
    .action(async (opts: { server: string; id: string; tokenEnv?: string; write?: boolean; loop?: boolean; pollMs?: string; once?: boolean }) => {
      const { runRemoteWorkerOnce, runRemoteWorkerLoop } = await import('../control-plane/worker-client.js');
      const token = opts.tokenEnv ? process.env[opts.tokenEnv] : undefined;
      if (opts.loop) {
        const ac = new AbortController();
        const stop = () => ac.abort();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        const results = await runRemoteWorkerLoop({
          serverUrl: opts.server,
          workerId: opts.id,
          token,
          write: Boolean(opts.write),
          pollIntervalMs: Number(opts.pollMs ?? 2000),
          signal: ac.signal,
        });
        print({ mode: 'loop', runs: results.length, completed: results.filter((r) => r.status === 'completed').length, failed: results.filter((r) => r.status === 'failed').length });
        return;
      }
      const res = await runRemoteWorkerOnce({
        serverUrl: opts.server,
        workerId: opts.id,
        token,
        write: Boolean(opts.write),
      });
      print(res);
      if (res.status === 'failed') process.exitCode = 1;
    });

  withAudit(program.command('visualize <kind> <projectDir>').description('Export deterministic diagrams (module-graph, deps-graph, hops, findings) as Mermaid, DOT, SVG, or JSON.'))
    .option('--format <fmt>', 'mermaid (default), dot, svg, or json', 'mermaid')
    .option('--from <major>', 'source Node major for hops diagram', '18')
    .option('--to <major>', 'target Node major for hops diagram', String(TARGET_MAJOR))
    .option('--out <file>', 'write rendered diagram to file instead of stdout')
    .action(async (kind: string, projectDir: string, opts: { format: string; from: string; to: string; out?: string }) => {
      assertProjectDir(projectDir);
      if (opts.format !== 'mermaid' && opts.format !== 'dot' && opts.format !== 'svg' && opts.format !== 'json') {
        throw new Error('--format must be one of: mermaid, dot, svg, json');
      }
      const [
        { moduleGraphToDiagram, dependencyGraphToDiagram, hopsToDiagram, findingsHeatmapToDiagram },
        { renderMermaid, renderDot, renderSvg },
        { writeOutputAtomic },
      ] = await Promise.all([
        import('../visuals/generators.js'),
        import('../visuals/render.js'),
        import('../core/safe-write.js'),
      ]);

      let model;
      if (kind === 'module-graph') {
        const { buildModuleSymbolGraph } = await import('../intelligence/module-graph.js');
        model = moduleGraphToDiagram(await buildModuleSymbolGraph(path.resolve(projectDir)));
      } else if (kind === 'deps-graph') {
        const { buildDependencyGraph } = await import('../deps/graph.js');
        model = dependencyGraphToDiagram(buildDependencyGraph(path.resolve(projectDir)));
      } else if (kind === 'hops') {
        const { buildHops } = await import('../upgrade/hops.js');
        model = hopsToDiagram(buildHops(Number(opts.from), 'stepwise', {}, Number(opts.to)));
      } else if (kind === 'findings') {
        model = findingsHeatmapToDiagram(await detectInDir(projectDir));
      } else {
        throw new Error(`Unsupported diagram kind "${kind}". Expected: module-graph, deps-graph, hops, findings`);
      }

      const rendered = opts.format === 'json'
        ? JSON.stringify(model, null, 2) + '\n'
        : opts.format === 'dot'
          ? renderDot(model)
          : opts.format === 'svg'
            ? renderSvg(model)
            : renderMermaid(model);

      if (opts.out) {
        writeOutputAtomic(path.resolve(opts.out), rendered);
        print({ kind, format: opts.format, writtenTo: path.resolve(opts.out), nodes: model.nodes.length, edges: model.edges.length });
      } else {
        process.stdout.write(rendered);
      }
    });

  withAudit(program.command('evidence-pack <projectDir>').description('Generate a signed offline auditor evidence pack (report, SBOM, module graph, SHA-256 manifest).'))
    .requiredOption('--out <dir>', 'output directory outside the scanned project')
    .option('--from <major>', 'source Node.js major', '18')
    .option('--to <major>', 'target Node.js major', String(TARGET_MAJOR))
    .option('--sign-env <var>', 'environment variable holding optional HMAC-SHA256 signing secret')
    .action(async (projectDir: string, opts: { out: string; from: string; to: string; signEnv?: string }) => {
      assertProjectDir(projectDir);
      const { createEvidencePack } = await import('../enterprise/evidence-pack.js');
      const signingSecret = opts.signEnv ? process.env[opts.signEnv] : undefined;
      const res = await createEvidencePack(projectDir, opts.out, {
        from: Number(opts.from),
        to: Number(opts.to),
        ...(signingSecret ? { signingSecret } : {}),
      });
      print({ outDir: res.outDir, manifestPath: res.manifestPath, files: res.manifest.files.length, signed: Boolean(res.manifest.hmacSha256) });
    });

  withAudit(program.command('rules-json').description('Export machine-readable NEXUS rule provenance (IDs, severity, Node major, source, limitations).'))
    .option('--out <file>', 'write JSON to file instead of stdout')
    .action(async (opts: { out?: string }) => {
      const [{ ALL_RULES }, { writeOutputAtomic }] = await Promise.all([
        import('../detect/rules.js'),
        import('../core/safe-write.js'),
      ]);
      const payload = { schema: 1, nexusVersion: NEXUS_VERSION, count: ALL_RULES.length, rules: ALL_RULES };
      const json = JSON.stringify(payload, null, 2) + '\n';
      if (opts.out) {
        writeOutputAtomic(path.resolve(opts.out), json);
        print({ writtenTo: path.resolve(opts.out), count: ALL_RULES.length });
      } else {
        process.stdout.write(json);
      }
    });

  program.command('completion <shell>').description('Print shell completion script for bash or zsh.')
    .action((shell: string) => {
      if (shell !== 'bash' && shell !== 'zsh') {
        throw new Error(`Unsupported shell "${shell}". Expected bash or zsh.`);
      }
      const cmds = 'scan analyze detect plan preview run apply suggest fix upgrade baseline compare deps frameworks audit-security cicd ai-diagnose serve mcp report rollback doctor';
      if (shell === 'zsh') {
        process.stdout.write(`#compdef nexus enbd-nexus\n_nexus() {\n  local -a subcmds\n  subcmds=(${cmds})\n  _describe 'command' subcmds\n}\ncompdef _nexus nexus enbd-nexus\n`);
      } else {
        process.stdout.write(`_nexus_complete() {\n  local cur="\${COMP_WORDS[COMP_CWORD]}"\n  COMPREPLY=( $(compgen -W "${cmds}" -- "$cur") )\n}\ncomplete -F _nexus_complete nexus enbd-nexus\n`);
      }
    });

  const ctx = makeCliContext(program, { withAudit, print, note, summary });
  registerExplain(ctx);
  registerInit(ctx);
  registerDoctorV2(ctx);
  registerSuggest(ctx);
  registerUpgrade(ctx);
  registerBaseline(ctx);
  registerLeap(ctx);
  registerSelftest(ctx);
  registerInventory(ctx);
  registerReview(ctx);
  registerFleet(ctx);
  registerMemory(ctx);
  registerProbe(ctx);
  registerReplay(ctx);
  registerOpen(ctx);
  registerGuard(ctx);
  registerAudit(ctx);
  registerWorkspace(ctx);
  registerRuntimeMap(ctx);
  registerOrg(ctx);
  registerRecipeSdk(ctx);
  registerDepsIntel(ctx);
  registerCompat(ctx);
  registerRecipes(ctx);
  registerDepsEngine(ctx);
  registerEnterprise(ctx);
  registerHealing(ctx);
  registerPlugins(ctx);
  registerIntelligence(ctx);
  registerControlPlane(ctx);
  registerRuntime(ctx);
  registerUndo(ctx);

  try {
    await program.parseAsync(argv);
  } catch (e) {
    if (e instanceof CommanderError) {
      if (e.code === 'commander.helpDisplayed' || e.code === 'commander.version' || e.code === 'commander.help') {
        process.exitCode = e.exitCode;
      } else {
        console.error('nexus: ' + redactSecrets(e.message));
        process.exitCode = 2;
      }
    } else {
      console.error('nexus: ' + redactSecrets(e instanceof Error ? e.message : String(e)));
      process.exitCode = 2;
    }
  } finally {
    if (auditFile && auditOk) {
      try {
        appendChainedAudit(auditFile, buildAuditRecord({
          command: commandName,
          args: commandName === 'review pr' || commandName === 'review plan' ? commandName.split(' ') : argv.slice(2),
          exitCode: process.exitCode ?? 0,
          durationMs: Date.now() - started,
          summary,
        }));
      } catch (e) {
        console.error('nexus: ' + redactSecrets(e instanceof Error ? e.message : String(e)));
        process.exitCode = 2;
      }
    }
  }
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  await main();
}
