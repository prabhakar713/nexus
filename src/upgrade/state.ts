/**
 * State file, carry file and run lock of `nexus upgrade` (T51 and T52, UX design 01 section 8 and 08 section 4).
 *  - upgrade/state.json  schema nexus.upgrade-state/1 (strict). Written after every stage with a temporary file plus rename.
 *  - upgrade/carry.json  what a resumed run needs from earlier hops (test results, edit counts, left-over sites). Same folder, strict schema.
 *  - upgrade/run.lock    created with exclusive create; a lock older than six hours is ignored.
 * All of it lives in the evidence folder, outside the project.
 */
import path from 'node:path';
import { z } from 'zod';
import { UpgradeRefusal } from './messages.js';
import { UpgradeStateSchema, type UpgradeState } from './tmp-schemas.js';
import type { Clock, EvidenceFs, GitPort } from './ports.js';

export const STATE_SCHEMA = 'nexus.upgrade-state/1';
export const LOCK_STALE_MS = 6 * 60 * 60 * 1000;

const join = (root: string, rel: string): string => path.join(root, ...rel.split('/'));

export const stateFile = (root: string): string => join(root, 'upgrade/state.json');
export const carryFile = (root: string): string => join(root, 'upgrade/carry.json');
export const lockFile = (root: string): string => join(root, 'upgrade/run.lock');
const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** Read the state file. Null when there is none; NX-E802 when it cannot be used (damaged, unknown field, other schema major). */
export function loadState(fs: EvidenceFs, root: string): UpgradeState | null {
  const text = fs.readText(stateFile(root));
  if (text === null) return null;
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); } catch { throw new UpgradeRefusal('NX-E802', 'The saved progress is not valid JSON.'); }
  const schema = typeof raw === 'object' && raw !== null ? (raw as { schema?: unknown }).schema : undefined;
  if (schema !== STATE_SCHEMA) throw new UpgradeRefusal('NX-E802', 'The saved progress was written by a different NEXUS (another schema version).');
  const parsed = UpgradeStateSchema.safeParse(raw);
  if (!parsed.success) throw new UpgradeRefusal('NX-E802', 'The saved progress has a field NEXUS does not know or a wrong value.');
  return parsed.data;
}

/** Validate, then write atomically. A state that does not match its own schema is a bug in NEXUS and is never written. */
export function saveState(fs: EvidenceFs, root: string, state: UpgradeState, clock: Clock): void {
  const next = { ...state, updatedAt: clock.now().toISOString() };
  const parsed = UpgradeStateSchema.safeParse(next);
  if (!parsed.success) throw new UpgradeRefusal('NX-E900', 'NEXUS built a state file that does not match its own schema.');
  try { fs.writeText(stateFile(root), JSON.stringify(parsed.data, null, 2) + '\n'); } catch { throw new UpgradeRefusal('NX-E804'); }
}

/** `--restart`: keep the old file as upgrade/state.<time>.json (and the carry file with it). */
export function moveAside(fs: EvidenceFs, root: string, clock: Clock): void {
  const stamp = clock.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  for (const [file, name] of [[stateFile(root), 'state'], [carryFile(root), 'carry']] as const) {
    if (fs.exists(file)) fs.rename(file, join(root, `upgrade/${name}.${stamp}.json`));
  }
}

/** Where a saved run can continue: the facts the current command line and folder must match. */
export interface ResumeFacts {
  serviceDir: string;
  nexusVersion: string;
  pathMode: 'stepwise' | 'jump';
  projectDir: string;
}

/**
 * The saved progress must belong to this service, this NEXUS version and this path mode, and git must still be on the saved commit or on a
 * descendant of it (the engineer committing between runs is the normal case). Anything else is NX-E801.
 */
export function checkResumable(state: UpgradeState, facts: ResumeFacts, head: string, git: GitPort): void {
  const stale = (why: string): never => { throw new UpgradeRefusal('NX-E801', `The saved progress does not match this folder: ${why}.`); };
  if (state.service.dir !== facts.serviceDir) stale('it belongs to another service folder');
  if (state.nexusVersion !== facts.nexusVersion) stale(`it was made by NEXUS ${state.nexusVersion}, this is ${facts.nexusVersion}`);
  if (state.pathMode !== facts.pathMode) stale(`it used --path ${state.pathMode}`);
  if (head !== state.git.lastHead && !git.isAncestor(facts.projectDir, state.git.lastHead, head)) {
    stale('git is no longer on the saved commit or a descendant of it');
  }
}

/** A lock file written by `upgrade`: process id and UTC time. Stale after six hours. */
export function acquireLock(fs: EvidenceFs, root: string, clock: Clock, pid: number): void {
  const file = lockFile(root);
  const body = `pid=${pid}\nstarted=${clock.now().toISOString()}\n`;
  const create = (): boolean => { try { return fs.createExclusive(file, body); } catch { throw new UpgradeRefusal('NX-E804'); } };
  if (create()) return;
  const text = fs.readText(file) ?? '';
  const m = /started=(\S+)/.exec(text);
  const startedMs = m ? Date.parse(m[1]!) : NaN;
  const age = Number.isNaN(startedMs) ? null : clock.now().getTime() - startedMs;
  if (age !== null && age > LOCK_STALE_MS) {
    fs.remove(file);
    if (create()) return;
  }
  throw new UpgradeRefusal('NX-E803');
}

export function releaseLock(fs: EvidenceFs, root: string): void {
  try { fs.remove(lockFile(root)); } catch { /* a lock that cannot be removed is ignored after six hours */ }
}

// ---- carry file ---------------------------------------------------------------------------------------------------

const TestStage = z.object({ stage: z.enum(['install', 'lint', 'test', 'build']), status: z.enum(['passed', 'failed', 'not-run']), reason: z.string().optional(), exitCode: z.number().int().optional(), durationMs: z.number().int().optional() }).strict();
export const TestRunSchema = z.object({ node: z.number().int(), provider: z.enum(['docker', 'path', 'none']), stages: z.array(TestStage), comparison: z.enum(['same', 'newly-failing', 'newly-passing', 'not-comparable']).optional() }).strict();
export type TestRun = z.infer<typeof TestRunSchema>;

const Site = z.object({ recipe: z.string(), file: z.string(), line: z.number().int(), confidence: z.enum(['REVIEW', 'UNPROVEN']), reason: z.string() }).strict();
export type LeftSite = z.infer<typeof Site>;

const HopCarry = z.object({
  index: z.number().int(),
  edits: z.number().int(),
  files: z.array(z.object({ file: z.string(), edits: z.number().int() }).strict()),
  planDigest: z.string().nullable(),
  sites: z.array(Site),
  verify: z.object({ outcome: z.enum(['passed', 'failed', 'not-run']), tests: TestRunSchema.nullable() }).strict().nullable(),
}).strict();
export type HopCarryData = z.infer<typeof HopCarry>;

export const CarrySchema = z.object({
  schema: z.literal('nexus.upgrade-carry/1'),
  baseline: z.object({ outcome: z.enum(['passed', 'failed', 'not-run']), tests: TestRunSchema.nullable() }).strict().nullable(),
  hops: z.array(HopCarry),
}).strict();
export type Carry = z.infer<typeof CarrySchema>;

export const emptyCarry = (): Carry => ({ schema: 'nexus.upgrade-carry/1', baseline: null, hops: [] });

export function loadCarry(fs: EvidenceFs, root: string): Carry {
  const text = fs.readText(carryFile(root));
  if (text === null) return emptyCarry();
  try {
    const parsed = CarrySchema.safeParse(JSON.parse(stripBom(text)));
    if (parsed.success) return parsed.data;
  } catch { /* fall through */ }
  throw new UpgradeRefusal('NX-E802', 'The saved progress details (carry.json) cannot be read.');
}

export function saveCarry(fs: EvidenceFs, root: string, carry: Carry): void {
  try { fs.writeText(carryFile(root), JSON.stringify(CarrySchema.parse(carry), null, 2) + '\n'); } catch (e) {
    if (e instanceof UpgradeRefusal) throw e;
    throw new UpgradeRefusal('NX-E804');
  }
}
