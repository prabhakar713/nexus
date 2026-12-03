/**
 * The orchestrator of `nexus upgrade` (T51 stages 1 to 8, T52 multi-hop and resume, T53 verdict and output).
 * It calls the existing library functions through the ports of ports.ts and adds NO new way to change a file:
 * the only writes into the project are applyPlan (stage 6) and bumpRuntime (stage 7b), each behind the same guards as their own commands.
 * Stages 1 to 5 never write to the project. Evidence goes outside the project. Dry run is the default.
 */
import path from 'node:path';
import { loadKnowledgeBase } from '../kb/index.js';
import { planFromMajor } from '../commands/project-plan.js';
import { parsePlan } from '../core/plan.js';
import { findingRows, renderCsv } from '../commands/report.js';
import type { ScanReport } from '../scanner/index.js';
import type { ProjectPlan } from '../commands/project-plan.js';
import type { DetectReport } from '../detect/index.js';
import type { DepsReport } from '../commands/deps.js';
import type { CertsReport } from '../commands/certs.js';
import type { StageResult, ValidateReport } from '../commands/validate.js';
import type { SbomResult } from '../commands/sbom.js';
import { ALL_RULES } from '../detect/rules.js';
import { UpgradeEnvelopeSchema, type UpgradeEnvelope, type UpgradeState } from './tmp-schemas.js';
import { buildHops, describeHops, TARGET_MAJOR, type Hop } from './hops.js';
import { decideUpgradeVerdict, type Comparison, type TestOutcome, type VerdictInput } from './verdict.js';
import { normaliseArgs, reaches, type Opts, type UpgradeArgs, type UntilStage } from './flags.js';
import { cleanText } from './flags.js';
import { describe, entryFor } from '../core/error-catalogue.js';
import { defaultLookup, describeCode, sentence, UpgradeRefusal, type Lookup } from './messages.js';
import { Evidence, nativePath, resolveEvidenceDir, sanitizeName, toPosix } from './evidence.js';
import { acquireLock, checkResumable, emptyCarry, loadCarry, loadState, moveAside, releaseLock, saveCarry, saveState, STATE_SCHEMA, type Carry, type HopCarryData, type LeftSite, type TestRun } from './state.js';
import { cap, collectOpenItems, countOpen, type OpenItem } from './open-items.js';
import { renderScreen, useColor, type ScreenItem, type Word } from './render.js';
import type { ProviderKind, ResolvedProvider, UpgradePorts } from './ports.js';

type StageName = UntilStage;
type EnvStage = UpgradeEnvelope['stages'][number];
type Gate = UpgradeEnvelope['gates'][number];
type GateId = Gate['id'];
type HopState = UpgradeState['hops'][number];

/** The run ended on purpose before its end, without an error (a declined question, or `--until`). */
class Pause extends Error {
  constructor(readonly kind: 'declined' | 'no-terminal' | 'until', readonly detail: string, readonly stage: StageName) { super(detail); }
}

export interface EngineOutput {
  envelope: UpgradeEnvelope;
  /** The text screen (default or accessible), ready to print. */
  text: string;
  filesScanned: number;
  edits: number;
}

const WORD: Record<Word, EnvStage['status']> = { OK: 'ok', WARN: 'warn', FAIL: 'fail', 'NOT RUN': 'not-run', SKIPPED: 'skipped', RUNNING: 'ok' };
const STAGE_NUMBER: Record<StageName, string> = { understand: '1 of 8', baseline: '2 of 8', plan: '3 of 8', detect: '4 of 8', 'dry-run': '5 of 8', apply: '6 of 8', verify: '7 of 8', evidence: '8 of 8' };
const STAGE_TITLE: Record<StageName, string> = { understand: 'Understand', baseline: 'Baseline', plan: 'Plan', detect: 'Detect', 'dry-run': 'Dry run', apply: 'Apply', verify: 'Verify', evidence: 'Evidence' };
const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
const shortId = (id: string): string => id.replace(/^nexus\./, '');

interface VerifyFacts { node: number; hop: number; outcome: TestOutcome; tests: TestRun | null; comparison: Comparison | null }

export class Upgrade {
  private o!: Opts;
  private readonly look: Lookup;
  private readonly started: Date;
  private readonly runIdFresh: string;

  private projectDir = '';
  private serviceName = '';
  private ev!: Evidence;
  private lockHeld = false;
  private evidenceReady = false;
  /** Hops whose verify step ended (not red) in this very run: a hop that could not be tested is not tried twice in one run. */
  private verifiedNow = new Set<number>();
  private stageNow: StageName | null = null;

  private screen: ScreenItem[] = [];
  private stages: EnvStage[] = [];
  private gates = new Map<GateId, Gate>();
  private errors: UpgradeEnvelope['errors'] = [];
  private state: UpgradeState | null = null;
  private carry: Carry = emptyCarry();
  private resuming = false;
  private resumeNote: string[] = [];

  private scan: ScanReport | null = null;
  private plan: ProjectPlan | null = null;
  private from: number | null = null;
  private fromSource: 'declared' | 'operator' | null = null;
  private hops: Hop[] = [];
  private deps: DepsReport | null = null;
  private deps24: DepsReport | null = null;
  private lockfile: 'ok' | 'missing' | 'v1' = 'ok';
  private certs: CertsReport | null = null;
  private sbomBefore: SbomResult | null = null;
  private detectFirst: DetectReport | null = null;
  private detectLatest: DetectReport | null = null;
  private dirtyWarn: { modified: number; untracked: number } | null = null;
  private startHead = '';
  private branch: string | null = null;
  private provider: ProviderKind = 'none';

  // verdict facts
  private baselineOutcome: TestOutcome = 'not-run';
  private baselineRun: TestRun | null = null;
  private baselineAccepted = false;
  private lastVerify: VerifyFacts | null = null;
  private engineBlocked = 0;
  private compatBlockers = 0;
  private nativeFailed = false;
  private lockfileFailed = false;
  /** True after a successful write that was not committed and was not rolled back. */
  private filesLeftDirty = false;
  private rolledBack = false;
  private lastErrorDetail: string | null = null;
  private editsPendingPreview = 0;
  private previewNote = '';
  private opensFromRun: LeftSite[] = [];
  private end: { status: UpgradeEnvelope['status']; refusal?: UpgradeRefusal; pause?: Pause } = { status: 'complete' };
  private planFiles: string[] = [];
  private filesScanned = 0;
  private runtimeReport: Awaited<ReturnType<UpgradePorts['bumpRuntime']>> | null = null;
  private runtimeMoved = 0;
  private runtimeCommit: string | null = null;

  constructor(private readonly args: UpgradeArgs, private readonly p: UpgradePorts) {
    this.look = p.catalogue ?? defaultLookup;
    this.started = p.clock.now();
    this.runIdFresh = `${this.started.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${p.clock.token()}`;
  }

  // ------------------------------------------------------------------------------------------------------ entry

  async run(): Promise<EngineOutput> {
    try {
      this.o = normaliseArgs(this.args, this.p.env);
    } catch (e) {
      if (e instanceof UpgradeRefusal) return this.finishEarly(e);
      throw e;
    }
    try {
      await this.setup();
      await this.stageUnderstand();
      await this.stageBaseline();
      await this.stagePlan();
      await this.stageDetect();
      await this.hopsPhase();
      await this.finishRun();
    } catch (e) {
      if (e instanceof UpgradeRefusal) {
        this.end = { status: e.exitCode === 1 ? 'blocked' : this.rolledBack ? 'error' : 'refused', refusal: e };
      } else if (e instanceof NothingToDo) {
        this.nothingToDo = true;
        this.end = { status: 'complete' };
      } else if (e instanceof Pause) {
        this.end = { status: e.kind === 'until' ? (this.stageIndex(e.stage) >= this.stageIndex('apply') ? 'hop-complete' : 'planned') : 'paused', pause: e };
      } else {
        const r = this.refusalFromThrown(e);
        this.end = { status: r.exitCode === 1 ? 'blocked' : r.code === 'NX-E900' ? 'error' : 'refused', refusal: r };
      }
    } finally {
      if (this.lockHeld) releaseLock(this.p.fs, this.ev.root);
    }
    return this.finish();
  }

  private stageIndex(s: StageName): number { return ['understand', 'baseline', 'plan', 'detect', 'dry-run', 'apply', 'verify', 'evidence'].indexOf(s); }

  // ------------------------------------------------------------------------------------------------- helpers

  private now(): number { return this.p.clock.now().getTime(); }
  private get dir(): string { return this.projectDir; }
  private progress(line: string): void { this.p.progress?.(line); }

  private addStage(name: StageName, status: Word, detail: string, o: { hop?: number | null; label?: string; title?: string; started?: number; calls?: string[]; artifacts?: string[] } = {}): void {
    const label = o.label ?? STAGE_NUMBER[name];
    const title = o.title ?? STAGE_TITLE[name];
    this.screen.push({ k: 'stage', label, name: title, status, detail });
    const calls = o.calls ?? [];
    const artifacts = (o.artifacts ?? []).map(toPosix);
    this.stages.push({ name, hop: o.hop ?? null, status: WORD[status], durationMs: Math.max(0, this.now() - (o.started ?? this.now())), summary: detail, calls, artifacts });
    if (this.o.verbose) {
      if (calls.length > 0) this.screen.push({ k: 'line', text: `          calls    : ${calls.join('; ')}` });
      if (artifacts.length > 0) this.screen.push({ k: 'line', text: `          files    : ${artifacts.map((a) => nativePath(a, this.p.platform)).join(' ')}` });
    }
  }

  private setGate(id: GateId, status: Gate['status'], detail: string, code?: string): void {
    this.gates.set(id, { id, status, detail: cap(detail, 200), ...(code ? { code } : {}) });
  }

  private cmd(command: string, exitCode: number | null, logFile: string, notes: string): void {
    this.ev.appendCommand({ utc: this.p.clock.now().toISOString(), workingDir: this.dir, command, exitCode, logFile, notes });
  }

  private evidenceRel(abs: string): string { return this.ev.rel(abs) ?? ''; }
  private nat(rel: string): string { return nativePath(rel, this.p.platform); }

  private accepted(name: string): boolean {
    return this.acceptedDeps().includes(name);
  }
  private acceptedDeps(): string[] {
    const fromState = (this.state?.acceptances ?? []).filter((a) => a.kind === 'dependency').map((a) => a.subject);
    return [...new Set([...fromState, ...this.o.acceptDep])];
  }

  private lookup(code: string) { return describeCode(code, this.look); }

  // ----------------------------------------------------------------------------------------------- setup phase

  private async setup(): Promise<void> {
    const o = this.o;
    this.stageNow = 'understand';
    this.projectDir = path.resolve(o.project);
    this.serviceName = path.basename(this.projectDir);
    const bad = (code: string, detail?: string): never => { throw new UpgradeRefusal(code, detail, undefined, { exitCode: 2, stage: 'understand' }); };

    if (/^\\\\[^\\]/.test(o.project) || (this.p.platform === 'win32' && /^\/\/[^/]/.test(o.project))) bad('NX-E108', 'The project is on a network share (UNC path).');
    if (!this.p.project.isDir(this.projectDir)) bad('NX-E101', `That folder does not exist: ${cleanText(o.project, 120)}`);
    if (!this.p.project.exists(path.join(this.projectDir, 'package.json'))) bad('NX-E102', 'There is no package.json in that folder.');
    try { JSON.parse(stripBom(this.p.project.readText(path.join(this.projectDir, 'package.json')) ?? '')); } catch { bad('NX-E102', 'package.json is not valid JSON.'); }
    if (this.p.platform === 'win32' && this.projectDir.length > 240) bad('NX-E109', 'The project path is longer than 240 characters.');

    const ws = this.p.workspace.load(this.projectDir);
    if (o.provider === 'auto' && ws.provider !== undefined) o.provider = ws.provider;
    o.nodeBins = { ...(ws.nodeBins ?? {}), ...o.nodeBins };
    this.wsTempRoot = ws.tempRoot;

    const evDir = resolveEvidenceDir(o, { env: this.p.env, workspace: { load: () => ws } }, this.projectDir);
    this.ev = new Evidence(this.p.fs, evDir);

    // repository gate (UX 03 section 6.1)
    const g = this.p.git;
    if (!g.isRepo(this.projectDir)) bad('NX-E201', 'This folder is not a git repository.');
    const head = g.head(this.projectDir);
    if (head === null) bad('NX-E202', 'The repository has no commit yet.');
    this.startHead = head!;
    this.branch = g.branch(this.projectDir);
    const dirty = g.dirty(this.projectDir);
    if (dirty !== null) {
      const parts = [`${plural(dirty.modified, 'file')} modified`, `${dirty.untracked} untracked`];
      if (o.apply) bad('NX-E204', `Your git working tree has uncommitted changes (${parts.join(', ')}).`);
      this.dirtyWarn = dirty;
    }
    if (o.commit && !g.hasIdentity(this.projectDir)) bad('NX-E205', 'Git has no user.name and user.email, so NEXUS cannot make a commit.');
    this.setGate('environment', 'green', 'The project path and the evidence folder are usable.');
    this.setGate('repository', this.dirtyWarn ? 'amber' : 'green', this.dirtyWarn ? 'Uncommitted changes; this run is read-only (NX-W204).' : 'Git repository with a commit and a clean tree.', this.dirtyWarn ? 'NX-W204' : undefined);

    // from here on the evidence folder exists and this run holds the lock
    this.ev.ensure();
    this.evidenceReady = true;
    acquireLock(this.p.fs, this.ev.root, this.p.clock, process.pid);
    this.lockHeld = true;

    let state = loadState(this.p.fs, this.ev.root);
    if (o.restart) {
      if (state !== null) moveAside(this.p.fs, this.ev.root, this.p.clock);
      state = null;
    }
    if (state !== null) {
      checkResumable(state, { serviceDir: toPosix(this.projectDir), nexusVersion: this.p.nexusVersion, pathMode: o.pathMode, projectDir: this.projectDir }, this.startHead, g);
      if (o.from !== undefined && o.from !== state.from) throw new UpgradeRefusal('NX-E801', `The saved progress started from Node ${state.from}, not ${o.from}.`, undefined, { stage: 'understand' });
      this.state = state;
      this.carry = loadCarry(this.p.fs, this.ev.root);
      this.resuming = true;
      this.ev.seed(state.artifacts);
    }
  }
  private wsTempRoot: string | undefined;

  // -------------------------------------------------------------------------------------------- stage 1: understand

  private async stageUnderstand(): Promise<void> {
    const o = this.o;
    const t0 = this.now();
    this.stageNow = 'understand';
    const scan = await this.p.scan(this.dir);
    const plan = await this.p.planProject(this.dir);
    this.scan = scan;
    this.plan = plan;
    this.filesScanned = scan.files.length;

    const refuse = (code: string, detail?: string): never => { throw new UpgradeRefusal(code, detail, undefined, { exitCode: 2, stage: 'understand' }); };
    const resolvable = plan.sources.filter((s) => s.major !== null).map((s) => s.major as number);
    const lowest = resolvable.length > 0 ? Math.min(...resolvable) : null;
    let from: number;
    let fromSource: 'declared' | 'operator';
    if (this.state !== null) {
      from = this.state.from;
      fromSource = this.state.fromSource;
    } else {
      if (plan.status === 'unsupported') refuse('NX-E303', cap(plan.reason, 200));
      if (plan.status === 'already-target' && o.from === undefined) {
        this.addStage('understand', 'OK', `Nothing to do: ${plan.reason}`, { started: t0 });
        this.setGate('node-version', 'green', 'Every declared Node version is already 24.', 'NX-I301');
        throw new NothingToDo();
      }
      if (o.from === undefined) {
        if (plan.status === 'unknown') refuse('NX-E301', 'No Node version is declared anywhere NEXUS reads, and NEXUS does not guess.');
        if (plan.status === 'ambiguous') refuse('NX-E302', cap(plan.reason, 200));
        from = plan.current as number;
        fromSource = 'declared';
      } else {
        from = lowest === null ? o.from : Math.min(o.from, lowest);
        fromSource = from === o.from ? 'operator' : 'declared';
      }
      if (from < 14 || from >= TARGET_MAJOR) refuse('NX-E303', `Node ${from} is outside the supported range (14 to 23).`);
    }
    this.from = from;
    this.fromSource = fromSource;
    this.hops = buildHops(from, o.pathMode);

    // dependencies, certificates, inventory (read-only)
    const lockPath = path.join(this.dir, 'package-lock.json');
    let lockNote = 'No lockfile.';
    if (!this.p.project.exists(lockPath)) this.lockfile = 'missing';
    else {
      try {
        this.deps = this.p.deps(this.dir, TARGET_MAJOR);
        this.deps24 = this.deps;
        this.lockfile = this.deps.lockfileVersion === 1 ? 'v1' : 'ok';
        lockNote = `Lockfile v${this.deps.lockfileVersion}, ${this.deps.packageCount} packages.`;
      } catch (e) {
        throw new UpgradeRefusal('NX-E402', undefined, undefined, { exitCode: 2, stage: 'understand' });
      }
      try { this.sbomBefore = this.p.sbom(this.dir); } catch { this.sbomBefore = null; }
    }
    this.certs = await this.p.certs(this.dir);
    const weak = this.certs.certificates.filter((c) => c.weak).length;

    const places = plan.sources.filter((s) => s.major === from).length;
    const where = fromSource === 'operator' ? `Node ${from} (given by --from; the project names it in ${plural(places, 'place')}).` : `Node ${from} in ${plural(places, 'place')}.`;
    const notes: string[] = [];
    let status: Word = 'OK';
    if (this.dirtyWarn) { status = 'WARN'; notes.push(`Uncommitted changes (${plural(this.dirtyWarn.modified + this.dirtyWarn.untracked, 'file')}). Read-only run: fine now, but --apply will refuse (NX-W204).`); }
    if (plan.warnings.length > 0 && this.state === null) { status = 'WARN'; notes.push('Declared versions disagree; the lowest is used (NX-W306).'); }
    if (this.lockfile === 'v1') { status = 'WARN'; notes.push('Lockfile v1: engines are unknown, nothing is proven (NX-W401).'); }
    const certText = this.certs.certificates.length === 0 && this.certs.privateKeys.length === 0 ? '0 certificates.' : `${plural(this.certs.certificates.length, 'certificate')}, ${weak} weak.`;
    const detail = `${where} ${lockNote} ${certText}${notes.length ? ' ' + notes.join(' ') : ''}`;
    this.setGate('node-version', plan.warnings.length > 0 && this.state === null ? 'amber' : 'green', fromSource === 'operator' ? `Node ${from} was given by --from.` : `Node ${from} is declared in the project.`, plan.warnings.length > 0 && this.state === null ? 'NX-W306' : undefined);
    this.setGate('certificates', weak > 0 || this.certs.privateKeys.length > 0 || this.certs.cannotInspect.length > 0 || this.certs.errors.length > 0 ? 'amber' : 'green', `${this.certs.certificates.length} checked, ${weak} weak.`);

    const artifacts: string[] = [];
    if (!this.resuming) {
      artifacts.push(this.evidenceRel(this.ev.writeJson('01-discovery/scan.json', scan)));
      artifacts.push(this.evidenceRel(this.ev.writeJson('01-discovery/plan.json', { ...plan, ...planFromMajor(from, loadKnowledgeBase()) })));
      if (this.deps) artifacts.push(this.evidenceRel(this.ev.writeJson('01-discovery/deps.json', this.deps)));
      artifacts.push(this.evidenceRel(this.ev.writeJson('01-discovery/certs.json', this.certs)));
      if (this.sbomBefore) artifacts.push(this.evidenceRel(this.ev.writeJson('01-discovery/sbom-before.json', this.sbomBefore.doc, 'sbom')));
    }

    if (this.resuming) {
      const st = this.state!;
      const cur = this.firstOpenHop();
      this.screen.push({ k: 'para', text: `Resuming run ${st.runId} at hop ${cur?.index ?? this.hops.length} of ${this.hops.length}, ${this.resumeStageFor(cur) === 'verify' ? 'verify' : 'dry run'}.` });
      if (this.startHead !== st.git.lastHead) this.screen.push({ k: 'para', text: `Git moved from ${st.git.lastHead.slice(0, 7)} to ${this.startHead.slice(0, 7)} (your commit): fine, it is a descendant.` });
      this.screen.push({ k: 'blank' });
      this.hopsCheck();
      return;
    }

    this.addStage('understand', status, detail, { started: t0, calls: [`nexus scan ${this.dirArg()}`, `nexus plan --project ${this.dirArg()}`, 'nexus deps --target 24', 'nexus certs', 'nexus sbom'], artifacts });
    this.newState();
    this.persist('understand');
    this.stopIfUntil('understand');
  }

  private dirArg(): string { return '.'; }

  private hopsCheck(): void {
    const st = this.state!;
    const same = st.hops.length === this.hops.length && st.hops.every((h, i) => h.from === this.hops[i]!.from && h.to === this.hops[i]!.to);
    if (!same) throw new UpgradeRefusal('NX-E801', 'The hop plan changed since the saved run (a different set of rules or recipes).', undefined, { stage: 'understand' });
  }

  private newState(): void {
    const o = this.o;
    const hops: HopState[] = this.hops.map((h) => ({ index: h.index, from: h.from, to: h.to, recipes: h.recipes, status: 'pending', stage: null, planFile: null, planDigest: null, commit: null, files: [] }));
    this.state = {
      schema: STATE_SCHEMA, runId: this.runIdFresh, nexusVersion: this.p.nexusVersion,
      startedAt: this.started.toISOString(), updatedAt: this.started.toISOString(),
      // The user name is not recorded (owner question Q6): it is already in the audit log.
      startedBy: 'omitted',
      service: { name: this.serviceName, dir: toPosix(this.projectDir) },
      ticket: o.ticket ?? null,
      git: { startHead: this.startHead, lastHead: this.startHead, branch: this.branch },
      from: this.from as number, fromSource: this.fromSource as 'declared' | 'operator', to: TARGET_MAJOR, pathMode: o.pathMode,
      hops, current: { hop: 1, stage: 'understand' }, acceptances: [], history: [], artifacts: [],
    };
    this.mergeAcceptances();
  }

  private mergeAcceptances(): void {
    const st = this.state!;
    const at = this.p.clock.now().toISOString();
    for (const name of this.o.acceptDep) {
      if (!st.acceptances.some((a) => a.kind === 'dependency' && a.subject === name)) st.acceptances.push({ kind: 'dependency', subject: name, reason: null, at, via: 'flag' });
    }
    if (this.o.acceptBaselineFailure !== undefined && !st.acceptances.some((a) => a.kind === 'baseline-failure')) {
      st.acceptances.push({ kind: 'baseline-failure', subject: 'baseline', reason: this.o.acceptBaselineFailure, at, via: 'flag' });
    }
  }

  /** Save the state after a stage: history entry, current position, artifacts with hashes. */
  private persist(stage: StageName, hop: number | null = null, status: EnvStage['status'] = 'ok'): void {
    const st = this.state!;
    const at = this.p.clock.now().toISOString();
    st.history.push({ hop, stage, status, startedAt: at, finishedAt: at });
    if (st.history.length > 200) st.history = st.history.slice(-200);
    st.artifacts = this.ev.files();
    st.git.lastHead = this.p.git.head(this.dir) ?? st.git.lastHead;
    const cur = this.firstOpenHop();
    st.current = { hop: cur ? cur.index : null, stage: cur ? (this.resumeStageFor(cur) as StageName) : 'evidence' };
    this.mergeAcceptances();
    saveState(this.p.fs, this.ev.root, st, this.p.clock);
    saveCarry(this.p.fs, this.ev.root, this.carry);
  }

  private stopIfUntil(stage: StageName): void {
    if (this.o.until === stage && stage !== 'evidence') throw new Pause('until', `Stopped after ${stage}, as asked.`, stage);
  }

  // ---------------------------------------------------------------------------------------------- stage 2: baseline

  private async stageBaseline(): Promise<void> {
    const o = this.o;
    if (!reaches(o, 'baseline')) return;
    this.stageNow = 'baseline';
    const from = this.from as number;
    // The baseline is the state of the tests on the OLD Node before any edit. It is reused when it passed, and never re-measured
    // once a hop has been applied (the code is no longer the code NEXUS started with).
    const anyApplied = (this.state?.hops ?? []).some((h) => h.status === 'applied' || h.status === 'verified');
    if (this.resuming && (this.carry.baseline?.outcome === 'passed' || anyApplied)) {
      this.restoreBaseline();
      return;
    }
    const t0 = this.now();
    const out = '02-baseline-old-node';
    if (!o.execute) return this.baselineNotRun('Tests run only with --execute.', t0, 'execute not requested', 'none');

    if (!this.p.project.exists(path.join(this.dir, 'package-lock.json'))) {
      if (this.p.project.exists(path.join(this.dir, 'yarn.lock')) || this.p.project.exists(path.join(this.dir, 'pnpm-lock.yaml'))) {
        this.setGate('baseline', 'amber', 'yarn and pnpm projects are not supported by validate (NX-W402).', 'NX-W402');
        return this.baselineNotRun('This is a yarn or pnpm project: tests are run with npm ci only (NX-W402).', t0, 'yarn or pnpm project', 'none', false);
      }
      throw new UpgradeRefusal('NX-E401', undefined, undefined, { exitCode: 2, stage: 'baseline' });
    }
    const prov = this.resolveProvider(from);
    if (prov.kind === 'none') {
      return this.baselineNotRun(`No runtime for Node ${from} (docker or --node-bin ${from}=<path>). Tests were not run.`, t0, 'no runtime provider available', 'none');
    }
    this.progress(`Running the tests on Node ${from} (${prov.kind}). This can take minutes. Logs: ${this.nat(out)}`);
    const report = this.p.validate(this.dir, { node: from, provider: prov.kind, nodeBin: prov.nodeBin, execute: true, allowScripts: o.allowScripts, out: this.ev.abs(out), isolate: true, tempRoot: this.wsTempRoot });
    const run = this.testRun(report, prov.kind);
    const outcome = this.outcomeOf(report.stages);
    this.trackLogs(report);
    this.cmd(`nexus validate . --node ${from} --provider ${prov.kind} --execute`, outcome === 'failed' ? 1 : 0, out, `baseline on Node ${from}`);
    this.baselineRun = run;
    this.baselineOutcome = outcome;
    this.carry.baseline = { outcome, tests: run };
    const artifacts = report.stages.filter((s) => s.logFile).map((s) => this.evidenceRel(s.logFile as string));
    const calls = [`nexus validate . --node ${from} --provider ${prov.kind} --execute`];
    if (outcome === 'failed') {
      const failed = report.stages.find((s) => s.status === 'failed')!;
      const log = this.nat(`${out}/${failed.stage}.log`);
      const detail = `Tests FAILED on Node ${from} (${prov.kind}): ${failed.stage}, exit ${failed.exitCode ?? '?'}. Log: ${log}`;
      if (o.acceptBaselineFailure === undefined && !(this.state?.acceptances ?? []).some((a) => a.kind === 'baseline-failure')) {
        this.addStage('baseline', 'FAIL', detail, { started: t0, calls, artifacts });
        this.setGate('baseline', 'red', `Tests fail on Node ${from} before any change.`, 'NX-E701');
        this.persist('baseline', null, 'fail');
        throw new UpgradeRefusal('NX-E701', `Tests FAILED on Node ${from} (${prov.kind}): ${failed.stage}, exit ${failed.exitCode ?? '?'}.`, `Fix the failing tests on Node ${from}, commit, and run this again.`, { exitCode: 1, stage: 'baseline' });
      }
      this.baselineAccepted = true;
      this.addStage('baseline', 'WARN', `${detail} Accepted by a person (--accept-baseline-failure): the verdict can never be GREEN.`, { started: t0, calls, artifacts });
      this.setGate('baseline', 'amber', 'Tests fail on the old Node; a person accepted it.', 'NX-E701');
    } else if (outcome === 'not-run') {
      const why = report.stages.find((s) => s.status === 'not-run' && s.stage !== 'lint' && s.stage !== 'build')?.reason ?? 'not run';
      this.addStage('baseline', 'NOT RUN', `Tests were not run on Node ${from} (${why}).`, { started: t0, calls, artifacts });
      this.setGate('baseline', 'amber', `Tests were not run on Node ${from}: ${why}.`, 'NX-W703');
    } else {
      this.addStage('baseline', 'OK', `Tests passed on Node ${from} (${prov.kind}), ${this.seconds(report.stages)} s.`, { started: t0, calls, artifacts });
      this.setGate('baseline', 'green', `Tests passed on Node ${from}.`);
    }
    this.persist('baseline');
    this.stopIfUntil('baseline');
  }

  private restoreBaseline(): void {
    const c = this.carry.baseline;
    this.baselineOutcome = c?.outcome ?? 'not-run';
    this.baselineRun = c?.tests ?? null;
    this.baselineAccepted = (this.state?.acceptances ?? []).some((a) => a.kind === 'baseline-failure');
    this.setGate('baseline', this.baselineOutcome === 'passed' ? 'green' : this.baselineOutcome === 'failed' ? 'amber' : 'amber',
      this.baselineOutcome === 'passed' ? `Tests passed on Node ${this.from}.` : this.baselineOutcome === 'failed' ? 'Tests fail on the old Node; a person accepted it.' : 'The baseline was not run.');
  }

  private baselineNotRun(detail: string, t0: number, reason: string, provider: ProviderKind, setGate = true): void {
    const from = this.from as number;
    const run: TestRun = { node: from, provider, stages: (['install', 'lint', 'test', 'build'] as const).map((stage) => ({ stage, status: 'not-run' as const, reason })) };
    this.baselineRun = run;
    this.baselineOutcome = 'not-run';
    this.carry.baseline = { outcome: 'not-run', tests: run };
    this.addStage('baseline', 'NOT RUN', detail, { started: t0 });
    if (setGate) this.setGate('baseline', 'amber', detail, 'NX-W703');
    this.persist('baseline');
    this.stopIfUntil('baseline');
  }

  private resolveProvider(major: number): ResolvedProvider {
    return this.p.provider.resolve(major, { provider: this.o.provider, nodeBins: this.o.nodeBins, probes: this.o.probes });
  }

  private testRun(report: ValidateReport, provider: ProviderKind): TestRun {
    return {
      node: report.node, provider,
      stages: report.stages.map((s) => ({ stage: s.stage, status: s.status, ...(s.reason ? { reason: cap(s.reason, 80) } : {}), ...(s.exitCode !== undefined ? { exitCode: s.exitCode } : {}), ...(s.durationMs !== undefined ? { durationMs: Math.round(s.durationMs) } : {}) })),
    };
  }

  /** passed: install and test passed and nothing failed. failed: any stage failed. not-run: install or test did not run. */
  private outcomeOf(stages: StageResult[]): TestOutcome {
    if (stages.some((s) => s.status === 'failed')) return 'failed';
    const ok = (n: StageResult['stage']): boolean => stages.some((s) => s.stage === n && s.status === 'passed');
    return ok('install') && ok('test') ? 'passed' : 'not-run';
  }

  private seconds(stages: StageResult[]): number {
    return Math.round(stages.reduce((n, s) => n + (s.durationMs ?? 0), 0) / 1000);
  }

  private trackLogs(report: ValidateReport): void {
    for (const s of report.stages) if (s.logFile) this.ev.track(s.logFile, 'log');
  }

  // ------------------------------------------------------------------------------------------------ stage 3: plan

  private async stagePlan(): Promise<void> {
    if (!reaches(this.o, 'plan') || this.resuming) return;
    this.stageNow = 'plan';
    const t0 = this.now();
    const accepted = this.acceptedDeps();
    const status: Word = accepted.length > 0 ? 'WARN' : 'OK';
    const note = accepted.length > 0 ? ` ${accepted.join(', ')} accepted by you; this is written into the report.` : '';
    this.addStage('plan', status, `${plural(this.hops.length, 'hop')}: ${describeHops(this.hops)}.${note}`, { started: t0, calls: ['nexus plan --project .'] });
    this.persist('plan');
    this.stopIfUntil('plan');
  }

  // ---------------------------------------------------------------------------------------------- stage 4: detect

  private async stageDetect(): Promise<void> {
    const o = this.o;
    if (!reaches(o, 'detect')) return;
    this.stageNow = 'detect';
    const t0 = this.now();
    const from = this.from as number;
    const report = await this.p.report(this.dir, from, TARGET_MAJOR);
    const d = report.detect;
    this.detectFirst = d;
    this.detectLatest = d;
    if (this.resuming) return;
    const artifacts = [
      this.evidenceRel(this.ev.writeJson('01-discovery/detect.json', d)),
      this.evidenceRel(this.ev.writeJson('01-discovery/report/report.json', report, 'report')),
      this.evidenceRel(this.ev.writeText('01-discovery/report/findings.csv', renderCsv(findingRows(report)), 'csv')),
    ];
    const must = d.findings.filter((f) => f.severity === 'must-fix').length;
    const sevs = [...new Set(d.findings.map((f) => f.severity))];
    let text: string;
    if (d.findings.length === 0) text = 'No findings.';
    else if (must > 0) text = `${plural(d.findings.length, 'finding')} (${must} must-fix).`;
    else text = `${plural(d.findings.length, 'finding')}, all ${sevs.join(' or ')}.`;
    text += ` ${plural(d.unproven.length, 'unproven site')}.`;
    if (d.verdict === 'INCONCLUSIVE') text += ' NEXUS cannot rule a problem out. This is not a clean result.';
    const status: Word = must > 0 || d.unproven.length > 0 || d.verdict === 'INCONCLUSIVE' ? 'WARN' : 'OK';
    this.addStage('detect', status, text, { started: t0, calls: ['nexus detect .', 'nexus report .'], artifacts });
    this.persist('detect');
    this.stopIfUntil('detect');
  }

  // ---------------------------------------------------------------------------------------------------- hops

  /** A hop is finished when verified, or when its verify was not run and this run does not ask for tests (--execute retries it). */
  private isFinished(h: HopState): boolean {
    return h.status === 'verified' || (h.status === 'applied' && h.stage === 'verify' && (!this.o.execute || this.verifiedNow.has(h.index)));
  }

  private firstOpenHop(): HopState | null {
    return (this.state?.hops ?? []).find((h) => !this.isFinished(h)) ?? null;
  }

  private resumeStageFor(h: HopState | null): 'dry-run' | 'verify' {
    if (h === null) return 'verify';
    if (h.status === 'applied' || (h.status === 'failed' && h.stage === 'verify')) return 'verify';
    return 'dry-run';
  }

  private carryHop(index: number): HopCarryData {
    let c = this.carry.hops.find((x) => x.index === index);
    if (!c) { c = { index, edits: 0, files: [], planDigest: null, sites: [], verify: null }; this.carry.hops.push(c); }
    return c;
  }

  private hopLine(h: Hop): string { return `Hop ${h.index} of ${this.hops.length}: Node ${h.from} to ${h.to}`; }

  private async hopsPhase(): Promise<void> {
    const o = this.o;
    if (!reaches(o, 'dry-run')) return;
    if (!o.apply) return this.dryRunPhase();
    const limit = o.hops === 'all' ? Number.POSITIVE_INFINITY : o.hops;
    let done = 0;
    for (const h of this.hops) {
      const hs = this.state!.hops[h.index - 1]!;
      if (this.isFinished(hs)) continue;
      if (done >= limit) break;
      await this.runHop(h, hs);
      done++;
      if (!o.commit && done < limit) break; // a hop that was not committed leaves the tree dirty: stop and ask for the commit
    }
    const open = this.firstOpenHop();
    if (open === null) await this.runtimeStep();
  }

  /** Default run: the first open hop is planned with a plan file; later hops are only previewed. Nothing is written to the project. */
  private async dryRunPhase(): Promise<void> {
    this.stageNow = 'dry-run';
    const t0 = this.now();
    const open = this.hops.filter((h) => !this.isFinished(this.state!.hops[h.index - 1]!));
    if (open.length === 0) return;
    const first = open[0]!;
    await this.depsGate(first);
    const hs = this.state!.hops[first.index - 1]!;
    const plan = await this.planHop(first, true);
    hs.status = 'planned'; hs.stage = 'dry-run'; hs.planFile = plan.planFile ? toPosix(plan.planFile) : null; hs.planDigest = plan.digest;
    const parts: string[] = [];
    let total = plan.edits;
    let files = plan.files.length;
    const previews: string[] = [];
    for (const h of open.slice(1)) {
      const pv = await this.planHop(h, false);
      total += pv.edits; files += pv.files.length;
      previews.push(`hop ${h.index}: ${pv.edits}`);
    }
    this.editsPendingPreview = total;
    if (open.length === 1) parts.push(plan.edits === 0 ? '0 edits.' : `${plural(plan.edits, 'edit')} in ${plural(plan.files.length, 'file')}, all SAFE.`);
    else parts.push(`Preview of all hops: ${plural(total, 'edit')} in ${plural(files, 'file')}, all SAFE.${plan.edits === 0 ? ` Hop ${first.index} has no automatic edits.` : ''}`);
    const left = this.opensFromRun.length;
    if (left > 0) parts.push(`${plural(left, 'site')} left for review.`);
    this.hopHeaderLines(first);
    this.addStage('dry-run', 'OK', parts.join(' '), { hop: first.index, started: t0, calls: [`nexus run . --recipe ${first.recipes.join(' ') || '<none>'} --plan-out ${this.nat(`03-recipes/hop-${first.index}.plan.json`)}`], artifacts: plan.planFile ? [this.evidenceRel(plan.planFile)] : [] });
    this.persist('dry-run', first.index);
    this.planFiles = plan.planFile ? [plan.planFile] : [];
    throw new Pause('until', 'Dry run finished.', 'dry-run');
  }

  private hopHeaderLines(h: Hop): void {
    this.screen.push({ k: 'blank' });
    this.screen.push({ k: 'hop', text: this.hopLine(h) });
    const rules = h.detectRules;
    const found = (this.detectLatest?.findings ?? []).filter((f) => rules.includes(f.ruleId) || (h.index === 1 && h.alreadyInForce.includes(f.ruleId))).length;
    const list = rules.length > 6 ? `${rules[0]} ${rules[1]} ... ${rules[rules.length - 1]}` : rules.join(' ');
    this.screen.push({ k: 'kv', label: 'Rules checked', value: `${rules.length}${rules.length ? ': ' + list : ''} (${found === 0 ? 'none found' : found + ' found'})` });
    const rec = h.recipes.length > 0 ? h.recipes.map(shortId).join(', ') : 'none exist for this hop';
    this.screen.push({ k: 'kv', label: 'Recipes', value: rec + (h.manualRecipes.length ? ` (needs a person: ${h.manualRecipes.map(shortId).join(', ')})` : '') });
  }

  /** Run the recipes of a hop as a dry run. Only the first open hop gets a plan file (a plan is tied to one git HEAD). */
  private async planHop(h: Hop, writePlan: boolean): Promise<{ edits: number; files: Array<{ file: string; edits: number }>; planFile: string | null; digest: string | null }> {
    const c = this.carryHop(h.index);
    if (h.recipes.length === 0) { if (writePlan) { c.edits = 0; c.files = []; c.sites = []; c.planDigest = null; } return { edits: 0, files: [], planFile: null, digest: null }; }
    // A plan file describes a commit, so a dirty tree (a read-only dry run, W204) gets the preview without a plan file.
    const planFile = writePlan && !this.dirtyWarn ? this.ev.abs(`03-recipes/hop-${h.index}.plan.json`) : undefined;
    const rep = await this.p.runRecipes(this.dir, h.recipes, { write: false, ...(planFile ? { planOut: planFile } : {}) });
    if (rep.errors.length > 0) {
      throw new UpgradeRefusal('NX-E512', `NEXUS could not analyse ${plural(rep.errors.length, 'file')} (for example ${toPosix(rep.errors[0]!.file)}).`, undefined, { exitCode: 2, stage: 'dry-run' });
    }
    const files = rep.changed.map((x) => ({ file: toPosix(x.file), edits: x.edits }));
    const sites: LeftSite[] = rep.sites.filter((s) => s.action === 'left-unchanged').map((s) => ({ recipe: s.recipe, file: toPosix(s.file), line: s.startLine, confidence: s.confidence === 'UNPROVEN' ? 'UNPROVEN' : 'REVIEW', reason: s.reason }));
    if (writePlan) {
      c.edits = rep.totalEdits; c.files = files; c.sites = sites; c.planDigest = rep.plan?.planDigest ?? null;
      this.opensFromRun = sites;
      if (planFile) this.ev.track(planFile, 'plan');
    } else {
      this.opensFromRun = [...this.opensFromRun, ...sites];
    }
    return { edits: rep.totalEdits, files, planFile: planFile ?? null, digest: rep.plan?.planDigest ?? null };
  }

  // ---------------------------------------------------------------------------------------- dependency gate (per hop)

  private async depsGate(h: Hop): Promise<void> {
    this.stageNow = 'dry-run';
    if (this.lockfile === 'missing') {
      this.setGate('dependencies', 'amber', 'No package-lock.json: dependencies are not proven.');
      return;
    }
    const d = this.p.deps(this.dir, h.to);
    this.deps = d;
    if (h.to === TARGET_MAJOR) this.deps24 = d;
    const blocked = d.incompatibleEngines.filter((x) => !this.accepted(x.name));
    const acceptedHere = d.incompatibleEngines.filter((x) => this.accepted(x.name));
    this.engineBlocked = blocked.length;
    const natives = d.nativeHints;
    const lines: ScreenItem[] = [];
    const nativeLines = (): void => {
      if (natives.length === 0) return;
      lines.push({ k: 'line', text: 'Dependencies NEXUS cannot prove (amber, not blocking)' });
      for (const n of natives) lines.push({ k: 'line', text: `  ${n.padEnd(18)} native module: builds on install, Node ${h.to} not tried` }, { k: 'line', text: `  ${' '.repeat(18)} (NX-E406 only if the install log shows a native build failure)` });
    };
    if (blocked.length > 0) {
      const first = blocked[0]!;
      this.hopHeaderLines(h);
      this.screen.push({ k: 'line', text: `  Gate: dependencies  RED     ${first.name} ${first.version ?? ''} does not allow Node ${h.to}`.replace(/\s+/g, ' ').replace('Gate: dependencies RED', 'Gate: dependencies  RED    ') });
      this.screen.push({ k: 'blank' }, { k: 'line', text: `Dependencies that block Node ${h.to} (NX-E405)` });
      for (const b of blocked) this.screen.push({ k: 'line', text: `  ${`${b.name} ${b.version ?? ''}`.trim().padEnd(18)} declares engines "${cap(b.enginesNode, 40)}"` });
      nativeLines();
      this.screen.push(...lines);
      this.setGate('dependencies', 'red', `${first.name} does not allow Node ${h.to}.`, 'NX-E405');
      this.markHop(h, 'failed', 'dry-run');
      this.persist('dry-run', h.index, 'fail');
      throw new UpgradeRefusal('NX-E405', `${first.name} ${first.version ?? ''} does not allow Node ${h.to}.`.replace(/\s+/g, ' '), `Read ${first.name}'s release notes, then upgrade it with your own tools, or accept the risk yourself with --accept-dep ${first.name}.`, { exitCode: 1, stage: 'dry-run' });
    }
    // dependency database verdicts exist for Node 24 only
    if (h.to === TARGET_MAJOR && d.compat.evaluated) {
      const findings = d.compat.findings ?? [];
      const blockers = findings.filter((f) => f.verdict === 'blocker' && !this.accepted(f.package));
      this.compatBlockers = blockers.length;
      const level = d.compat.database?.staleness;
      if (blockers.length > 0) {
        const first = blockers[0]!;
        this.hopHeaderLines(h);
        this.screen.push({ k: 'blank' }, { k: 'line', text: `Dependencies known not to work on Node 24 (NX-E408)` });
        for (const b of blockers) this.screen.push({ k: 'line', text: `  ${`${b.package} ${b.version ?? ''}`.trim()}` });
        this.setGate('dependencies', 'red', `${first.package} is a blocker for Node 24.`, 'NX-E408');
        this.markHop(h, 'failed', 'dry-run');
        this.persist('dry-run', h.index, 'fail');
        throw new UpgradeRefusal('NX-E408', `${first.package} ${first.version ?? ''} is known not to work on Node 24.`.replace(/\s+/g, ' '), `Read the database note with nexus deps, then upgrade or replace ${first.package} with your own tools, or accept the risk yourself with --accept-dep ${first.package}.`, { exitCode: 1, stage: 'dry-run' });
      }
      if (level === 'fail' && this.o.strict) {
        this.setGate('dependencies', 'red', 'The dependency database is older than 180 days.', 'NX-W410');
        throw new UpgradeRefusal('NX-W410', 'The dependency database is older than 180 days and --strict is on.', 'Ask the NEXUS owner for a current dependency-compat.json.', { exitCode: 1, stage: 'dry-run' });
      }
    }
    const amberBits: string[] = [];
    if (acceptedHere.length > 0) amberBits.push(`${acceptedHere.map((a) => a.name).join(', ')} accepted by a person`);
    if (natives.length > 0) amberBits.push(`native modules: ${natives.join(', ')}`);
    if (this.lockfile === 'v1') amberBits.push('lockfile v1 (engines unknown)');
    if (h.to === TARGET_MAJOR && d.compat.evaluated && (d.compat.counts?.replace ?? 0) + (d.compat.counts?.upgrade ?? 0) > 0) amberBits.push('replace or upgrade verdicts');
    this.setGate('dependencies', amberBits.length > 0 ? 'amber' : 'green', amberBits.length > 0 ? amberBits.join('; ') : `No dependency blocks Node ${h.to}.`);
  }

  private markHop(h: Hop, status: HopState['status'], stage: StageName): void {
    const hs = this.state!.hops[h.index - 1]!;
    hs.status = status;
    hs.stage = stage;
  }

  // ------------------------------------------------------------------------------------ one hop (apply mode)

  private async runHop(h: Hop, hs: HopState): Promise<void> {
    const o = this.o;
    const resumeAt = this.resumeStageFor(hs);
    this.hopHeaderLines(h);
    let applied = hs.status === 'applied' || (hs.status === 'failed' && hs.stage === 'verify');

    if (resumeAt === 'dry-run') {
      await this.depsGate(h);
      this.stageNow = 'dry-run';
      const t0 = this.now();
      const plan = await this.planHop(h, true);
      hs.status = 'planned'; hs.stage = 'dry-run'; hs.planFile = plan.planFile ? toPosix(this.evidenceRel(plan.planFile)) : null; hs.planDigest = plan.digest;
      const left = this.carryHop(h.index).sites.length;
      this.addStage('dry-run', 'OK', `${plan.edits === 0 ? '0 edits.' : `${plural(plan.edits, 'edit')} in ${plural(plan.files.length, 'file')}, all SAFE.`}${left > 0 ? ` ${plural(left, 'site')} left for review.` : ''}`, { hop: h.index, started: t0, calls: [`nexus run . --recipe ${h.recipes.join(' ') || '<none>'} --plan-out ${this.nat(`03-recipes/hop-${h.index}.plan.json`)}`], artifacts: plan.planFile ? [this.evidenceRel(plan.planFile)] : [] });
      this.persist('dry-run', h.index);
      this.stopIfUntil('dry-run');

      // stage 6
      this.stageNow = 'apply';
      const a0 = this.now();
      if (plan.edits === 0) {
        this.addStage('apply', 'SKIPPED', 'Nothing to change.', { hop: h.index, started: a0 });
        this.markHop(h, 'applied', 'apply');
        this.setGate('changes', 'green', 'No automatic edits were needed on this hop.');
      } else {
        await this.applyHop(h, hs, plan, a0);
      }
      applied = true;
      this.persist('apply', h.index);
      this.stopIfUntil('apply');
    }

    if (applied) await this.verifyHop(h, hs);
  }

  private async applyHop(h: Hop, hs: HopState, plan: { edits: number; files: Array<{ file: string; edits: number }>; planFile: string | null; digest: string | null }, a0: number): Promise<void> {
    const o = this.o;
    const question = `Apply ${plural(plan.edits, 'edit')} in ${plural(plan.files.length, 'file')} for hop ${h.index} (${h.from} to ${h.to})? Nothing else will change.`;
    let yes = o.yes;
    if (!yes) {
      if (o.noInput || !this.p.prompt.interactive) {
        this.persist('apply', h.index, 'skipped');
        throw new Pause('no-terminal', `There is no terminal to answer "${question}" and --yes was not given, so nothing was written.`, 'apply');
      }
      yes = await this.p.prompt.confirm(`${question} [y/N]`);
      this.screen.push({ k: 'prompt', text: question, answer: yes ? 'y' : 'n' });
      if (!yes) {
        this.persist('apply', h.index, 'skipped');
        throw new Pause('declined', `You answered no at hop ${h.index}, so nothing was written.`, 'apply');
      }
    } else {
      this.screen.push({ k: 'prompt', text: question, answer: 'y' });
    }
    if (o.expectDigest !== undefined && !(plan.digest ?? '').startsWith(o.expectDigest)) {
      throw new UpgradeRefusal('NX-E505', 'The plan NEXUS made is not the plan that was approved (--expect-digest).', 'Read the new plan file, then run again with its digest.', { exitCode: 2, stage: 'apply' });
    }
    const planAbs = plan.planFile as string;
    let rep;
    try {
      rep = await this.p.applyPlan(this.dir, planAbs);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const code = /git HEAD is/.test(m) ? 'NX-E503' : /changed since the plan/.test(m) ? 'NX-E504' : /differ from the plan/.test(m) ? 'NX-E505' : /uncommitted|working tree/.test(m) ? 'NX-E204' : 'NX-E512';
      throw new UpgradeRefusal(code, cap(m.replace(/^Refusing to apply: /, ''), 160), 'Run this again: NEXUS makes a new plan.', { exitCode: 2, stage: 'apply' });
    }
    if (rep.rolledBack || rep.errors.length > 0) {
      this.rolledBack = true;
      const notRestored = rep.errors.some((x) => /COULD NOT RESTORE/.test(x.message));
      this.addStage('apply', 'FAIL', notRestored ? 'A write failed and NEXUS could not put some files back.' : 'A write failed its check. Every file was restored.', { hop: h.index, started: a0 });
      this.markHop(h, 'failed', 'apply');
      this.setGate('changes', 'red', 'A write failed its check.', notRestored ? 'NX-E605' : 'NX-E603');
      this.persist('apply', h.index, 'fail');
      throw new UpgradeRefusal(notRestored ? 'NX-E605' : 'NX-E603', undefined, undefined, { exitCode: 2, stage: 'apply' });
    }
    const changedFiles = rep.changed.map((x) => toPosix(x.file));
    if (changedFiles.length > 0 && !o.commit) this.filesLeftDirty = true;
    const planBody = parsePlan(this.p.fs.readText(planAbs) ?? '');
    hs.files = planBody.files.map((f) => ({ file: f.file, afterSha256: f.afterSha256 }));
    let sha: string | null = null;
    if (o.commit) {
      const message = `${o.ticket ? o.ticket + ': ' : ''}nexus: node ${h.from} to ${h.to} (hop ${h.index} of ${this.hops.length}): ${h.recipes.join(' ')}`;
      try { sha = this.p.git.commit(this.dir, changedFiles, message); } catch (e) {
        this.filesLeftDirty = true;
        throw new UpgradeRefusal('NX-E900', `The commit failed: ${cleanText(e instanceof Error ? e.message : String(e), 120)}`, 'git status   (then commit the written files yourself)', { exitCode: 2, stage: 'apply' });
      }
      hs.commit = sha;
    }
    // idempotence: the same recipes must now find nothing to do
    const again = await this.p.runRecipes(this.dir, h.recipes, { write: false, check: true });
    if (again.totalEdits > 0) {
      throw new UpgradeRefusal('NX-E900', `NEXUS ran the recipes again and still found ${plural(again.totalEdits, 'edit')} to make.`, undefined, { exitCode: 2, stage: 'apply' });
    }
    if (rep.rollbackManifest) hs.rollbackManifest = rep.rollbackManifest;
    this.markHop(h, 'applied', 'apply');
    this.setGate('changes', 'green', `${plural(rep.totalEdits, 'edit')} written and checked.`);
    this.addStage('apply', 'OK', `${plural(rep.totalEdits, 'edit')} written and checked. ${sha ? `Commit ${sha.slice(0, 7)}.` : 'Not committed (no --commit).'}`, { hop: h.index, started: a0, calls: [`nexus apply . --plan ${this.nat(`03-recipes/hop-${h.index}.plan.json`)}`] });
    this.cmd(`nexus apply . --plan ${this.nat(`03-recipes/hop-${h.index}.plan.json`)}`, 0, '', `hop ${h.index}: ${rep.totalEdits} edits`);
  }

  // ------------------------------------------------------------------------------------------------ stage 7

  private async verifyHop(h: Hop, hs: HopState): Promise<void> {
    const o = this.o;
    this.stageNow = 'verify';
    const t0 = this.now();
    const last = h.index === this.hops.length;
    const c = this.carryHop(h.index);
    const outRel = `07-validate-node24/hop-${h.index}-node${h.to}`;
    const calls: string[] = [];
    let outcome: TestOutcome = 'not-run';
    let tests: TestRun | null = null;
    let comparison: Comparison | null = null;
    let status: Word = 'NOT RUN';
    let detail = '';

    const notRun = (why: string, reason: string, gateCode: string, provider: ProviderKind = 'none'): void => {
      tests = { node: h.to, provider, stages: (['install', 'lint', 'test', 'build'] as const).map((stage) => ({ stage, status: 'not-run' as const, reason })) };
      detail = why;
      this.setGate('target-tests', 'amber', why, gateCode);
    };

    const lockOk = this.p.project.exists(path.join(this.dir, 'package-lock.json'));
    if (!o.execute) notRun('Tests run only with --execute.', 'execute not requested', 'NX-W703');
    else if (!lockOk) {
      if (this.p.project.exists(path.join(this.dir, 'yarn.lock')) || this.p.project.exists(path.join(this.dir, 'pnpm-lock.yaml'))) notRun('This is a yarn or pnpm project: tests are run with npm ci only (NX-W402).', 'yarn or pnpm project', 'NX-W402');
      else throw new UpgradeRefusal('NX-E401', undefined, undefined, { exitCode: 2, stage: 'verify' });
    } else {
      const prov = this.resolveProvider(h.to);
      if (prov.kind === 'none') notRun(`No runtime for Node ${h.to} (docker or --node-bin ${h.to}=<path>). The hop was not tested${last ? '' : ' on its own end version'} (NX-W702).`, 'no runtime provider available', 'NX-W702');
      else {
        this.provider = prov.kind;
        this.progress(`Running the tests on Node ${h.to} (${prov.kind}). This can take minutes. Logs: ${this.nat(outRel)}`);
        const report = this.p.validate(this.dir, { node: h.to, provider: prov.kind, nodeBin: prov.nodeBin, execute: true, allowScripts: o.allowScripts, out: this.ev.abs(outRel), isolate: true, tempRoot: this.wsTempRoot });
        this.trackLogs(report);
        tests = this.testRun(report, prov.kind);
        outcome = this.outcomeOf(report.stages);
        comparison = this.compare(report.stages);
        tests.comparison = comparison;
        calls.push(`nexus validate . --node ${h.to} --provider ${prov.kind} --execute`);
        this.cmd(calls[0]!, outcome === 'failed' ? 1 : 0, outRel, `hop ${h.index} verify on Node ${h.to}`);
        if (outcome === 'failed') {
          const failed = report.stages.find((s) => s.status === 'failed')!;
          const log = this.nat(`${outRel}/${failed.stage}.log`);
          const passedBefore = this.baselineOutcome === 'passed';
          const kind = failed.stage === 'install' ? this.installKind(failed.logFile) : 'other';
          this.nativeFailed = kind === 'native';
          this.lockfileFailed = kind === 'lockfile';
          this.lastVerify = { node: h.to, hop: h.index, outcome, tests, comparison };
          c.verify = { outcome, tests };
          const open = this.openOnHop(h);
          const code = kind === 'native' ? 'NX-E406' : kind === 'lockfile' ? 'NX-E409' : failed.stage === 'install' ? 'NX-E706' : 'NX-E702';
          const detail = kind === 'native'
            ? `Install failed on Node ${h.to} (${prov.kind}): a native module did not build, exit ${failed.exitCode ?? '?'}.`
            : kind === 'lockfile'
              ? `Install failed on Node ${h.to} (${prov.kind}): the lockfile does not match package.json, exit ${failed.exitCode ?? '?'}.`
              : failed.stage === 'install'
                ? `Install failed on Node ${h.to} (${prov.kind}): npm ci, exit ${failed.exitCode ?? '?'}.`
                : `Tests FAILED on Node ${h.to} (${prov.kind}), ${failed.stage}, exit ${failed.exitCode ?? '?'}.${passedBefore ? ` They passed on Node ${this.from}.` : ''}`;
          this.addStage('verify', 'FAIL', `${detail} Log: ${log}`, { hop: h.index, started: t0, calls, artifacts: report.stages.filter((s) => s.logFile).map((s) => this.evidenceRel(s.logFile as string)) });
          this.setGate('target-tests', 'red', kind === 'lockfile' ? `The lockfile does not match package.json on Node ${h.to}.` : `Tests failed on Node ${h.to}.`, code);
          this.markHop(h, 'failed', 'verify');
          this.persist('verify', h.index, 'fail');
          this.lastErrorDetail = open;
          const next = kind === 'native'
            ? `Ask whether the bank registry has the native module built for Node ${h.to}.`
            : kind === 'lockfile'
              ? 'Regenerate the lockfile with your own npm and commit it. NEXUS does not edit lockfiles.'
              : (open ? `Open ${open.split(' ')[0]} and look for the cause, commit, then run this again.` : `Open ${log} and look for the cause, commit, then run this again.`);
          throw new UpgradeRefusal(code, detail, next, { exitCode: 1, stage: 'verify' });
        }
        if (outcome === 'passed') {
          status = 'OK';
          detail = `Tests passed on Node ${h.to} (${prov.kind}), ${this.seconds(report.stages)} s.${last && this.baselineOutcome === 'passed' && comparison === 'same' ? ` Same result as the Node ${this.from} baseline.` : ''}`;
          this.setGate('target-tests', 'green', `Tests passed on Node ${h.to}.`);
        } else {
          detail = `Tests were not run on Node ${h.to} (${report.stages.find((s) => s.status === 'not-run' && s.stage !== 'lint' && s.stage !== 'build')?.reason ?? 'not run'}).`;
          this.setGate('target-tests', 'amber', detail, 'NX-W703');
        }
      }
    }
    // re-detect on the edited tree: findings that are left are the open items of the hop
    this.detectLatest = await this.p.detect(this.dir);
    c.verify = { outcome, tests };
    this.lastVerify = { node: h.to, hop: h.index, outcome, tests, comparison };
    this.verifiedNow.add(h.index);
    if (outcome === 'passed') { this.markHop(h, 'verified', 'verify'); }
    else { this.markHop(h, 'applied', 'verify'); }
    if (status === 'NOT RUN') this.addStage('verify', 'NOT RUN', detail, { hop: h.index, started: t0, calls });
    else this.addStage('verify', status, detail, { hop: h.index, started: t0, calls, artifacts: [outRel] });
    this.persist('verify', h.index);
    this.stopIfUntil('verify');
  }

  /** Compare each stage with the baseline: newly failing is the one red result. */
  private compare(target: StageResult[]): Comparison {
    const base = this.baselineRun;
    if (!base || this.baselineOutcome === 'not-run') return 'not-comparable';
    let newlyFailing = false; let newlyPassing = false; let bothFailed = false; let compared = false;
    for (const t of target) {
      const b = base.stages.find((s) => s.stage === t.stage);
      if (!b || b.status === 'not-run' || t.status === 'not-run') continue;
      compared = true;
      if (b.status === 'passed' && t.status === 'failed') newlyFailing = true;
      else if (b.status === 'failed' && t.status === 'passed') newlyPassing = true;
      else if (b.status === 'failed' && t.status === 'failed') bothFailed = true;
    }
    if (newlyFailing) return 'newly-failing';
    if (!compared || bothFailed) return 'not-comparable';
    return newlyPassing ? 'newly-passing' : 'same';
  }

  /** "src/jobs/run.js:31 NX-R037" for the first finding of a rule that starts on this hop. Names and numbers only. */
  private openOnHop(h: Hop): string {
    const f = (this.detectLatest?.findings ?? []).find((x) => h.detectRules.includes(x.ruleId));
    return f ? `${toPosix(f.file)}:${f.line} ${f.ruleId}` : '';
  }

  // ---------------------------------------------------------------------------------------------- stage 7b

  private async runtimeStep(): Promise<void> {
    const o = this.o;
    const lastHop = this.hops[this.hops.length - 1]!;
    const lastCarry = this.carryHop(lastHop.index);
    this.stageNow = 'verify';
    if (!o.bumpRuntime || lastCarry.verify?.outcome !== 'passed') return;
    const t0 = this.now();
    const preview = await this.p.bumpRuntime(this.dir, { write: false, ...(o.pin ? { pin: o.pin } : {}) });
    const safe = preview.totalEdits;
    const review = preview.sites.filter((s) => s.action === 'left-unchanged').length;
    if (safe === 0) {
      this.addStage('apply', 'SKIPPED', `Nothing to move${review > 0 ? `: ${plural(review, 'declaration')} left for review` : ''}.`, { hop: lastHop.index, label: '7b', title: 'Runtime', started: t0 });
      return;
    }
    const question = `Move ${plural(safe, 'runtime declaration')} in ${plural(preview.changed.length, 'file')} to Node 24? ${review > 0 ? `${plural(review, 'site')} stay for review. ` : ''}Nothing else will change.`;
    let yes = o.yes;
    if (!yes) {
      if (o.noInput || !this.p.prompt.interactive) {
        this.addStage('apply', 'SKIPPED', 'No terminal to answer the question: runtime declarations were not moved.', { hop: lastHop.index, label: '7b', title: 'Runtime', started: t0 });
        return;
      }
      yes = await this.p.prompt.confirm(`${question} [y/N]`);
    }
    this.screen.push({ k: 'prompt', text: question, answer: yes ? 'y' : 'n' });
    if (!yes) {
      this.addStage('apply', 'SKIPPED', 'Declined: runtime declarations were not moved.', { hop: lastHop.index, label: '7b', title: 'Runtime', started: t0 });
      return;
    }
    const rep = await this.p.bumpRuntime(this.dir, { write: true, ...(o.pin ? { pin: o.pin } : {}) });
    if (rep.rolledBack || rep.errors.length > 0) {
      this.rolledBack = true;
      this.addStage('apply', 'FAIL', 'A write failed its check. Every file was restored.', { hop: lastHop.index, label: '7b', title: 'Runtime', started: t0 });
      throw new UpgradeRefusal('NX-E603', undefined, undefined, { exitCode: 2, stage: 'apply' });
    }
    const sha = this.p.git.commit(this.dir, rep.changed.map((x) => toPosix(x.file)), `${o.ticket ? o.ticket + ': ' : ''}nexus: node runtime declarations to 24`);
    this.runtimeMoved = rep.totalEdits;
    this.runtimeCommit = sha;
    this.addStage('apply', 'OK', `${plural(rep.totalEdits, 'declaration')} moved to 24 (${rep.changed.map((x) => path.basename(x.file)).join(', ')}). Commit ${sha.slice(0, 7)}.`, { hop: lastHop.index, label: '7b', title: 'Runtime', started: t0 });
    this.cmd('nexus bump-runtime . --write', 0, '', `${rep.totalEdits} declarations`);
    const st = this.state!;
    st.git.lastHead = sha;
    this.persist('apply', lastHop.index);
  }

  // ---------------------------------------------------------------------------------------------- stage 8 + finish

  private async finishRun(): Promise<void> {
    if (this.firstOpenHop() === null && this.analysed()) {
      // the last look at the project: after the last hop and after the runtime declarations moved
      if (this.runtimeMoved > 0 || this.detectLatest === null) this.detectLatest = await this.p.detect(this.dir);
      if (this.detectLatest) this.ev.writeJson('08-evidence-summary/detect-final.json', this.detectLatest);
      if (this.sbomBefore) { try { const after = this.p.sbom(this.dir); this.ev.writeJson('08-evidence-summary/sbom-after.json', after.doc, 'sbom'); } catch { /* no lockfile */ } }
      this.persist('evidence');
      try { this.runtimeReport = await this.p.bumpRuntime(this.dir, { write: false }); } catch { this.runtimeReport = null; }
    }
    this.end = { status: this.firstOpenHop() === null ? 'complete' : 'hop-complete' };
  }

  /** Early refusal before the run could start (a bad flag). Nothing was read or written. */
  private finishEarly(e: UpgradeRefusal): EngineOutput {
    this.end = { status: 'refused', refusal: e };
    this.o = {
      project: this.args.project ?? '.', apply: false, execute: false, yes: false, noInput: false, provider: 'auto', nodeBins: {}, allowScripts: false,
      pathMode: 'stepwise', hops: 1, commit: false, bumpRuntime: false, check: false, strict: false, until: 'evidence', acceptDep: [], restart: false,
      format: this.args.json === true || this.args.format === 'json' ? 'json' : 'text', verbose: false, accessible: this.args.accessible === true,
      ascii: this.args.ascii === true, color: 'never', probes: true,
    };
    this.projectDir = path.resolve(this.args.project ?? '.');
    this.serviceName = path.basename(this.projectDir);
    return this.finish();
  }

  private finish(): EngineOutput {
    const end = this.end;
    const refusal = end.refusal;
    const o = this.o;

    // facts for the verdict
    const finalDeps = this.deps24 ?? this.deps;
    const runtime = this.runtimeStatus();
    const open = this.analysed() ? collectOpenItems({
      detect: this.detectLatest, leftSites: this.leftSites(), certs: this.certs, deps24: this.deps24, runtime, accepted: this.acceptedDeps(), runtimeNote: `Node ${this.from ?? 'older than 24'}`,
    }) : [];
    const counts = countOpen(open);
    this.setGate('open-items', counts.mustFix > 0 ? 'red' : open.length > 0 ? 'amber' : 'green', open.length === 0 ? 'Nothing needs a person.' : `${plural(open.length, 'item')} need a person (${counts.mustFix} must-fix).`);
    const reached = this.reachedTarget();
    const verdictApplies = this.analysed() && (end.status === 'complete' || end.status === 'blocked' || (end.status === 'error' && this.rolledBack));
    const lastTarget = this.lastVerifyFacts();
    const input: VerdictInput = {
      reachedTarget: reached && end.status === 'complete', rolledBack: this.rolledBack,
      baseline: this.baselineOutcome, baselineFailureAccepted: this.baselineAccepted,
      targetTests: lastTarget?.outcome ?? 'not-run', comparison: lastTarget?.comparison ?? null,
      intermediateNotRun: this.intermediateNotRun(),
      deps: {
        engineBlocked: this.engineBlocked, blockers: this.compatBlockers, nativeFailed: this.nativeFailed, lockfileMismatch: this.lockfileFailed,
        replaceOrUpgrade: counts.dependency,
        accepted: this.acceptedDeps().length, notProven: this.lockfile !== 'ok',
      },
      open: counts,
      detect: { verdict: this.detectLatest?.verdict ?? 'INCONCLUSIVE', complete: this.detectLatest?.complete ?? false, filesScanned: this.detectLatest?.filesScanned ?? 0 },
      fromNode: this.from, targetNode: TARGET_MAJOR,
    };
    const verdict = verdictApplies ? decideUpgradeVerdict(input) : null;

    // exit code
    let exitCode: 0 | 1 | 2;
    switch (end.status) {
      case 'refused': case 'error': exitCode = 2; break;
      case 'blocked': exitCode = 1; break;
      case 'complete': exitCode = verdict?.verdict === 'RED' ? 1 : verdict?.verdict === 'AMBER' && o.strict ? 1 : 0; break;
      case 'planned': exitCode = o.check && this.editsPendingPreview > 0 ? 1 : 0; break;
      default: exitCode = 0;
    }

    // errors + next
    const errors: UpgradeEnvelope['errors'] = [];
    let next: { hint: string; command: string | null };
    if (refusal) {
      const entry = this.lookup(refusal.code);
      errors.push({
        code: refusal.code as `NX-${string}`, title: entry.title, why: entry.why, fix: refusal.next ?? entry.fix,
        file: null, line: null, exitCode: refusal.exitCode,
      });
      next = { hint: refusal.next ?? entry.fix, command: null };
    } else next = this.nextHint(end.status, verdict, open);
    if (end.status === 'complete' && verdict?.verdict === 'AMBER' && counts.runtime > 0 && !this.o.bumpRuntime) next = { hint: 'nexus bump-runtime . --write', command: 'nexus bump-runtime . --write' };

    this.lastNext = next;
    this.buildScreen(end, verdict, exitCode, open, next, errors);
    this.screenOut = this.screenOut.filter((it, i, a) => !(it.k === 'blank' && (i === 0 || a[i - 1]!.k === 'blank')));
    // NEXUS_ACCESSIBLE=1 and TERM=dumb give the same plain layout as --accessible (UX 06 section 3).
    const accessible = o.accessible === true || this.p.env.NEXUS_ACCESSIBLE === '1' || this.p.env.TERM === 'dumb';
    const text = renderScreen(this.screenOut, { accessible, ascii: o.ascii === true, color: useColor({ color: o.color ?? 'never', isTTY: this.p.stdoutIsTTY, env: this.p.env, accessible }) });

    const envelope = this.buildEnvelope(end.status, exitCode, verdict, open, errors, next, finalDeps);
    this.writeSummary(envelope);
    return { envelope, text, filesScanned: this.filesScanned, edits: envelope.changes.edits };
  }

  private lastNext: { hint: string; command: string | null } = { hint: '', command: null };
  private screenOut: ScreenItem[] = [];

  private analysed(): boolean { return this.from !== null && this.state !== null; }
  private leftSites(): LeftSite[] {
    const seen = new Set<string>();
    const out: LeftSite[] = [];
    for (const c of this.carry.hops) for (const s of c.sites) { const k = `${s.recipe}|${s.file}|${s.line}|${s.reason}`; if (!seen.has(k)) { seen.add(k); out.push(s); } }
    return out;
  }
  private runtimeStatus(): Awaited<ReturnType<UpgradePorts['bumpRuntime']>> | null { return this.runtimeReport; }

  private reachedTarget(): boolean {
    return this.state !== null && this.state.hops.length > 0 && this.state.hops.every((h) => h.status === 'verified' || (h.status === 'applied' && h.stage === 'verify'));
  }
  private intermediateNotRun(): boolean {
    return (this.state?.hops ?? []).slice(0, -1).some((h) => h.status === 'applied' && h.stage === 'verify');
  }
  private lastVerifyFacts(): VerifyFacts | null {
    if (this.lastVerify && this.lastVerify.outcome === 'failed') return this.lastVerify;
    const hops = this.state?.hops ?? [];
    const lastIdx = hops.length;
    const c = this.carry.hops.find((x) => x.index === lastIdx);
    if (c?.verify) return { node: hops[lastIdx - 1]!.to, hop: lastIdx, outcome: c.verify.outcome, tests: c.verify.tests, comparison: c.verify.tests?.comparison ?? null };
    return this.lastVerify;
  }

  // ---- screen (end blocks) -----------------------------------------------------------------------------------

  private commandLine(o2: { apply: boolean; execute: boolean; commit: boolean; hops?: 'all' | number; bump: boolean }): string {
    const o = this.o;
    const parts = ['nexus upgrade'];
    if (o.project !== '.') parts.push(`--project "${o.project}"`);
    if (this.fromSource === 'operator' && this.from !== null) parts.push(`--from ${this.from}`);
    if (o.out) parts.push(`--out "${o.out}"`);
    if (o.ticket) parts.push(`--ticket ${o.ticket}`);
    if (o.provider !== 'auto') parts.push(`--provider ${o.provider}`);
    for (const [k, v] of Object.entries(o.nodeBins)) parts.push(`--node-bin ${k}="${v}"`);
    if (o.allowScripts) parts.push('--allow-scripts');
    if (o.pathMode === 'jump') parts.push('--path jump');
    for (const n of o.acceptDep) parts.push(`--accept-dep ${n}`);
    if (o2.apply) parts.push('--apply');
    if (o2.execute) parts.push('--execute');
    if (o2.commit) parts.push('--commit');
    if (o2.hops !== undefined && o2.hops !== 1) parts.push(`--hops ${o2.hops}`);
    if (o2.bump) parts.push('--bump-runtime');
    if (o.pin && o2.bump) parts.push(`--pin ${o.pin}`);
    return parts.join(' ');
  }

  private nextHint(status: UpgradeEnvelope['status'], verdict: { verdict: string } | null, open: OpenItem[]): { hint: string; command: string | null } {
    const o = this.o;
    const stop = this.end.pause;
    const mk = (hint: string, command: string | null = null): { hint: string; command: string | null } => ({ hint, command });
    if (status === 'planned') {
      if (stop?.kind === 'until' && stop.stage !== 'dry-run' && this.dirtyWarn) return mk(this.lookup('NX-W204').fix);
      const cmd = this.commandLine({ apply: true, execute: true, commit: true, hops: this.hops.length > 1 ? 'all' : 1, bump: true });
      return mk(cmd, cmd);
    }
    if (status === 'paused') {
      const cmd = this.commandLine({ apply: true, execute: o.execute, commit: o.commit, hops: o.hops, bump: o.bumpRuntime });
      return mk(`run the command again in a terminal and answer y: ${cmd}`, cmd);
    }
    if (status === 'hop-complete') {
      const cmd = this.commandLine({ apply: o.apply, execute: o.execute, commit: o.commit, hops: o.hops, bump: o.bumpRuntime });
      const idx = this.firstOpenHop()?.index ?? this.hops.length;
      return mk(o.commit ? `run the same command again: it resumes at hop ${idx} of ${this.hops.length}.` : `review git diff and commit, then run the same command: it resumes at hop ${idx} of ${this.hops.length}.`, cmd);
    }
    if (status === 'complete') {
      if (this.nothingToDo) return mk('nothing to do.');
      return mk(this.p.renderReport ? 'give service-report.html to a reviewer; NEXUS never pushes.' : 'give upgrade/summary.json (and the evidence folder) to a reviewer; NEXUS never pushes.');
    }
    return mk('run nexus upgrade --help');
  }

  private nothingToDo = false;

  private buildScreen(end: { status: UpgradeEnvelope['status']; refusal?: UpgradeRefusal; pause?: Pause }, verdict: { verdict: 'GREEN' | 'AMBER' | 'RED'; rule: string | null; reason: string } | null, exitCode: number, open: OpenItem[], next: { hint: string; command: string | null }, errors: UpgradeEnvelope['errors']): void {
    const o = this.o;
    const items: ScreenItem[] = [];
    const from = this.from;
    const dry = !o.apply && (end.status === 'planned');
    items.push({ k: 'title', text: from !== null ? `NEXUS upgrade: ${this.serviceName}, Node ${from} to ${TARGET_MAJOR}` : `NEXUS upgrade${this.serviceName && this.analysedName() ? ': ' + this.serviceName : ''}`, ...(dry || (!o.apply && from !== null && end.status !== 'complete') ? { right: '(dry run)' } : {}) });
    if (this.hops.length > 0 && !this.resuming) {
      const thisRun = o.apply ? (o.hops === 'all' ? `This run: all ${this.hops.length} hops.` : o.hops === 1 ? `This run: hop 1 (${this.hops[0]!.from} to ${this.hops[0]!.to}).` : `This run: up to ${o.hops} hops.`) : `Hop 1 is planned now; the edits of later hops are only previewed.`;
      items.push({ k: 'para', text: `Path: ${plural(this.hops.length, 'hop')} (${describeHops(this.hops)}). ${this.hops.length === 1 && !o.apply ? 'It is planned now.' : thisRun}` });
    }
    items.push({ k: 'blank' });
    items.push(...this.screen.filter((s, idx, arr) => !(s.k === 'blank' && (idx === 0 || arr[idx - 1]!.k === 'blank'))));
    items.push({ k: 'blank' });

    const changedText = this.changeSentence();
    const r = end.refusal;
    if (r) {
      const entry = this.lookup(r.code);
      const stageShown = this.screen.some((s) => s.k === 'stage' && s.status === 'FAIL');
      if (r.stage && !stageShown && r.exitCode === 2) {
        const stageName = r.stage as StageName;
        items.splice(items.length - 1, 0, { k: 'stage', label: STAGE_NUMBER[stageName] ?? '1 of 8', name: STAGE_TITLE[stageName] ?? 'Understand', status: 'FAIL', detail: sentence(r.detail ?? entry.title) });
      }
      const showWhyDetail = !(r.stage && r.exitCode === 2) ;
      if (r.exitCode === 1) {
        const at = this.blockedAt(r);
        items.push({ k: 'para', text: `Result: BLOCKED at ${at}. ${changedText} (exit code 1, ${r.code})` });
        items.push({ k: 'para', text: `Why: ${entry.why}` });
        if (this.lastErrorDetail) items.push({ k: 'para', text: `Open on this hop: ${this.lastErrorDetail}` });
        if (this.hopsDone() > 0) items.push({ k: 'para', text: `Progress is saved. ${plural(this.hopsDone(), 'hop')} done and need no repeat.` });
      } else {
        items.push({ k: 'para', text: `Result: REFUSED. ${changedText} (exit code 2, ${r.code})` });
        items.push({ k: 'para', text: `Why: ${showWhyDetail ? sentence(r.detail ?? entry.why) : entry.why}` });
      }
      items.push({ k: 'next', text: next.hint });
      this.screenOut = items;
      return;
    }
    if (end.status === 'planned') {
      const stopped = end.pause?.kind === 'until' && end.pause.stage !== 'dry-run';
      if (stopped) items.push({ k: 'para', text: `Result: STOPPED after ${end.pause!.stage}, as asked. ${changedText}` });
      else {
        items.push({ k: 'para', text: `Result: DRY RUN. ${changedText} ${this.planFiles.length ? 'The plan is in' : ''}`.trim() });
        if (this.planFiles[0]) items.push({ k: 'line', text: nativePath(toPosix(this.planFiles[0]), this.p.platform) });
        const acc = this.capNote();
        if (acc) items.push({ k: 'para', text: acc });
      }
      items.push({ k: 'next', text: next.hint });
    } else if (end.status === 'paused') {
      items.push({ k: 'para', text: `Result: PAUSED. ${changedText}` });
      items.push({ k: 'para', text: `Why: ${end.pause!.detail}` });
      items.push({ k: 'next', text: next.hint });
    } else if (end.status === 'hop-complete') {
      const stoppedAsked = end.pause?.kind === 'until';
      const done = this.hopsDone();
      items.push({ k: 'para', text: `Result: ${stoppedAsked ? `STOPPED after ${end.pause!.stage}, as asked` : 'HOP DONE'}. ${plural(done, 'hop')} of ${this.hops.length} done. Progress is saved.` });
      items.push({ k: 'next', text: next.hint });
    } else if (end.status === 'complete' && this.nothingToDo) {
      items.push({ k: 'para', text: 'Result: NOTHING TO DO. Every declared Node version is already 24.' });
      items.push({ k: 'next', text: next.hint });
    } else {
      this.completeBlock(items, verdict, open, next);
    }
    this.screenOut = items;
    void errors; void exitCode;
  }

  private analysedName(): boolean { return this.serviceName !== '' && this.projectDir !== ''; }
  private capNote(): string {
    const reasons: string[] = [];
    if (this.acceptedDeps().length > 0) reasons.push('a dependency was accepted');
    if (this.baselineAccepted) reasons.push('a baseline failure was accepted');
    return reasons.length ? `Verdict cannot be GREEN: ${reasons.join(' and ')}.` : '';
  }
  private hopsDone(): number { return (this.state?.hops ?? []).filter((h) => h.status === 'verified' || (h.status === 'applied' && h.stage === 'verify')).length; }
  private changedAnything(): boolean { return this.state !== null && (this.state.hops.some((h) => h.commit !== null) || this.carry.hops.some((c) => c.edits > 0 && (this.state?.hops[c.index - 1]?.status === 'applied' || this.state?.hops[c.index - 1]?.status === 'verified')) || this.runtimeMoved > 0); }

  /** What the closing line may claim. A verify failure leaves the edits on disk; that line must not say nothing changed. */
  private changeSentence(): string {
    if (this.filesLeftDirty) return 'The edits are still in the working tree and were not committed.';
    if (this.rolledBack) return 'The written files were put back.';
    if (!this.changedAnything()) return 'Nothing was changed.';
    return 'Earlier hops of this run were kept (see the commits).';
  }

  /**
   * A thrown Error whose text is already a catalogue code (for example NX-W112 from validate) stays that code.
   * NX-E900 is only for a failure that matches no catalogue entry.
   */
  private refusalFromThrown(e: unknown): UpgradeRefusal {
    const message = e instanceof Error ? e.message : String(e);
    const prefixed = /^(NX-[EWI]\d{3}):\s*([^\n]*)/.exec(message.trim());
    const fromPrefix = prefixed && prefixed[1] !== 'NX-E900' ? entryFor(prefixed[1]) : undefined;
    const fromMatch = fromPrefix ? undefined : describe(message);
    const entry = fromPrefix ?? (fromMatch && fromMatch.code !== 'NX-E900' ? fromMatch : undefined);
    if (!entry) {
      return new UpgradeRefusal('NX-E900', `An unexpected problem stopped NEXUS: ${cleanText(message, 160)}`, undefined, { exitCode: 2, stage: this.stageNow ?? undefined });
    }
    const detail = cleanText((prefixed && prefixed[1] === entry.code ? prefixed[2] : message) ?? message, 200);
    const exitCode: 1 | 2 = entry.exit === 1 ? 1 : 2;
    return new UpgradeRefusal(entry.code, detail, undefined, { exitCode, stage: this.stageNow ?? undefined });
  }

  /** What an install log actually says. A native package in the tree is not evidence that the build failed. */
  private installKind(logFile: string | undefined): 'native' | 'lockfile' | 'other' {
    const text = (logFile ? this.p.fs.readText(logFile) : null) ?? '';
    const head = text.slice(0, 12000);
    if (/does not satisfy|package-lock\.json or npm-shrinkwrap\.json are in sync|Invalid: lock file|Missing: .+ from lock file/i.test(head)) return 'lockfile';
    if (/node-gyp|node-pre-gyp|prebuild-install|gyp ERR!|Could not find any Python/i.test(head)) return 'native';
    return 'other';
  }
  private blockedAt(r: UpgradeRefusal): string {
    if (r.stage === 'baseline') return 'the baseline';
    const cur = this.state?.hops.find((h) => h.status === 'failed');
    if (!cur) return 'the start';
    const h = this.hops[cur.index - 1]!;
    return r.stage === 'verify' ? `hop ${h.index} of ${this.hops.length}, verify (${h.from} to ${h.to})` : `hop ${h.index} (${h.from} to ${h.to})`;
  }

  private completeBlock(items: ScreenItem[], verdict: { verdict: 'GREEN' | 'AMBER' | 'RED'; rule: string | null; reason: string } | null, open: OpenItem[], next: { hint: string; command: string | null }): void {
    const v = verdict ?? { verdict: 'RED' as const, rule: 'R4', reason: 'The run stopped before the end.' };
    const counts = countOpen(open);
    const edits = this.carry.hops.reduce((n, c) => n + c.edits, 0);
    const files = new Set(this.carry.hops.flatMap((c) => c.files.map((f) => f.file))).size;
    const commits = [...(this.state?.hops ?? []).map((h) => h.commit), this.runtimeCommit].filter((c): c is string => c !== null && c !== undefined);
    items.push({ k: 'rule' });
    items.push({ k: 'head', prefix: ` ${this.serviceName}: `, verdict: v.verdict, tail: `   Node ${this.from} to ${TARGET_MAJOR}, ${this.hopsDone()} of ${this.hops.length} hops done` });
    items.push({ k: 'line', text: ` ${v.rule ? `Rule ${v.rule}: ` : ''}${v.reason}` });
    items.push({ k: 'rule' });
    const changed = edits === 0 && this.runtimeMoved === 0 ? 'No edits were needed' : `${plural(edits, 'edit')} in ${plural(files, 'file')}${this.runtimeMoved ? `, ${plural(this.runtimeMoved, 'runtime declaration')}` : ''}`;
    items.push({ k: 'row', label: 'Changed', value: `${changed} (${plural(commits.length, 'commit')}${commits.length ? ': ' + commits.map((c) => c.slice(0, 7)).join(', ') : ''})` });
    items.push({ k: 'row', label: 'Needs you', value: `${plural(open.length, 'item')} (${counts.mustFix} must-fix). List: ${this.p.renderReport ? 'service-report.html, section 2' : 'upgrade/summary.json (openItems)'}` });
    const word = (o: TestOutcome | undefined): string => (o === 'passed' ? 'PASSED' : o === 'failed' ? 'FAILED' : 'NOT RUN');
    const lv = this.lastVerifyFacts();
    const cmpText = lv?.comparison === 'same' ? ' (same result)' : lv?.comparison === 'newly-failing' ? ' (NEWLY-FAILING)' : lv?.comparison === 'newly-passing' ? ' (NEWLY-PASSING)' : lv?.comparison === 'not-comparable' ? ' (not comparable)' : '';
    items.push({ k: 'row', label: 'Tests', value: `Node ${this.from} baseline ${word(this.baselineOutcome)}   Node ${TARGET_MAJOR} ${word(lv?.outcome)}${cmpText}` });
    const d = this.deps24 ?? this.deps;
    items.push({ k: 'row', label: 'Deps', value: `${this.engineBlocked + this.compatBlockers} blocked, ${this.acceptedDeps().length} accepted, ${d?.nativeHints.length ?? 0} native modules${counts.dependency ? `, ${counts.dependency} need a decision` : ''}` });
    items.push({ k: 'row', label: 'Certs', value: `${this.certs?.certificates.length ?? 0} checked, ${this.certs?.certificates.filter((c) => c.weak).length ?? 0} weak` });
    items.push({ k: 'row', label: 'Evidence', value: nativePath(toPosix(this.ev.root), this.p.platform) });
    items.push({ k: 'rule' });
    if (v.verdict === 'GREEN') items.push({ k: 'para', text: 'GREEN is not approval to deploy: it means NEXUS found nothing it can prove wrong.' });
    items.push({ k: 'next', text: next.hint });
  }

  // ---- envelope ---------------------------------------------------------------------------------------------------

  private buildEnvelope(status: UpgradeEnvelope['status'], exitCode: 0 | 1 | 2, verdict: { verdict: 'GREEN' | 'AMBER' | 'RED'; rule: string | null; reason: string } | null, open: OpenItem[], errors: UpgradeEnvelope['errors'], next: { hint: string; command: string | null }, deps: DepsReport | null): UpgradeEnvelope {
    const o = this.o;
    const st = this.state;
    const carryOf = (i: number): HopCarryData | undefined => this.carry.hops.find((c) => c.index === i);
    const commits = (st?.hops ?? []).filter((h) => h.commit).map((h) => ({ hop: h.index, sha: h.commit as string }));
    if (this.runtimeCommit) commits.push({ hop: this.hops.length, sha: this.runtimeCommit });
    const fileMap = new Map<string, number>();
    for (const c of this.carry.hops) for (const f of c.files) fileMap.set(f.file, (fileMap.get(f.file) ?? 0) + f.edits);
    const lastTests = this.lastVerifyFacts();
    const provider: ProviderKind = this.provider !== 'none' ? this.provider : (lastTests?.tests?.provider ?? this.baselineRun?.provider ?? 'none');
    const files = this.ev ? this.ev.files() : [];
    const compat = deps?.compat;
    const cur = this.firstOpenHop();
    const envelope: UpgradeEnvelope = {
      schema: 'nexus.upgrade/1', nexusVersion: this.p.nexusVersion, command: 'upgrade', exitCode, status,
      run: { id: st?.runId ?? this.runIdFresh, startedAt: this.started.toISOString(), finishedAt: this.p.clock.now().toISOString(), startedBy: 'omitted', ticket: st?.ticket ?? o.ticket ?? null },
      git: { startHead: st?.git.startHead ?? this.startHead, endHead: (this.ev && this.p.git.isRepo(this.dir) ? this.p.git.head(this.dir) : null) ?? this.startHead, branch: this.branch },
      verdict: verdict?.verdict ?? null, verdictRule: verdict?.rule ?? null, verdictReason: verdict?.reason ?? null,
      service: { name: this.serviceName, dir: toPosix(this.projectDir), project: toPosix(o.project ?? this.args.project ?? '.') },
      node: {
        from: this.from, fromSource: this.fromSource, to: TARGET_MAJOR,
        sources: (this.plan?.sources ?? []).map((s) => ({ file: toPosix(s.file), kind: s.kind, declared: cap(s.declared, 60), major: s.major })),
      },
      path: {
        mode: o.pathMode ?? 'stepwise', currentHop: cur ? cur.index : null,
        hops: this.hops.map((h) => ({ index: h.index, from: h.from, to: h.to, majors: h.majors, detectRules: h.detectRules, recipes: h.recipes, edits: carryOf(h.index)?.edits ?? 0, status: st?.hops[h.index - 1]?.status ?? 'pending' })),
      },
      mode: { apply: o.apply ?? false, execute: o.execute ?? false, provider, check: o.check ?? false, commit: o.commit ?? false, allowScripts: o.allowScripts ?? false, bumpRuntime: o.bumpRuntime ?? false },
      stages: this.stages,
      gates: [...this.gates.values()],
      changes: {
        edits: [...fileMap.values()].reduce((a, b) => a + b, 0),
        files: [...fileMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([file, edits]) => ({ file, edits })),
        commits, planDigest: [...this.carry.hops].reverse().find((c) => c.planDigest)?.planDigest ?? null, rolledBack: this.rolledBack,
      },
      openItems: open.map((i) => ({ ...i, code: i.code as `NX-${string}` | null })),
      dependencies: {
        lockfileVersion: deps?.lockfileVersion ?? null, partial: deps?.partial ?? false,
        engineBlocked: (deps?.incompatibleEngines ?? []).map((x) => ({ name: x.name, version: x.version, enginesNode: cap(x.enginesNode, 60) })),
        native: deps?.nativeHints ?? [], installScripts: deps?.installScripts.length ?? 0, accepted: this.acceptedDeps(),
        compat: {
          evaluated: compat?.evaluated ?? false, checkedOn: compat?.database?.checkedOn ?? null,
          staleness: compat?.evaluated ? (compat.database?.staleness ?? 'not-evaluated') : 'not-evaluated',
          counts: compat?.evaluated && compat.counts ? { blocker: compat.counts.blocker, replace: compat.counts.replace, upgrade: compat.counts.upgrade, verify: compat.counts.verify, 'unknown-package': compat.counts['unknown-package'], supported: compat.counts.supported } : null,
        },
      },
      acceptances: (st?.acceptances ?? []).map((a) => ({ kind: a.kind, subject: a.subject, reason: a.reason })),
      certs: { certificates: this.certs?.certificates.length ?? 0, weak: this.certs?.certificates.filter((c) => c.weak).length ?? 0, privateKeys: this.certs?.privateKeys.length ?? 0, cannotInspect: (this.certs?.cannotInspect.length ?? 0) + (this.certs?.errors.length ?? 0) },
      tests: { baseline: this.baselineRun ? { ...this.baselineRun } : null, target: lastTests?.tests ?? null },
      evidence: { dir: this.ev ? toPosix(this.ev.root) : '', manifestSha256: null, files: files.map((f) => ({ path: f.path, sha256: f.sha256 })) },
      errors, next,
    };
    return envelope;
  }

  /** Stage 8: manifest, summary.json, optional report files, state. Runs on every stop once the evidence folder exists. */
  private writeSummary(envelope: UpgradeEnvelope): void {
    if (!this.ev || !this.evidenceReady) return;
    try {
      const files = this.ev.files();
      const manifest = { schema: 'nexus.manifest/1', files: files.map((f) => ({ path: f.path, sha256: f.sha256 })) };
      this.ev.writeText('upgrade/manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'json');
      envelope.evidence = { dir: toPosix(this.ev.root), manifestSha256: this.p.fs.sha256(this.ev.abs('upgrade/manifest.json')), files: manifest.files };
      const parsed = UpgradeEnvelopeSchema.safeParse(envelope);
      if (!parsed.success) throw new Error(`internal: the envelope does not match its schema at ${parsed.error.issues[0]?.path.join('.')}`);
      this.ev.writeText('upgrade/summary.json', JSON.stringify(parsed.data, null, 2) + '\n', 'json');
      if (this.p.renderReport) {
        const r = this.p.renderReport(parsed.data);
        this.ev.writeText('upgrade/service-report.html', r.html, 'report');
        this.ev.writeText('upgrade/service-report.md', r.md, 'report');
      }
      if (this.p.renderVscode) {
        const lines = this.p.renderVscode(parsed.data);
        this.ev.writeText('upgrade/problems.txt', lines.endsWith('\n') ? lines : lines + '\n', 'report');
      }
      if (this.state) { this.state.artifacts = this.ev.files(); saveState(this.p.fs, this.ev.root, this.state, this.p.clock); }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('internal:')) throw e;
      /* the evidence folder became unwritable: the run result is still reported */
    }
  }
}

class NothingToDo extends Error {}

function stripBom(t: string): string { return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t; }
