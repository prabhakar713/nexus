import path from 'node:path';
import semver from 'semver';
import { canonicalJson, sha256Hex } from '../core/canonical.js';
import { isInside } from '../core/inside.js';
import { loadFleetView, readRegistry } from '../fleet/context.js';
import { isCertified } from '../fleet/replay.js';
import { serviceDir, SERVICE_NAME_RE } from '../fleet/registry.js';
import { actorOf, labelRejected } from '../fleet/prepare.js';
import { errorCode } from '../fleet/ports.js';
import { parseInstant, Refusal } from '../fleet/refusal.js';
import { confirmingServices, expiryFrom, isExpired } from './expiry.js';
import { commitMemory, type MemoryDeps } from './journal.js';
import { validateOutcomes, type Outcomes } from './outcomes.js';
import { extractProfile } from './profile.js';
import { nextProposalId, proposalCandidates, proposalFile, proposalFor, serializeProposal } from './proposals.js';
import {
  FACT_KINDS, FACT_TYPES, serializeFacts, type DependencyFact, type Fact, type FactType, type OutcomeFact, type ProfileFact, type EffortFact,
} from './schema.js';
import { learnedServices, nextIdAfter, readStore, requireHealthy } from './store.js';

/**
 * `nexus learn` (T45, SPEC 5.6). The algorithm, in order (every refusal writes nothing):
 *  1. memory folder reads and verifies, the actor is in roles.steward (ACTOR_ROLE);
 *  2. outcomes.json validates (UNKNOWN_FIELD, TIER_FORBIDDEN, LABEL_REJECTED, SCHEMA, DUPLICATE_ID) and baseline/baseline.json has the same fromMajor;
 *  3. locations (MEMORY_INSIDE_PROJECT, EVIDENCE_LOCATION);
 *  4. certification through the fleet ledger (FLEET_REQUIRED, UNKNOWN_SERVICE, SERVICE_NOT_CERTIFIED, CERTIFICATION_MISMATCH) or --allow-uncertified (policy permitting);
 *  5. idempotence by service + evidence hash (unchanged / SERVICE_ALREADY_LEARNED);
 *  6. inside the journal lock the folder is verified again and the facts are merged, promoted, proposals created, files written and the journal appended last.
 */

export interface LearnArgs {
  evidence: string;
  memory: string;
  fleet?: string | undefined;
  service?: string | undefined;
  serviceDir?: string | undefined;
  actor?: string | undefined;
  now?: string | undefined;
  allowUncertified?: boolean | undefined;
}

export interface Warning { code: string; detail: string }

export interface LearnDoc {
  schema: 1;
  kind: 'nexus-learn';
  service: string;
  added: string[];
  confirmed: string[];
  promoted: string[];
  proposals: string[];
  warnings: Warning[];
  unchanged: boolean;
  journalSeq: number | null;
}

const PLACEHOLDER_HEAD = 'f'.repeat(64);

const sortedUnique = (xs: readonly number[]): number[] => [...new Set(xs)].sort((a, b) => a - b);
const later = (a: string, b: string): string => (Date.parse(a) >= Date.parse(b) ? a : b);

function readEvidenceJson(deps: MemoryDeps, file: string, missingCode: string, label: string): unknown {
  let text: string;
  try {
    text = deps.fs.readFileSync(file).toString('utf8');
  } catch (e) {
    throw new Refusal(errorCode(e) === 'ENOENT' ? missingCode : 'EVIDENCE_UNREADABLE', `${label} ${errorCode(e) === 'ENOENT' ? 'not found in the evidence folder' : 'cannot be read'}`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Refusal('SCHEMA', `${label} is not valid JSON`);
  }
}

function checkVersion(v: string): boolean { return semver.valid(v) !== null; }

export async function learnOutcomes(args: LearnArgs, deps: MemoryDeps): Promise<LearnDoc> {
  const actor = actorOf(args.actor);
  const ts = parseInstant(args.now, '--now', deps.clock);
  if (args.service !== undefined && !(SERVICE_NAME_RE.test(args.service) && args.service.length <= 64)) throw labelRejected('--service', 'must be a service name (lower case letters, digits, . _ -)');
  const memoryDir = path.resolve(args.memory);
  const evidenceDir = path.resolve(args.evidence);

  // 1. memory folder and actor
  const store = readStore(memoryDir, deps.fs);
  requireHealthy(store);
  if (!store.config.roles.steward.includes(actor)) throw new Refusal('ACTOR_ROLE', 'the actor is not listed in roles.steward of memory.json');
  const policy = store.config.policy;
  if (args.allowUncertified === true && !policy.allowUncertified) throw new Refusal('UNCERTIFIED_NOT_ALLOWED', 'memory.json policy.allowUncertified is false: --allow-uncertified is refused');

  // 2. evidence
  const rawOutcomes = readEvidenceJson(deps, path.join(evidenceDir, 'outcomes.json'), 'OUTCOMES_MISSING', 'outcomes.json');
  const checked = validateOutcomes(rawOutcomes, { maxLabel: policy.maxLabelLength });
  if (!checked.ok) {
    const first = checked.problems.find((p) => p.code === 'TIER_FORBIDDEN') ?? checked.problems.find((p) => p.code === 'UNKNOWN_FIELD') ?? checked.problems.find((p) => p.code === 'LABEL_REJECTED') ?? checked.problems[0]!;
    throw new Refusal(first.code === 'DUPLICATE_ID' ? 'SCHEMA' : first.code, `outcomes.json is not acceptable: ${first.message} (${first.path})`, { problems: checked.problems.map((p) => ({ code: p.code, path: p.path, message: p.message })) });
  }
  const outcomes: Outcomes = checked.outcomes;
  const baseline = readEvidenceJson(deps, path.join(evidenceDir, 'baseline', 'baseline.json'), 'BASELINE_MISSING', 'baseline/baseline.json');
  const baseFrom = typeof baseline === 'object' && baseline !== null && !Array.isArray(baseline) ? (baseline as Record<string, unknown>).fromMajor : undefined;
  if (baseFrom !== outcomes.fromMajor) throw new Refusal('FROM_MAJOR_MISMATCH', 'fromMajor in baseline/baseline.json differs from fromMajor in outcomes.json');
  const serviceId = args.service ?? outcomes.service;

  // 3. locations
  const serviceDirArg = args.serviceDir === undefined ? undefined : path.resolve(args.serviceDir);
  const projectDirs: string[] = serviceDirArg === undefined ? [] : [serviceDirArg];
  if (args.fleet !== undefined) {
    const { registry, dir } = readRegistry(args.fleet, deps.fs);
    for (const s of registry.services) projectDirs.push(serviceDir(dir, s));
  }
  if (isInside(evidenceDir, memoryDir) || projectDirs.some((p) => isInside(p, memoryDir) || isInside(memoryDir, p))) {
    throw new Refusal('MEMORY_INSIDE_PROJECT', 'the memory folder must be outside the evidence folder and outside every service directory');
  }
  if (isInside(memoryDir, evidenceDir) || (serviceDirArg !== undefined && isInside(serviceDirArg, evidenceDir))) {
    throw new Refusal('EVIDENCE_LOCATION', 'the evidence folder must be outside the memory folder and outside the service directory');
  }

  // 4. certification
  let uncertified = false;
  if (args.fleet !== undefined) {
    const view = loadFleetView(args.fleet, deps.fs);
    if (!view.registry.services.some((s) => s.name === serviceId)) {
      if (args.allowUncertified === true) uncertified = true;
      else throw new Refusal('UNKNOWN_SERVICE', 'the service is not in fleet.json');
    } else if (!isCertified(view.replay, serviceId)) {
      if (args.allowUncertified === true) uncertified = true;
      else throw new Refusal('SERVICE_NOT_CERTIFIED', `the service is ${view.replay.states[serviceId] ?? 'not-started'}, not certified`, { state: view.replay.states[serviceId] ?? 'not-started' });
    } else {
      const head = outcomes.certification.ledgerHeadSha256;
      if (head !== PLACEHOLDER_HEAD && !view.entries.some((e) => e.hash === head)) throw new Refusal('CERTIFICATION_MISMATCH', 'certification.ledgerHeadSha256 is not the hash of any entry of the fleet ledger');
    }
  } else if (policy.requireCertified) {
    if (args.allowUncertified === true) uncertified = true;
    else throw new Refusal('FLEET_REQUIRED', 'memory.json requires certified services: pass --fleet <dir> (or --allow-uncertified where the policy permits)');
  }

  // 5. idempotence
  const evidenceSha256 = sha256Hex(canonicalJson(rawOutcomes));
  const known = learnedServices(store.entries).get(serviceId);
  if (known !== undefined) {
    if (known.evidenceSha256 === evidenceSha256) {
      return { schema: 1, kind: 'nexus-learn', service: serviceId, added: [], confirmed: [], promoted: [], proposals: [], warnings: [], unchanged: true, journalSeq: null };
    }
    throw new Refusal('SERVICE_ALREADY_LEARNED', 'this service was learned from different evidence before: a service confirms a fact at most once', { journalSeq: known.seq });
  }

  // profile (read only, before the lock)
  const warnings: Warning[] = [];
  let profile: ProfileFact['facts'] | null = null;
  if (serviceDirArg === undefined) warnings.push({ code: 'PROFILE_SKIPPED', detail: 'no --service-dir was given' });
  else {
    const extracted = extractProfile(serviceDirArg, deps.fs);
    if (extracted === null) warnings.push({ code: 'PROFILE_SKIPPED', detail: 'the service directory has no readable package.json' });
    else {
      let counts: ProfileFact['facts']['inventoryCounts'] = null;
      try { counts = await deps.inventory(serviceDirArg); } catch { counts = null; }
      if (counts === null) warnings.push({ code: 'INVENTORY_UNAVAILABLE', detail: 'inventory counts are not available: inventoryCounts is null' });
      profile = { fromMajor: outcomes.fromMajor, ...extracted.facts, inventoryCounts: counts };
    }
  }
  if (outcomes.effort === null) warnings.push({ code: 'EFFORT_SKIPPED', detail: 'outcomes.json has no effort' });

  // 6. merge under the lock
  const doc = commitMemory(memoryDir, deps, actor, ts, ({ store: s }) => {
    const nowMs = Date.parse(ts);
    const from = outcomes.fromMajor;
    const facts: Fact[] = s.facts.map((f) => structuredClone(f));
    const added = new Set<string>();
    const confirmed = new Set<string>();
    const promoted = new Set<string>();
    const touched = new Set<string>();
    const changedTypes = new Set<FactType>();
    const journalIds: string[] = [];
    for (const e of s.entries) if (e.event === 'learn.append' && Array.isArray(e.data.added)) journalIds.push(...(e.data.added as string[]));
    const allocate = (type: FactType): string => nextIdAfter(FACT_KINDS[type].prefix, [...facts.map((f) => f.id), ...journalIds]);
    const compatible = (f: Fact): boolean => !isExpired(f, nowMs) && (f.uncertified === true) === uncertified;
    const flag = <T extends { uncertified?: true }>(f: T): T => { if (uncertified) f.uncertified = true; return f; };
    const warn: Warning[] = [...warnings];

    // outcomes
    for (const o of [...outcomes.outcomes].sort((a, b) => (a.migId < b.migId ? -1 : a.migId > b.migId ? 1 : 0))) {
      const existing = facts.find((f): f is OutcomeFact =>
        f.type === 'finding-outcome' && f.ruleId === o.ruleId && f.outcome === o.outcome && f.fixCategory === o.fixCategory && f.recipeId === o.recipeId
        && f.label === o.label && f.scope.nodeTo === outcomes.toMajor && compatible(f));
      changedTypes.add('finding-outcome');
      if (existing !== undefined) {
        const isNew = !existing.services.includes(serviceId);
        if (isNew) existing.services = [...existing.services, serviceId].sort();
        existing.count += 1;
        existing.scope.nodeFrom = sortedUnique([...existing.scope.nodeFrom, from]);
        existing.expiresAt = later(existing.expiresAt, expiryFrom(existing, ts, policy));
        touched.add(existing.id);
        if (isNew && !added.has(existing.id)) confirmed.add(existing.id);
      } else {
        const id = allocate('finding-outcome');
        facts.push(flag<OutcomeFact>({
          id, type: 'finding-outcome', ruleId: o.ruleId, outcome: o.outcome, recipeId: o.recipeId, fixCategory: o.fixCategory, label: o.label,
          scope: { nodeFrom: [from], nodeTo: 24 }, services: [serviceId], count: 1, tier: 'observed-internally', status: 'candidate', trustedBy: null,
          ownerSignoff: null, observedAt: ts, expiresAt: expiryFrom({ type: 'finding-outcome' }, ts, policy),
        }));
        added.add(id);
        touched.add(id);
      }
    }

    // dependencies
    for (const d of [...outcomes.dependencies].sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0))) {
      let observation: DependencyFact['observation'];
      let upgradeTo: string | null;
      if (d.outcome === 'upgraded' && checkVersion(d.from) && checkVersion(d.to)) { observation = 'needs-upgrade-to'; upgradeTo = d.to; }
      else if (d.outcome === 'unchanged' && d.testsPassedOnTarget && checkVersion(d.from)) { observation = 'works-on-target'; upgradeTo = null; }
      else {
        warn.push({ code: 'OUTCOME_NOT_LEARNED', detail: `dependency ${d.package} (${d.outcome}${d.testsPassedOnTarget ? '' : ', tests did not pass on the target'})` });
        continue;
      }
      const existing = facts.find((f): f is DependencyFact => {
        if (f.type !== 'dependency-observation' || f.package !== d.package || f.observation !== observation || f.upgradeTo !== upgradeTo || f.scope.nodeTo !== outcomes.toMajor || !compatible(f)) return false;
        try { return semver.satisfies(d.from, f.versionRange, { includePrerelease: true }); } catch { return false; }
      });
      if (existing !== undefined) {
        if (existing.confirmations.some((c) => c.service === serviceId)) continue;
        existing.confirmations = [...existing.confirmations, { service: serviceId, at: ts }];
        existing.scope.nodeFrom = sortedUnique([...existing.scope.nodeFrom, from]);
        existing.expiresAt = later(existing.expiresAt, expiryFrom(existing, ts, policy));
        changedTypes.add('dependency-observation');
        touched.add(existing.id);
        if (!added.has(existing.id)) confirmed.add(existing.id);
      } else {
        const id = allocate('dependency-observation');
        facts.push(flag<DependencyFact>({
          id, type: 'dependency-observation', package: d.package, versionRange: d.from, observation, upgradeTo, scope: { nodeFrom: [from], nodeTo: 24 },
          tier: 'observed-internally', status: 'candidate', trustedBy: null, confirmations: [{ service: serviceId, at: ts }], ownerSignoff: null,
          observedAt: ts, expiresAt: expiryFrom({ type: 'dependency-observation' }, ts, policy),
        }));
        changedTypes.add('dependency-observation');
        added.add(id);
        touched.add(id);
      }
    }

    // profile and effort (never confirmable)
    if (profile !== null) {
      const id = allocate('service-profile');
      facts.push(flag<ProfileFact>({
        id, type: 'service-profile', service: serviceId, facts: profile, tier: 'observed-internally', status: 'candidate', trustedBy: null, ownerSignoff: null,
        observedAt: ts, expiresAt: expiryFrom({ type: 'service-profile' }, ts, policy),
      }));
      changedTypes.add('service-profile');
      added.add(id);
    }
    if (outcomes.effort !== null) {
      const id = allocate('effort');
      facts.push(flag<EffortFact>({
        id, type: 'effort', service: serviceId, fromMajor: from, engineerDays: outcomes.effort.engineerDays, findingCount: outcomes.outcomes.length,
        tier: 'observed-internally', status: 'candidate', trustedBy: null, ownerSignoff: null, observedAt: ts, expiresAt: expiryFrom({ type: 'effort' }, ts, policy),
      }));
      changedTypes.add('effort');
      added.add(id);
    }

    // promotion
    if (!uncertified) {
      for (const f of facts) {
        if (!touched.has(f.id) || f.status !== 'candidate' || f.uncertified === true) continue;
        if (confirmingServices(f).length >= policy.requiredConfirmations) { f.status = 'trusted'; f.trustedBy = 'confirmations'; promoted.add(f.id); }
      }
    }

    // proposals
    const writes: Array<{ rel: string; text: string; mode: 'replace' | 'create' }> = [];
    const proposalIds: string[] = [];
    const entries: Array<{ ts: string; actor: string; event: string; data: Record<string, unknown> }> = [];
    entries.push({
      ts, actor, event: 'learn.append',
      data: { service: serviceId, evidenceSha256, added: [...added].sort(), confirmed: [...confirmed].sort() },
    });
    const outcomeFacts = facts.filter((f): f is OutcomeFact => f.type === 'finding-outcome' && f.uncertified !== true && !isExpired(f, nowMs));
    const known = [...s.proposals];
    const proposalIdsSeen: string[] = [...s.proposals.map((p) => p.id)];
    for (const e of s.entries) if (e.event === 'proposal.create' && typeof e.data.proposalId === 'string') proposalIdsSeen.push(e.data.proposalId);
    for (const c of proposalCandidates(outcomeFacts, known, policy.proposalThreshold).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const id = nextProposalId(proposalIdsSeen);
      proposalIdsSeen.push(id);
      const p = proposalFor(c, id, ts);
      known.push(p);
      proposalIds.push(id);
      writes.push({ rel: proposalFile(id), text: serializeProposal(p), mode: 'create' });
      entries.push({ ts, actor, event: 'proposal.create', data: { proposalId: id, ruleId: p.ruleId, supportingCount: p.supportingCount } });
    }

    for (const type of FACT_TYPES) {
      if (!changedTypes.has(type)) continue;
      writes.unshift({ rel: FACT_KINDS[type].file, text: serializeFacts(facts.filter((f) => f.type === type)), mode: 'replace' });
    }

    const result: Omit<LearnDoc, 'journalSeq'> = {
      schema: 1, kind: 'nexus-learn', service: serviceId, added: [...added].sort(), confirmed: [...confirmed].sort(), promoted: [...promoted].sort(),
      proposals: proposalIds, warnings: warn, unchanged: false,
    };
    return { writes, entries, result };
  });
  return { ...doc.result, journalSeq: doc.appended[0]?.seq ?? null };
}

