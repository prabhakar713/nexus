import type { Command } from 'commander';
import type { CliContext } from '../core/cmd.js';
import type { MemoryDeps } from '../memory/journal.js';
import {
  runLearn, runMemoryExpire, runMemoryInit, runMemoryLinkProposal, runMemoryList, runMemoryProposals, runMemorySignoff, runMemoryVerify, runSimilar, runSuggest,
} from '../commands/memory.js';

/**
 * `nexus learn`, `nexus similar` and `nexus memory ...` (T45, SPEC phase 3 section 5). `deps` (tests only) injects the file system, the clock, the inventory and detect ports.
 * DECISION (T45): the SPEC names the advice command `nexus suggest <dir> --memory`, but `nexus suggest` already exists (T37, REVIEW proposals for one project), so the
 * memory advice is `nexus memory suggest <dir>`. `similar` is registered both as `nexus similar` and `nexus memory similar`. `--memory` falls back to NEXUS_MEMORY.
 * Human-only (steward) commands: learn, memory init|signoff|expire|link-proposal. Read-only: similar, suggest, memory verify|list|proposals.
 */
export function registerMemory(ctx: CliContext, deps?: Partial<MemoryDeps>): Command {
  const collect = (value: string, previous: string[] | undefined): string[] => [...(previous ?? []), value];
  const memOpt = (c: Command): Command => c.option('--memory <dir>', 'Memory folder (default: NEXUS_MEMORY). Internal data, outside every service repository.');
  const writeOpts = (c: Command): Command => memOpt(c)
    .option('--actor <name>', 'Who runs the command (default: NEXUS_ACTOR, then the OS user)')
    .option('--now <iso>', 'The time to record (an ISO instant; default: the clock)');
  const adviceOpts = (c: Command): Command => memOpt(c)
    .option('--from <major>', 'Node.js major the service runs now (default: --evidence baseline, then engines.node)')
    .option('--evidence <dir>', 'Evidence folder of this service (baseline/baseline.json gives the from major)')
    .option('--now <iso>', 'The time used for expiry (an ISO instant; default: the clock)')
    .option('--format <format>', 'json (default) or text', 'json');
  const top = (name: string, description: string): Command => ctx.withAudit(ctx.program.command(name).description(description));

  writeOpts(top('learn', 'Steward only: learn from the outcomes of a CERTIFIED service (outcomes.json in its evidence folder). Stores observations, never code or secrets; nothing is trusted until confirmed by enough services or signed off.'))
    .argument('<evidenceDir>', 'Evidence folder with outcomes.json and baseline/baseline.json')
    .option('--fleet <dir>', 'Fleet folder: the service must be certified in its ledger')
    .option('--service <name>', 'Fleet service name (default: the service in outcomes.json)')
    .option('--service-dir <dir>', 'The service directory (for the profile: package names and versions only)')
    .option('--allow-uncertified', 'Learn from an uncertified service (only when memory.json policy.allowUncertified is true; the facts are never trusted)')
    .action((evidenceDir: string, o: { memory?: string; actor?: string; now?: string; fleet?: string; service?: string; serviceDir?: string; allowUncertified?: boolean }) =>
      ctx.run(() => runLearn({
        evidence: evidenceDir, memory: o.memory, fleet: o.fleet, service: o.service, serviceDir: o.serviceDir, actor: o.actor, now: o.now, allowUncertified: o.allowUncertified,
      }, deps)));

  const similarAction = (dir: string, o: { memory?: string; from?: string; evidence?: string; now?: string; format?: string; top?: string; minSimilarity?: string }): Promise<void> =>
    ctx.run(() => runSimilar({ dir, memory: o.memory, from: o.from, evidence: o.evidence, now: o.now, format: o.format, top: o.top, minSimilarity: o.minSimilarity }, deps));
  const similarOpts = (c: Command): Command => adviceOpts(c)
    .argument('<dir>', 'The service directory (read only)')
    .option('--top <n>', 'At most this many similar services', '3')
    .option('--min-similarity <x>', 'Lowest similarity listed, 0 to 1', '0.05')
    .action(similarAction);
  similarOpts(top('similar', 'Which certified services look like this one (advice from trusted, unexpired internal observations; not verified by NEXUS). Writes nothing.'));

  const memory = ctx.program.command('memory').description('The governed learning memory: init, verify, list, signoff, expire, proposals, link-proposal, suggest, similar. Internal data; writes need the steward role.');
  const msub = (name: string, description: string): Command => ctx.withAudit(memory.command(name).description(description));

  writeOpts(msub('init', 'Steward only: create a memory folder (memory.json, journal.jsonl). The actor becomes a steward.'))
    .option('--steward <name>', 'Another steward (repeatable)', collect)
    .option('--service-owner <name>', 'A service owner who may sign off facts (repeatable)', collect)
    .action((o: { memory?: string; actor?: string; now?: string; steward?: string[]; serviceOwner?: string[] }) =>
      ctx.run(() => runMemoryInit({ memory: o.memory, actor: o.actor, now: o.now, steward: o.steward, serviceOwner: o.serviceOwner }, deps)));

  memOpt(msub('verify', 'Check the journal chain, every fact against the schema, trust, projection and proposals (exit 0 ok, 1 problems, 2 unreadable)'))
    .action((o: { memory?: string }) => ctx.run(() => runMemoryVerify({ memory: o.memory }, deps)));

  memOpt(msub('list', 'List the facts with their status at --now (candidate, trusted, expired)'))
    .option('--type <type>', 'dependency-observation, finding-outcome, service-profile or effort')
    .option('--status <status>', 'candidate, trusted or expired')
    .option('--now <iso>', 'The time used for expiry (default: the clock)')
    .action((o: { memory?: string; type?: string; status?: string; now?: string }) =>
      ctx.run(() => runMemoryList({ memory: o.memory, type: o.type, status: o.status, now: o.now }, deps)));

  writeOpts(msub('signoff', 'Steward only: a service owner signs off one or more facts so that they are trusted (an attestation by name, not a verified identity)'))
    .argument('<factId...>', 'Fact ids such as DO-0002')
    .option('--approver <name>', 'The service owner who approved (roles.service-owner; not the actor)')
    .option('--approval-ref <ref>', 'Reference of the approval (ticket id, never its text)')
    .action((factIds: string[], o: { memory?: string; actor?: string; now?: string; approver?: string; approvalRef?: string }) =>
      ctx.run(() => runMemorySignoff({ factIds, memory: o.memory, actor: o.actor, now: o.now, approver: o.approver, approvalRef: o.approvalRef }, deps)));

  writeOpts(msub('expire', 'Steward only: expire a fact now (it stays in the file as history and is no longer used)'))
    .argument('<factId>', 'Fact id such as DO-0001')
    .option('--reason-code <code>', 'UPPER_SNAKE reason code')
    .action((factId: string, o: { memory?: string; actor?: string; now?: string; reasonCode?: string }) =>
      ctx.run(() => runMemoryExpire({ factId, memory: o.memory, actor: o.actor, now: o.now, reasonCode: o.reasonCode }, deps)));

  memOpt(msub('proposals', 'List recipe proposals (never applied by NEXUS)'))
    .action((o: { memory?: string }) => ctx.run(() => runMemoryProposals({ memory: o.memory }, deps)));

  writeOpts(msub('link-proposal', 'Steward only: record that a developer wrote the recipe for a proposal (refused unless the four recipe tests are recorded as true)'))
    .argument('<proposalId>', 'Proposal id such as RP-0001')
    .option('--recipe-id <id>', 'The recipe id registered in the normal recipe registry')
    .option('--approval-ref <ref>', 'Reference of the pull-request approval')
    .action((proposalId: string, o: { memory?: string; actor?: string; now?: string; recipeId?: string; approvalRef?: string }) =>
      ctx.run(() => runMemoryLinkProposal({ proposalId, memory: o.memory, actor: o.actor, now: o.now, recipeId: o.recipeId, approvalRef: o.approvalRef }, deps)));

  similarOpts(msub('similar', 'Same as `nexus similar`'));

  adviceOpts(msub('suggest', 'Advice from trusted, unexpired internal observations: dependency upgrades seen on similar services, precedents for findings (--scan), effort. Not verified by NEXUS; nothing is applied. Writes nothing.'))
    .argument('<dir>', 'The service directory (read only)')
    .option('--scan', 'Also run detect in-process and attach precedents (file and line only)')
    .option('--min-history <n>', 'Fewest similar services needed for an effort range', '3')
    .action((dir: string, o: { memory?: string; from?: string; evidence?: string; now?: string; format?: string; scan?: boolean; minHistory?: string }) =>
      ctx.run(() => runSuggest({ dir, memory: o.memory, from: o.from, evidence: o.evidence, now: o.now, format: o.format, scan: o.scan, minHistory: o.minHistory }, deps)));

  return memory;
}
