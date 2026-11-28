/**
 * The real ports of `nexus upgrade` (T51). Each one calls an existing library function unchanged; nothing here adds a new way to change
 * a project file. The git port has no push, pull, fetch or merge. Everything written goes to the evidence folder or a temporary copy.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { configKind, readConfigText } from '../core/config-read.js';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { scanProject } from '../scanner/index.js';
import { planProject } from '../commands/project-plan.js';
import { buildReport } from '../commands/report.js';
import { detectInDir } from '../detect/index.js';
import { runRecipes } from '../core/runner.js';
import { applyPlan } from '../core/apply.js';
import { validateProject } from '../commands/validate.js';
import { analyseLockfile } from '../commands/deps.js';
import { inventoryCerts } from '../commands/certs.js';
import { buildSbomResult } from '../commands/sbom.js';
import { bumpRuntime } from '../commands/bump-runtime.js';
import { NEXUS_VERSION } from '../core/version.js';
import { commitFiles, currentBranch, git, gitIdentity, headSha, isAncestor, isGitRepo } from '../core/git.js';
import { UpgradeRefusal } from './messages.js';
import { renderServiceReport } from '../core/service-report.js';
import { envelopeDiagnostics, formatAll } from '../core/format-vscode.js';
import { redactSecrets } from '../core/egress.js';
import type { EvidenceFs, GitPort, ProjectPort, PromptPort, ProviderPort, ResolvedProvider, UpgradePorts, WorkspacePort, WorkspaceSettings } from './ports.js';

let tmpCounter = 0;

export const realFs: EvidenceFs = {
  mkdirp: (dir) => { mkdirSync(dir, { recursive: true }); },
  writeText(file, text) {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.nexus-${process.pid}-${tmpCounter++}.tmp`);
    try {
      writeFileSync(tmp, redactSecrets(text), 'utf8');
      renameSync(tmp, file);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  },
  readText(file) {
    try { return readFileSync(file, 'utf8'); } catch { return null; }
  },
  exists: (file) => existsSync(file),
  rename: (from, to) => { renameSync(from, to); },
  remove: (file) => { rmSync(file, { force: true }); },
  createExclusive(file, text) {
    try { writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }); return true; } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw e;
    }
  },
  mtimeMs(file) {
    try { return statSync(file).mtimeMs; } catch { return null; }
  },
  sha256(file) {
    try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return null; }
  },
};

function gitText(dir: string, args: string[]): string {
  return git(dir, args);
}

export const realGit: GitPort = {
  isRepo: (dir) => isGitRepo(dir),
  head(dir) { try { return headSha(dir); } catch { return null; } },
  branch(dir) { try { const b = currentBranch(dir); return b === 'HEAD' ? null : b; } catch { return null; } },
  dirty(dir) {
    const lines = gitText(dir, ['status', '--porcelain']).split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) return null;
    const untracked = lines.filter((l) => l.startsWith('??')).length;
    return { modified: lines.length - untracked, untracked };
  },
  hasIdentity: (dir) => gitIdentity(dir) !== null,
  isAncestor: (dir, a, b) => isAncestor(dir, a, b),
  commit(dir, files, message) {
    commitFiles(dir, files, message);
    return headSha(dir);
  },
};

export function realPrompt(): PromptPort {
  return {
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    confirm(question) {
      return new Promise((resolve) => {
        // The question goes to stderr so standard output stays the clean screen. Anything but y or yes is "no".
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        rl.question(`${question} `, (answer) => { rl.close(); resolve(/^\s*y(es)?\s*$/i.test(answer)); });
        rl.on('close', () => resolve(false));
      });
    },
  };
}

export const realProject: ProjectPort = {
  isDir(dir) { try { return statSync(dir).isDirectory(); } catch { return false; } },
  exists: (file) => configKind(file) === 'file',
  readText(file) { const r = readConfigText(file); return r.status === 'ok' ? r.text : null; },
};

const SECRET_KEY = /token|password|passwd|secret|auth|credential|apikey/i;

/** Settings from the first nexus.workspace.json found in the three folders above the project (never inside it). */
export const realWorkspace: WorkspacePort = {
  load(projectDir) {
    let dir = path.dirname(projectDir);
    for (let level = 0; level < 3; level++) {
      const file = path.join(dir, 'nexus.workspace.json');
      if (existsSync(file)) return parseWorkspace(readFileSync(file, 'utf8'));
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    return {};
  },
};

export function parseWorkspace(text: string): WorkspaceSettings {
  const bad = (why: string): never => { throw new UpgradeRefusal('NX-E110', `nexus.workspace.json ${why}.`); };
  let raw: unknown;
  try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { return bad('is not valid JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return bad('must be a JSON object');
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (SECRET_KEY.test(k)) bad(`must not hold secrets (key "${k.slice(0, 20)}")`);
  const out: WorkspaceSettings = {};
  if (o.evidenceRoot !== undefined) { if (typeof o.evidenceRoot !== 'string') bad('evidenceRoot must be text'); out.evidenceRoot = o.evidenceRoot as string; }
  if (o.tempRoot !== undefined) { if (typeof o.tempRoot !== 'string') bad('tempRoot must be text'); out.tempRoot = o.tempRoot as string; }
  if (o.provider !== undefined) {
    if (!['auto', 'docker', 'path', 'none'].includes(o.provider as string)) bad('provider must be auto, docker, path or none');
    out.provider = o.provider as WorkspaceSettings['provider'];
  }
  if (o.nodeBins !== undefined) {
    if (typeof o.nodeBins !== 'object' || o.nodeBins === null) bad('nodeBins must be an object');
    const bins: Record<number, string> = {};
    for (const [k, v] of Object.entries(o.nodeBins as Record<string, unknown>)) {
      if (!/^\d{1,2}$/.test(k) || typeof v !== 'string') bad('nodeBins must map a major to a path');
      bins[Number(k)] = v as string;
    }
    out.nodeBins = bins;
  }
  return out;
}

let dockerCache: boolean | undefined;
function dockerWorks(): boolean {
  if (dockerCache === undefined) {
    const r = spawnSync('docker', ['version'], { encoding: 'utf8', timeout: 15000 });
    dockerCache = r.status === 0;
  }
  return dockerCache;
}

export const realProvider: ProviderPort = {
  resolve(major, o): ResolvedProvider {
    if (o.provider === 'none') return { kind: 'none' };
    if (o.provider === 'docker') return { kind: 'docker' };
    const bin = o.nodeBins[major];
    if (o.provider === 'path') return bin ? { kind: 'path', nodeBin: bin } : thisNode(major);
    // auto: docker if it works, else a binary for that major, else the Node NEXUS runs on when it is that major, else none
    if (o.probes && dockerWorks()) return { kind: 'docker' };
    if (bin) return { kind: 'path', nodeBin: bin };
    return thisNode(major);
  },
};
const thisNode = (major: number): ResolvedProvider => (Number(process.versions.node.split('.')[0]) === major ? { kind: 'path', nodeBin: process.execPath } : { kind: 'none' });

export function defaultPorts(): UpgradePorts {
  return {
    clock: { now: () => new Date(), token: () => randomBytes(2).toString('hex') },
    env: process.env,
    platform: process.platform,
    nexusVersion: NEXUS_VERSION,
    stdoutIsTTY: process.stdout.isTTY === true,
    git: realGit,
    fs: realFs,
    prompt: realPrompt(),
    project: realProject,
    workspace: realWorkspace,
    provider: realProvider,
    scan: (dir) => scanProject(dir),
    planProject: (dir) => planProject(dir),
    report: (dir, from, to) => buildReport(dir, from, to),
    detect: (dir) => detectInDir(dir),
    runRecipes: (dir, ids, opts) => runRecipes(dir, ids, opts),
    applyPlan: (dir, planFile) => applyPlan(dir, planFile),
    validate: (dir, opts) => validateProject(dir, opts),
    deps: (dir, target) => analyseLockfile(dir, target),
    certs: (dir) => inventoryCerts(dir),
    sbom: (dir) => buildSbomResult(dir),
    bumpRuntime: (dir, opts) => bumpRuntime(dir, opts),
    renderReport: (envelope) => {
      const r = renderServiceReport(envelope, { platform: process.platform });
      return { html: r.html, md: r.md };
    },
    renderVscode: (envelope) => {
      const v = formatAll(envelopeDiagnostics(envelope), { projectDir: envelope.service.dir });
      return v.lines.join('\n');
    },
  };
}
