/**
 * Ports of `nexus upgrade` (T51, UX design 08 section 6): everything the orchestrator touches that is not pure.
 * Tests pass fakes; the real implementations are in default-ports.ts and call the existing library functions unchanged.
 * There is NO push, pull, fetch or merge in the git port, so no code path of `upgrade` can run one.
 * Workspace settings, override handling and Windows path rules are small private implementations inside src/upgrade
 * (the UX worker writes the shared versions; the integrator may swap them in).
 */
import type { ScanReport } from '../scanner/index.js';
import type { ProjectPlan } from '../commands/project-plan.js';
import type { MigrationReport } from '../commands/report.js';
import type { DetectReport } from '../detect/index.js';
import type { RunReport, RunOptions } from '../core/runner.js';
import type { ValidateReport, StageEvent } from '../commands/validate.js';
import type { DepsReport } from '../commands/deps.js';
import type { CertsReport } from '../commands/certs.js';
import type { SbomResult } from '../commands/sbom.js';
import type { BumpReport, BumpOptions } from '../commands/bump-runtime.js';
import type { CatalogueEntry } from '../core/error-catalogue.js';
import type { UpgradeEnvelope } from './tmp-schemas.js';

export type ProviderKind = 'docker' | 'path' | 'none';
export interface ResolvedProvider { kind: ProviderKind; nodeBin?: string }

export interface ProviderPort {
  /** Decide which runtime provider runs tests for a Node major. `auto`: docker if it works, else a known binary, else none. */
  resolve(major: number, o: { provider: 'auto' | ProviderKind; nodeBins: Record<number, string>; probes: boolean }): ResolvedProvider;
}

export interface GitPort {
  isRepo(dir: string): boolean;
  /** The current commit, or null when the repository has none yet. */
  head(dir: string): string | null;
  branch(dir: string): string | null;
  /** Null when the working tree is clean; otherwise counts of changed and untracked files (never names). */
  dirty(dir: string): { modified: number; untracked: number } | null;
  hasIdentity(dir: string): boolean;
  isAncestor(dir: string, ancestor: string, descendant: string): boolean;
  /** One local commit of exactly these files. Returns the new HEAD. */
  commit(dir: string, files: string[], message: string): string;
}

/** Everything `upgrade` writes goes through this port, and only into the evidence folder. */
export interface EvidenceFs {
  mkdirp(dir: string): void;
  /** Atomic (temporary file plus rename). UTF-8, no BOM. */
  writeText(file: string, text: string): void;
  readText(file: string): string | null;
  exists(file: string): boolean;
  rename(from: string, to: string): void;
  remove(file: string): void;
  /** Create the file only when it does not exist yet. False when it exists. */
  createExclusive(file: string, text: string): boolean;
  mtimeMs(file: string): number | null;
  sha256(file: string): string | null;
}

export interface PromptPort {
  /** True when a person can answer (stdin and stdout are terminals). */
  interactive: boolean;
  confirm(question: string): Promise<boolean>;
}

export interface ProjectPort {
  isDir(dir: string): boolean;
  exists(file: string): boolean;
  readText(file: string): string | null;
}

export interface WorkspaceSettings {
  evidenceRoot?: string;
  tempRoot?: string;
  provider?: 'auto' | ProviderKind;
  nodeBins?: Record<number, string>;
}
export interface WorkspacePort {
  /** Settings from the first nexus.workspace.json found by walking up from the project (at most 3 levels). Empty when none. */
  load(projectDir: string): WorkspaceSettings;
}

export interface Clock {
  now(): Date;
  /** Four lowercase hex characters for the run id. */
  token(): string;
}

export interface ReportFiles { html: string; md: string }

export interface UpgradePorts {
  clock: Clock;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  /** NEXUS version text for the envelope. */
  nexusVersion: string;
  /** Whether standard output is a terminal (colour rule). */
  stdoutIsTTY: boolean;
  git: GitPort;
  fs: EvidenceFs;
  prompt: PromptPort;
  project: ProjectPort;
  workspace: WorkspacePort;
  provider: ProviderPort;

  scan(dir: string): Promise<ScanReport>;
  planProject(dir: string): Promise<ProjectPlan>;
  report(dir: string, from: number, to: number): Promise<MigrationReport>;
  detect(dir: string): Promise<DetectReport>;
  runRecipes(dir: string, ids: string[], opts: RunOptions): Promise<RunReport>;
  applyPlan(dir: string, planFile: string): Promise<RunReport>;
  validate(dir: string, opts: { node: number; provider: ProviderKind; nodeBin?: string; execute: boolean; allowScripts?: boolean; out?: string; isolate?: boolean; tempRoot?: string; onStage?: (e: StageEvent) => void }): ValidateReport;
  deps(dir: string, target: number): DepsReport;
  certs(dir: string): Promise<CertsReport>;
  sbom(dir: string): SbomResult;
  bumpRuntime(dir: string, opts: BumpOptions): Promise<BumpReport>;

  /** Optional live progress line (stderr in the CLI). Never receives source text. */
  progress?: (line: string) => void;
  /** Optional renderer of the one-page service report (the UX worker's). When absent the report files are not written. */
  renderReport?: (envelope: UpgradeEnvelope) => ReportFiles;
  /** Optional `--format vscode` renderer (the UX worker's). When absent `--format vscode` prints the plain text screen. */
  renderVscode?: (envelope: UpgradeEnvelope) => string;
  /** Optional shared catalogue lookup. Default: the shared catalogue, then the private fallback table of messages.ts. */
  catalogue?: (code: string) => CatalogueEntry | undefined;
}
