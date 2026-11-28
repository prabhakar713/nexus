import type { Command } from 'commander';
import type { CliContext } from '../core/cmd.js';
import type { FleetDeps } from '../fleet/context.js';
import { runFleetGate, runFleetHistory, runFleetReport, runFleetStatus, runFleetVerify } from '../commands/fleet-read.js';
import { runFleetNext } from '../commands/fleet-next.js';
import {
  runFleetAdvance, runFleetApprove, runFleetBlock, runFleetFinish, runFleetInit, runFleetStart, runFleetUnblock,
} from '../commands/fleet-write.js';

/**
 * `nexus fleet ...` (T44, SPEC phase 3 section 4.5): the one-service-at-a-time upgrade ledger. Registered with `registerFleet(ctx)`; the handlers are
 * pure (src/commands/fleet-*.ts); `deps` (tests only) injects the fs, the baseline check port and the clock. `--fleet <dir>` falls back to NEXUS_FLEET. The state-changing subcommands are human-only (SPEC 9: they are in the deny list of
 * the agent kit) and take --actor (default NEXUS_ACTOR, then the OS user) and --now (an ISO instant, for tests and replays).
 */
export function registerFleet(ctx: CliContext, deps?: Partial<FleetDeps>): Command {
  const fleet = ctx.program.command('fleet')
    .description('Roll a Node.js upgrade through a fleet one service at a time: a hash-chained ledger, state gates, approvals (attestations by name, not verified identities) and a definition of done. Never writes in a service repository.');

  const sub = (name: string, description: string): Command => ctx.withAudit(fleet.command(name).description(description));
  const fleetOpt = (c: Command): Command => c.option('--fleet <dir>', 'Fleet folder with fleet.json and ledger.jsonl (default: NEXUS_FLEET)');
  const writeOpts = (c: Command): Command => fleetOpt(c)
    .option('--actor <name>', 'Who runs the command (default: NEXUS_ACTOR, then the OS user)')
    .option('--now <iso>', 'The time to record (an ISO instant; default: the clock)');
  const evidenceOpts = (c: Command): Command => c
    .option('--evidence <dir>', 'Evidence folder (outside the service folder)')
    .option('--compare-file <file>', 'Output of `nexus compare --json` (outside the service folder)')
    .option('--tests-green-old', 'Attest that the service tests pass on the old Node.js')
    .option('--tests-green-new', 'Attest that the service tests pass on Node.js 24')
    .option('--accept-differences', 'Accept a compare verdict of DIFFERENCES (needs --reason-code)')
    .option('--rollback-rehearsed', 'Attest that the rollback was rehearsed');
  const collect = (value: string, previous: string[] | undefined): string[] => [...(previous ?? []), value];

  writeOpts(sub('init', 'Validate fleet.json and write the ledger genesis (once)'))
    .action((o: { fleet?: string; actor?: string; now?: string }) =>
      ctx.run(() => runFleetInit({ fleet: o.fleet, actor: o.actor, now: o.now }, deps)));

  fleetOpt(sub('status', 'Show the fleet (or one service): state, next gate, approvals, definition of done, ledger head'))
    .argument('[service]', 'One service name')
    .option('--format <format>', 'json (default) or text', 'json')
    .action((service: string | undefined, o: { fleet?: string; format?: string }) =>
      ctx.run(() => runFleetStatus({ fleet: o.fleet, service, format: o.format }, deps)));

  fleetOpt(sub('next', 'Propose the next service to start, with the ranking and the reason'))
    .option('--format <format>', 'json (default) or text', 'json')
    .action((o: { fleet?: string; format?: string }) =>
      ctx.run(() => runFleetNext({ fleet: o.fleet, format: o.format }, deps)));

  fleetOpt(sub('report', 'Write fleet.html (interactive status board) and executive.html (A4 one-pager) outside the repos'))
    .requiredOption('--out <dir>', 'Output folder for fleet.html and executive.html')
    .action((o: { fleet?: string; out: string }) =>
      ctx.run(() => runFleetReport({ fleet: o.fleet, out: o.out }, deps)));

  writeOpts(sub('start', 'Start a service (discovery). One service at a time unless the policy and --allow-parallel allow more'))
    .argument('<service>', 'Service name from fleet.json')
    .option('--ticket <id>', 'Change ticket id')
    .option('--allow-parallel', 'Start although another service is in progress (needs --reason-code, --approver, --approval-ref)')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code')
    .option('--approver <name>', 'Service owner who approved the parallel start')
    .option('--approval-ref <ref>', 'Reference of that approval')
    .action((service: string, o: { fleet?: string; actor?: string; now?: string; ticket?: string; allowParallel?: boolean; reasonCode?: string; approver?: string; approvalRef?: string }) =>
      ctx.run(() => runFleetStart({ fleet: o.fleet, actor: o.actor, now: o.now, service, ticket: o.ticket, allowParallel: o.allowParallel, reasonCode: o.reasonCode, approver: o.approver, approvalRef: o.approvalRef }, deps)));

  evidenceOpts(writeOpts(sub('approve', 'Record an approval (an attestation by name, bound to the evidence it covers; identity is not verified)')))
    .argument('<service>', 'Service name from fleet.json')
    .option('--role <role>', 'Approver role, for example domain-owner')
    .option('--scope <scope>', 'What is approved, for example scenarios')
    .option('--approver <name>', 'Who approved')
    .option('--approval-ref <ref>', 'Reference of the approval (ticket or mail id, never its text)')
    .option('--decision <decision>', 'approved (default) or rejected', 'approved')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code (needed for a rejection)')
    .action((service: string, o: ApproveOpts) =>
      ctx.run(() => runFleetApprove({ ...writeBase(o), service, role: o.role, scope: o.scope, approver: o.approver, approvalRef: o.approvalRef, decision: o.decision, reasonCode: o.reasonCode, ...evidenceBase(o) }, deps)));

  evidenceOpts(writeOpts(sub('advance', 'Move a service to the next state when its gate is met')))
    .argument('<service>', 'Service name from fleet.json')
    .option('--to <state>', 'Target state')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code (rework or accepted differences)')
    .action((service: string, o: AdvanceOpts) =>
      ctx.run(() => runFleetAdvance({ ...writeBase(o), service, to: o.to, reasonCode: o.reasonCode, ...evidenceBase(o) }, deps)));

  evidenceOpts(fleetOpt(sub('gate', 'Print the checks `advance --to <state>` would make, without writing (exit 0 met, 1 not met)')))
    .argument('<service>', 'Service name from fleet.json')
    .option('--to <state>', 'Target state')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code')
    .option('--na <id>', 'Definition-of-done item treated as not applicable (with --to certified)', collect)
    .action((service: string, o: AdvanceOpts & { na?: string[] }) =>
      ctx.run(() => runFleetGate({ fleet: o.fleet, service, to: o.to, reasonCode: o.reasonCode, na: o.na, ...evidenceBase(o) }, deps)));

  writeOpts(sub('finish', 'Certify a rolled-out service when every definition-of-done item is met'))
    .argument('<service>', 'Service name from fleet.json')
    .option('--evidence <dir>', 'Evidence folder (outside the service folder)')
    .option('--na <id>', 'Mark DOD-09 or DOD-10 not applicable (repeatable; needs --reason-code)', collect)
    .option('--reason-code <code>', 'UPPER_SNAKE reason code for --na')
    .action((service: string, o: { fleet?: string; actor?: string; now?: string; evidence?: string; na?: string[]; reasonCode?: string }) =>
      ctx.run(() => runFleetFinish({ fleet: o.fleet, actor: o.actor, now: o.now, service, evidence: o.evidence, na: o.na, reasonCode: o.reasonCode }, deps)));

  writeOpts(sub('block', 'Block a started service (it keeps its place; policy decides whether it frees the slot)'))
    .argument('<service>', 'Service name from fleet.json')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code')
    .action((service: string, o: { fleet?: string; actor?: string; now?: string; reasonCode?: string }) =>
      ctx.run(() => runFleetBlock({ fleet: o.fleet, actor: o.actor, now: o.now, service, reasonCode: o.reasonCode }, deps)));

  writeOpts(sub('unblock', 'Return a blocked service to the state it was blocked from'))
    .argument('<service>', 'Service name from fleet.json')
    .option('--approver <name>', 'Service owner who approved')
    .option('--approval-ref <ref>', 'Reference of that approval')
    .action((service: string, o: { fleet?: string; actor?: string; now?: string; approver?: string; approvalRef?: string }) =>
      ctx.run(() => runFleetUnblock({ fleet: o.fleet, actor: o.actor, now: o.now, service, approver: o.approver, approvalRef: o.approvalRef }, deps)));

  fleetOpt(sub('history', 'Show the ledger entries of one service'))
    .argument('<service>', 'Service name')
    .action((service: string, o: { fleet?: string }) =>
      ctx.run(() => runFleetHistory({ fleet: o.fleet, service }, deps)));

  fleetOpt(sub('verify', 'Verify the ledger chain, replay it, and compare with an anchor (exit 0 intact, 1 findings, 2 broken)'))
    .option('--anchor <sha256>', 'Head hash saved earlier (detects removed tail entries)')
    .option('--evidence-root <dir>', 'Folder with the evidence of all services (checks that evidence hashes still match)')
    .action((o: { fleet?: string; anchor?: string; evidenceRoot?: string }) =>
      ctx.run(() => runFleetVerify({ fleet: o.fleet, anchor: o.anchor, evidenceRoot: o.evidenceRoot }, deps)));

  return fleet;
}

interface EvidenceOpts {
  evidence?: string; compareFile?: string; testsGreenOld?: boolean; testsGreenNew?: boolean; acceptDifferences?: boolean; rollbackRehearsed?: boolean;
}
interface WriteOpts { fleet?: string; actor?: string; now?: string }
interface AdvanceOpts extends WriteOpts, EvidenceOpts { to?: string; reasonCode?: string }
interface ApproveOpts extends WriteOpts, EvidenceOpts { role?: string; scope?: string; approver?: string; approvalRef?: string; decision?: string; reasonCode?: string }

function writeBase(o: WriteOpts): { fleet: string | undefined; actor: string | undefined; now: string | undefined } {
  return { fleet: o.fleet, actor: o.actor, now: o.now };
}
function evidenceBase(o: EvidenceOpts): EvidenceOpts {
  return {
    evidence: o.evidence, compareFile: o.compareFile, testsGreenOld: o.testsGreenOld, testsGreenNew: o.testsGreenNew,
    acceptDifferences: o.acceptDifferences, rollbackRehearsed: o.rollbackRehearsed,
  };
}
