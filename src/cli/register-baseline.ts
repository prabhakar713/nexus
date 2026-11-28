import type { CliContext } from '../core/cmd.js';
import { runBaselineCheck, runBaselineInit, runBaselineRecord } from '../commands/baseline.js';
import { runCompare } from '../commands/compare.js';

const collect = (value: string, previous: string[] = []): string[] => [...previous, value];

/** Registers `nexus baseline init|record|check` and `nexus compare` (T42). Wire it from src/cli/index.ts: `registerBaseline(ctx)`. */
export function registerBaseline(ctx: CliContext): void {
  const baseline = ctx.program.command('baseline').description('Prove behaviour is unchanged: evidence captured on the old Node before any change (init, record, check). NEXUS stores and checks evidence; your own harness replays scenarios.');

  ctx.withAudit(baseline.command('init <dir>').description('Create the baseline evidence folder (outside the service directory) with the interview template, an empty scenario list and the thresholds.'))
    .requiredOption('--evidence <evidenceDir>', 'evidence folder, OUTSIDE the service directory (its parent must exist)')
    .option('--from <major>', 'the old Node major, 14 to 23 (default: the single major engines.node allows)')
    .option('--ticket <id>', 'change ticket id')
    .option('--actor <name>', 'who is recording (default: NEXUS_ACTOR or the OS user name)')
    .option('--min-scenarios <n>', 'scenarios required (default 3)')
    .option('--min-critical <n>', 'critical scenarios required (default 1)')
    .option('--weak-coverage-pct <n>', 'line coverage below this percent is weak (default 60)')
    .option('--min-characterization <n>', 'characterization tests required when coverage is weak or unknown (default 5)')
    .option('--now <iso>', 'the instant to record (ISO-8601, default: the clock; tests pass it)')
    .action(async (dir: string, opts: { evidence: string; from?: string; ticket?: string; actor?: string; minScenarios?: string; minCritical?: string; weakCoveragePct?: string; minCharacterization?: string; now?: string }) => {
      await ctx.run(() => {
        const now = parseNow(opts.now);
        if (now === 'bad') return { exitCode: 2, stderr: ['USAGE: --now must be an ISO-8601 instant ending in Z'] };
        return runBaselineInit({ dir, evidence: opts.evidence, from: opts.from, ticket: opts.ticket, actor: opts.actor, minScenarios: opts.minScenarios, minCritical: opts.minCritical, weakCoveragePct: opts.weakCoveragePct, minCharacterization: opts.minCharacterization, now });
      });
    });

  ctx.withAudit(baseline.command('record <dir>').description('Record one piece of baseline evidence: test-run, coverage, characterization, signoff (human-only) or scenario-results. Never overwrites a file.'))
    .requiredOption('--evidence <evidenceDir>', 'evidence folder created by "baseline init"')
    .requiredOption('--type <kind>', 'test-run | coverage | characterization | signoff | scenario-results')
    .option('--actor <name>', 'who is recording (default: NEXUS_ACTOR or the OS user name)')
    .option('--now <iso>', 'the instant to record (ISO-8601, default: the clock)')
    .option('--phase <phase>', 'test-run: baseline-old')
    .option('--node-version <x.y.z>', 'test-run: the Node version the tests ran on (declared, not detected)')
    .option('--exit-code <n>', 'test-run: exit code of the test command')
    .option('--passed <n>', 'test-run: passed tests')
    .option('--failed <n>', 'test-run: failed tests')
    .option('--skipped <n>', 'test-run: skipped tests')
    .option('--duration-ms <n>', 'test-run: duration in milliseconds')
    .option('--command-label <label>', 'test-run: a short label such as "npm test" (never the real command line; no "--")')
    .option('--junit <file>', 'test-run: read tests, failures, errors, skipped and time from a JUnit file (numeric attributes only)')
    .option('--summary <file>', 'coverage: coverage-summary.json (default: <dir>/coverage/coverage-summary.json)')
    .option('--title <label>', 'characterization: a short title')
    .option('--test-ref <label>', 'characterization: the test file or name, for example test/characterization/transfer.spec.js')
    .option('--status <status>', 'characterization: planned | passing-old')
    .option('--scenario-id <id>', 'characterization: the scenario it pins, for example SC-001')
    .option('--scope <scope>', 'signoff: scenarios')
    .option('--role <role>', 'signoff: domain-owner')
    .option('--approver <name>', 'signoff: the domain owner (must differ from --actor). Human-only: an attestation by name, not verified identity.')
    .option('--approval-ref <ref>', 'signoff: approval reference in the bank system')
    .option('--ticket <id>', 'signoff: change ticket (default: the one in baseline.json)')
    .option('--runtime <old|new>', 'scenario-results: which runtime the file describes')
    .option('--file <results.json>', 'scenario-results: the results file written by your replay harness')
    .action(async (dir: string, opts: Record<string, string | undefined>) => {
      await ctx.run(() => {
        const now = parseNow(opts.now);
        if (now === 'bad') return { exitCode: 2, stderr: ['USAGE: --now must be an ISO-8601 instant ending in Z'] };
        return runBaselineRecord({
          dir, evidence: opts.evidence!, type: opts.type!, actor: opts.actor, now, phase: opts.phase, nodeVersion: opts.nodeVersion, exitCode: opts.exitCode, passed: opts.passed,
          failed: opts.failed, skipped: opts.skipped, durationMs: opts.durationMs, commandLabel: opts.commandLabel, junit: opts.junit, summary: opts.summary, title: opts.title,
          testRef: opts.testRef, status: opts.status, scenarioId: opts.scenarioId, scope: opts.scope, role: opts.role, approver: opts.approver, approvalRef: opts.approvalRef,
          ticket: opts.ticket, runtime: opts.runtime, file: opts.file,
        });
      });
    });

  ctx.withAudit(baseline.command('check <dir>').description('Check baseline requirements BL-01 to BL-08. Read-only. Exit 0 READY, 1 NOT_READY (with the unmet list), 2 for unreadable evidence.'))
    .requiredOption('--evidence <evidenceDir>', 'evidence folder, outside the service directory')
    .option('--format <kind>', 'json (default) or text', 'json')
    .action(async (dir: string, opts: { evidence: string; format: string }) => {
      await ctx.run(() => runBaselineCheck({ dir, evidence: opts.evidence, format: opts.format }));
    });

  ctx.withAudit(ctx.program.command('compare <oldEvidence> <newEvidence>').description('Compare scenario results from the old Node and from Node 24 by scenario id (status, header names, body hash, timing). Arguments are a results file or a folder holding scenario-results.json. Exit 0 CLEAN, 1 otherwise, 2 invalid input.'))
    .option('--scenarios <file>', 'scenarios.json: the expected scenario ids (an expected scenario with no result is reported, never assumed fine)')
    .option('--expect-new <major>', 'the Node major the new results must come from (default 24)')
    .option('--timing-ratio <n>', 'warn when new/old duration is above this ratio (default 2)')
    .option('--timing-min-ms <n>', 'and the slowdown is at least this many ms (default 50)')
    .option('--ignore-header <name>', 'also ignore this header name (repeatable)', collect)
    .option('--project <dir>', 'a service directory the --out file must stay out of (repeatable)', collect)
    .option('--out <file>', 'also write the JSON here (outside every project; never overwrites)')
    .action(async (oldEvidence: string, newEvidence: string, opts: { scenarios?: string; expectNew?: string; timingRatio?: string; timingMinMs?: string; ignoreHeader?: string[]; project?: string[]; out?: string }) => {
      await ctx.run(() => runCompare({ old: oldEvidence, new: newEvidence, scenarios: opts.scenarios, expectNew: opts.expectNew, timingRatio: opts.timingRatio, timingMinMs: opts.timingMinMs, ignoreHeader: opts.ignoreHeader, project: opts.project, out: opts.out }));
    });
}

function parseNow(value: string | undefined): Date | undefined | 'bad' {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return 'bad';
  const t = Date.parse(value);
  return Number.isNaN(t) ? 'bad' : new Date(t);
}
