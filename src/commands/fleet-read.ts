import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { CommandResult } from '../core/cmd.js';
import { renderExecutiveHtml, renderFleetHtml } from '../core/fleet-html.js';
import { resolveOut } from '../core/safe-out.js';
import { loadFleetView, withDeps, type FleetDeps } from '../fleet/context.js';
import { checkNa, checkReasonCode, checkState, evaluateAdvance, evaluateFinish, findService, flagsOf, gatherEvidence, type EvidenceFlags } from '../fleet/prepare.js';
import { guarded, Refusal } from '../fleet/refusal.js';
import { buildHistory, buildServiceStatus, buildStatus, statusText, verifyFleet } from '../fleet/status.js';
import { isName } from '../core/roles.js';
import type { Missing } from '../fleet/gates.js';

/**
 * Read-only fleet commands (T44): status, history, verify, gate. Pure handlers (no commander, no process.exit, no printing). They never write.
 * `status` and `history` exit 2 on a broken chain and never print state derived from it (F4-A52); `gate` and `verify` exit 1 when unmet or broken, 2 on errors.
 */

const KIND = 'nexus-fleet-refusal';

/** --fleet, else NEXUS_FLEET; an Error (exit 2) when neither is given. */
export function resolveFleetDir(opt: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const v = opt ?? (env.NEXUS_FLEET !== undefined && env.NEXUS_FLEET !== '' ? env.NEXUS_FLEET : undefined);
  if (v === undefined || v === '') throw new Error('the fleet folder is required: pass --fleet <dir> or set NEXUS_FLEET');
  return path.resolve(v);
}

export type OutputFormat = 'json' | 'text';
export function checkFormat(v: string | undefined): OutputFormat {
  if (v === undefined || v === 'json') return 'json';
  if (v === 'text') return 'text';
  throw new Error('--format must be json or text');
}

export interface FleetStatusArgs { fleet: string | undefined; service?: string | undefined; format?: string | undefined }

export function runFleetStatus(args: FleetStatusArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const format = checkFormat(args.format);
    const dir = resolveFleetDir(args.fleet);
    const view = loadFleetView(dir, deps.fs);
    if (args.service !== undefined) {
      const doc = isName(args.service) ? buildServiceStatus(view, args.service) : null;
      if (doc === null) throw new Refusal('UNKNOWN_SERVICE', 'the service is not in fleet.json');
      return format === 'text'
        ? { exitCode: 0, stdoutText: statusText(view) }
        : { exitCode: 0, stdout: doc };
    }
    return format === 'text' ? { exitCode: 0, stdoutText: statusText(view) } : { exitCode: 0, stdout: buildStatus(view) };
  });
}

export interface FleetHistoryArgs { fleet: string | undefined; service: string }

export function runFleetHistory(args: FleetHistoryArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const view = loadFleetView(resolveFleetDir(args.fleet), deps.fs);
    const known = view.registry.services.some((s) => s.name === args.service) || view.entries.some((e) => e.service === args.service);
    if (!known) throw new Refusal('UNKNOWN_SERVICE', 'the service is neither in fleet.json nor in the ledger');
    return { exitCode: 0, stdout: { schema: 1, kind: 'nexus-fleet-history', service: args.service, entries: buildHistory(view, args.service) } };
  });
}

export interface FleetVerifyArgs { fleet: string | undefined; anchor?: string | undefined; evidenceRoot?: string | undefined }

export function runFleetVerify(args: FleetVerifyArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const dir = resolveFleetDir(args.fleet);
    if (args.anchor !== undefined && !/^[0-9a-f]{64}$/.test(args.anchor)) throw new Refusal('LABEL_REJECTED', '--anchor must be 64 lower-case hex characters (the head hash printed by status or verify)');
    const { doc, exitCode } = verifyFleet(dir, deps.fs, {
      ...(args.anchor !== undefined ? { anchor: args.anchor } : {}),
      ...(args.evidenceRoot !== undefined ? { evidenceRoot: args.evidenceRoot } : {}),
    });
    return { exitCode, stdout: doc, ...(exitCode === 2 ? { stderr: [`${doc.problems[0]?.code ?? 'LEDGER_FORMAT'}: the ledger cannot be read as a chain`] } : {}) };
  });
}

export interface FleetGateArgs extends EvidenceFlags {
  fleet: string | undefined;
  service: string;
  to: string | undefined;
  na?: string[] | undefined;
  reasonCode?: string | undefined;
}

/** `fleet gate`: prints the checks `advance` (or `finish`, with --to certified) would make, without writing. Exit 0 met, 1 not met, 2 errors. */
export function runFleetGate(args: FleetGateArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, async () => {
    const deps = withDeps(partial);
    const to = checkState(args.to);
    const reasonCode = checkReasonCode(args.reasonCode);
    const na = checkNa(args.na, reasonCode);
    const view = loadFleetView(resolveFleetDir(args.fleet), deps.fs);
    const service = findService(view.registry, args.service);
    const svc = view.replay.services[service.name];
    const state = view.replay.states[service.name] ?? 'not-started';
    if (svc === undefined) throw new Refusal('ILLEGAL_TRANSITION', 'the service is not started: use `fleet start`', { from: state, to });
    const ev = await gatherEvidence(deps, view.dir, service, to, args);
    let gate: string;
    let missing: Missing[];
    if (to === 'certified') {
      if (state !== 'rolled-out') throw new Refusal('STATE_NOT_ROLLED_OUT', 'only a rolled-out service can be certified', { state });
      const f = evaluateFinish(service, svc, ev, na);
      gate = 'GC';
      missing = [...f.gate, ...f.unmet.map((i) => ({ code: i.code ?? 'DOD_NOT_MET', detail: `${i.id}${i.detail ? ': ' + i.detail : ''}` }))];
    } else {
      const t = evaluateAdvance(service, svc, state, to, flagsOf(args), ev, reasonCode);
      gate = t.gate;
      missing = t.missing;
    }
    const doc = { schema: 1, kind: 'nexus-fleet-gate', service: service.name, from: state, to, gate, met: missing.length === 0, missing };
    return { exitCode: missing.length === 0 ? 0 : 1, stdout: doc };
  });
}

export interface FleetReportArgs { fleet: string | undefined; out: string }

export function runFleetReport(args: FleetReportArgs, partial?: Partial<FleetDeps>): Promise<CommandResult> {
  return guarded(KIND, () => {
    const deps = withDeps(partial);
    const dir = resolveFleetDir(args.fleet);
    const view = loadFleetView(dir, deps.fs);
    const status = buildStatus(view) as unknown as import('../core/fleet-html.js').FleetHtmlStatus;
    const out = resolveOut(args.out, { kind: 'dir', projectDirs: [] });
    mkdirSync(out, { recursive: true });
    const fleetHtmlPath = path.join(out, 'fleet.html');
    const execHtmlPath = path.join(out, 'executive.html');
    writeFileSync(fleetHtmlPath, renderFleetHtml(status), 'utf8');
    writeFileSync(execHtmlPath, renderExecutiveHtml(status), 'utf8');
    return {
      exitCode: 0,
      stdout: { schema: 1, kind: 'nexus-fleet-report', files: [fleetHtmlPath, execHtmlPath], totalServices: status.services.length },
    };
  });
}
