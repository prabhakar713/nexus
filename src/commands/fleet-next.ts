import type { CommandResult } from '../core/cmd.js';
import { loadFleetView, withDeps, type FleetDeps } from '../fleet/context.js';
import { computeNext, type NextResult } from '../fleet/next.js';
import { guarded } from '../fleet/refusal.js';
import { checkFormat, resolveFleetDir } from './fleet-read.js';

/** `nexus fleet next` (T44, SPEC 4.6): the proposal, the full ranking, the ineligible services and fixed-format explanation lines. Read-only; exit 2 on a broken chain. */

export interface FleetNextArgs { fleet: string | undefined; format?: string | undefined }

export function nextDocument(result: NextResult): Record<string, unknown> {
  return {
    schema: 1,
    kind: 'nexus-fleet-next',
    proposal: result.proposal,
    blockedBy: result.blockedBy,
    ranking: result.ranking,
    ineligible: result.ineligible,
    explanation: result.explanation,
  };
}

export function nextText(result: NextResult): string {
  const lines: string[] = [];
  lines.push(result.proposal !== null ? `proposal: ${result.proposal}` : result.blockedBy !== null ? `proposal: none (${result.blockedBy.service} is ${result.blockedBy.state})` : 'proposal: none');
  lines.push('ranking:');
  for (const r of result.ranking) lines.push(`  ${r.rank}. ${r.service}  dependents ${r.dependents}  similarity ${r.similarity.toFixed(4)}  risk ${r.risk}`);
  if (result.ranking.length === 0) lines.push('  (no candidate)');
  lines.push('explanation:');
  for (const e of result.explanation) lines.push(`  ${e}`);
  return lines.join('\n') + '\n';
}

export function runFleetNext(args: FleetNextArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded('nexus-fleet-refusal', () => {
    const deps = withDeps(partial);
    const format = checkFormat(args.format);
    const view = loadFleetView(resolveFleetDir(args.fleet), deps.fs);
    const result = computeNext(view.registry, view.replay);
    return format === 'text' ? { exitCode: 0, stdoutText: nextText(result) } : { exitCode: 0, stdout: nextDocument(result) };
  });
}
