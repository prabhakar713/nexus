import path from 'node:path';
import { sha256Hex } from '../core/canonical.js';
import type { ChainEntry, VerifyResult } from '../core/hashchain.js';
import { FLEET_FILE, LEDGER_FILE, loadChain, requireValidChain } from './ledger.js';
import { defaultBaselineCheck, nodeFs, errorCode, type BaselineCheckPort, type FsPort } from './ports.js';
import { Refusal } from './refusal.js';
import { locationConflicts, parseFleetJson, type FleetRegistry } from './registry.js';
import { replay as replayEntries, ReplayError, type ReplayResult } from './replay.js';

/**
 * Loading the governed folder (T44): fleet.json validated, the ledger verified, the state replayed. Every command that derives state goes through
 * loadFleetView and therefore refuses on a broken chain, an invalid registry or an impossible history (SPEC 4.9 rule 6).
 */

/** What a handler needs from the outside world. Tests inject fakes; production uses defaultFleetDeps(). */
export interface FleetDeps {
  fs: FsPort;
  /** The baseline check (G1, DOD-07), through a port: see ports.ts. */
  baseline: BaselineCheckPort;
  clock: () => Date;
}

export function defaultFleetDeps(): FleetDeps {
  return { fs: nodeFs, baseline: defaultBaselineCheck, clock: () => new Date() };
}

export function withDeps(deps: Partial<FleetDeps> | undefined): FleetDeps {
  return { ...defaultFleetDeps(), ...(deps ?? {}) };
}

export interface RegistryRead { registry: FleetRegistry; fleetJsonSha256: string; dir: string }

/** Reads and validates fleet.json (FLEET_INVALID otherwise). The hash is the sha256 of the file bytes. */
export function readRegistry(fleetDir: string, fs: FsPort): RegistryRead {
  const dir = path.resolve(fleetDir);
  const file = path.join(dir, FLEET_FILE);
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch (e) {
    throw new Refusal('FLEET_INVALID', errorCode(e) === 'ENOENT' ? `${FLEET_FILE} not found in the fleet folder` : `${FLEET_FILE} cannot be read`, { problems: [{ path: '$', message: `${FLEET_FILE} not found or unreadable` }] });
  }
  const parsed = parseFleetJson(bytes.toString('utf8'));
  if (!parsed.ok) throw new Refusal('FLEET_INVALID', `${FLEET_FILE} is invalid (${parsed.problems.length} problem${parsed.problems.length === 1 ? '' : 's'})`, { problems: parsed.problems });
  return { registry: parsed.fleet, fleetJsonSha256: sha256Hex(bytes), dir };
}

/** Refuses with FLEET_INSIDE_SERVICE when the fleet folder and a service directory contain each other. */
export function requireFleetOutsideServices(dir: string, registry: FleetRegistry): void {
  const bad = locationConflicts(dir, registry);
  if (bad.length > 0) throw new Refusal('FLEET_INSIDE_SERVICE', `the fleet folder and the directory of service ${bad[0]} contain each other: the ledger must live outside every service repository`, { services: bad });
}

export interface FleetView {
  dir: string;
  registry: FleetRegistry;
  fleetJsonSha256: string;
  verify: VerifyResult;
  entries: readonly ChainEntry[];
  replay: ReplayResult;
}

/** Replays a verified chain; an impossible history is a refusal STATE_REPLAY_FAILED. */
export function replayOrRefuse(entries: readonly ChainEntry[], registry: FleetRegistry): ReplayResult {
  try {
    return replayEntries(entries, { registry, blockedFreesSlot: registry.policy.blockedFreesSlot });
  } catch (e) {
    if (e instanceof ReplayError) throw new Refusal('STATE_REPLAY_FAILED', e.message, { seq: e.seq });
    throw e;
  }
}

/** Registry + verified ledger + replay, or a Refusal (FLEET_INVALID, LEDGER_EMPTY, LEDGER_FORMAT, CHAIN_BROKEN, SEQ_GAP, PREV_MISMATCH, STATE_REPLAY_FAILED). */
export function loadFleetView(fleetDir: string, fs: FsPort): FleetView {
  const { registry, fleetJsonSha256, dir } = readRegistry(fleetDir, fs);
  const file = path.join(dir, LEDGER_FILE);
  const loaded = loadChain(file, fs);
  requireValidChain(loaded, file);
  const replay = replayOrRefuse(loaded.verify.parsed, registry);
  return { dir, registry, fleetJsonSha256, verify: loaded.verify, entries: loaded.verify.parsed, replay };
}
