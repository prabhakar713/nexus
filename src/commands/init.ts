/**
 * `nexus init` (T55, UX design 04 section 4, 08 section 2.5). Prepares one service for the VS Code and Claude flow:
 *   <project>/.vscode/tasks.json      only if it does not exist (never overwritten, never a tracked file); then its path is added to .git/info/exclude
 *                                     (a local, unversioned ignore file) so the git tree stays clean. If it exists, the tasks to merge are returned.
 *   <workspace>/nexus.workspace.json  tool settings shared by all services (default folder: the parent of the project); never inside a project.
 *   ~/.claude/commands/nexus-upgrade.md   ONLY with --claude (it writes outside the project); the home folder is not even looked up without it.
 * Dry run by default: the result lists the paths it would create. `write: true` creates them. Existing files are never overwritten (files are
 * created with the exclusive flag, so even a race cannot overwrite). A tracked file is never edited. Nothing in the project's package.json, source
 * or git history is touched. Pure of commander and process.exit; the home folder, git and the file system are injectable for tests.
 * Exit 0, or 2 when a file cannot be created (NX-E610) or the request is refused (NX-E101, NX-E102, NX-E110).
 */
import { git } from '../core/git.js';
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { NexusRefusal } from '../core/error-catalogue.js';
import { claudeCommandText } from '../core/claude-command.js';
import { VSCODE_REGEXP_SOURCE } from '../core/format-vscode.js';
import { isInside } from '../core/inside.js';
import { assertProjectDir } from '../core/project-dir.js';
import { TARGET_MAJOR } from '../core/target.js';
import { WORKSPACE_FILE, WORKSPACE_SCHEMA_ID, parseWorkspace, type Workspace } from '../core/workspace.js';
import { toJsonPath, toPosix } from '../core/winpath.js';

export const TASKS_REL = '.vscode/tasks.json';
export const CLAUDE_COMMAND_REL = '.claude/commands/nexus-upgrade.md';

export interface InitOptions {
  project?: string;
  write?: boolean;
  claude?: boolean;
  workspace?: string;
  /** Home folder lookup. Called ONLY when claude is true. Default: os.homedir. */
  homeDir?: () => string;
  /** Is this repo-relative path tracked by git? Default: git ls-files --error-unmatch. */
  isTracked?: (project: string, rel: string) => boolean;
}

export type InitAction = 'create' | 'append' | 'skip';
export interface InitItem {
  id: 'tasks' | 'exclude' | 'workspace' | 'claude';
  /** Display path: project-relative for the project, `~/` for the home folder, forward slashes otherwise. */
  path: string;
  action: InitAction;
  reason?: string;
  written: boolean;
}
export interface InitResult {
  schema: 'nexus.init/1';
  write: boolean;
  project: string;
  items: InitItem[];
  /** When tasks.json already exists: the tasks and inputs to merge by hand. */
  tasksToMerge?: TasksFile;
  /** Ready-to-run Claude CLI MCP registration command when --claude is passed. */
  claudeMcpCommand?: string;
}

// ---- tasks.json ----

interface TaskDef { label: string; args: string[]; reveal: 'always' | 'silent'; focus?: boolean; matcher?: boolean }

const TASKS: TaskDef[] = [
  { label: 'NEXUS: doctor', args: ['doctor', '--project', '${input:serviceDir}', '--format', 'text'], reveal: 'always' },
  { label: 'NEXUS: upgrade (dry run)', args: ['upgrade', '--project', '${input:serviceDir}', '--ticket', '${input:ticket}'], reveal: 'always' },
  { label: 'NEXUS: upgrade --apply (changes files, asks y/N)', args: ['upgrade', '--project', '${input:serviceDir}', '--ticket', '${input:ticket}', '--apply', '--execute', '--commit'], reveal: 'always', focus: true },
  { label: 'NEXUS: detect (Problems panel)', args: ['upgrade', '--project', '${input:serviceDir}', '--until', 'detect', '--format', 'vscode'], reveal: 'silent', matcher: true },
  { label: 'NEXUS: validate (runs the service\'s tests)', args: ['validate', '${input:serviceDir}', '--node', '${input:nodeMajor}', '--provider', '${input:provider}', '--execute'], reveal: 'always' },
  { label: 'NEXUS: report (one-page, HTML + Markdown)', args: ['report', '--run', '${input:serviceDir}', '--format', 'html'], reveal: 'always' },
];

export interface TasksFile {
  version: '2.0.0';
  inputs: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
}

/** The six commands plus the compound task of 04 section 2, built from one list so every `windows` block mirrors its base arguments. */
export function buildTasksFile(): TasksFile {
  const tasks: Array<Record<string, unknown>> = TASKS.map((t) => ({
    label: t.label,
    type: 'process',
    command: 'nexus',
    args: t.args,
    windows: { command: 'cmd.exe', args: ['/d', '/c', 'nexus.cmd', ...t.args] },
    options: { cwd: '${workspaceFolder}' },
    presentation: { reveal: t.reveal, panel: 'shared', clear: true, ...(t.focus ? { focus: true } : {}) },
    problemMatcher: t.matcher
      ? { owner: 'nexus', fileLocation: 'absolute', pattern: { regexp: VSCODE_REGEXP_SOURCE, file: 1, line: 2, column: 3, severity: 4, code: 5, message: 6 } }
      : [],
  }));
  tasks.push({ label: 'NEXUS: dry run + Problems', dependsOn: ['NEXUS: upgrade (dry run)', 'NEXUS: detect (Problems panel)'], dependsOrder: 'sequence', problemMatcher: [] });
  return {
    version: '2.0.0',
    inputs: [
      { id: 'serviceDir', type: 'promptString', description: 'Service folder (. = the folder VS Code opened)', default: '.' },
      { id: 'ticket', type: 'promptString', description: 'Change ticket, for example CHG0012345 (leave empty for none)', default: '' },
      { id: 'nodeMajor', type: 'pickString', description: 'Node major to run the tests on', options: ['14', '16', '18', '20', '22', String(TARGET_MAJOR)], default: String(TARGET_MAJOR) },
      { id: 'provider', type: 'pickString', description: 'How to get that Node', options: ['docker', 'path', 'none'], default: 'docker' },
    ],
    tasks,
  };
}

export const tasksText = (): string => JSON.stringify(buildTasksFile(), null, 2) + '\n';

// ---- helpers ----

function defaultIsTracked(project: string, rel: string): boolean {
  try {
    git(project, ['ls-files', '--error-unmatch', '--', rel]);
    return true;
  } catch { return false; }
}

/** Create a new file; never overwrites (exclusive flag). Creates missing folders. */
function createNew(file: string, text: string): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' });
  } catch (e) {
    throw new NexusRefusal('NX-E610', `NEXUS cannot create ${path.basename(file)} (${(e as NodeJS.ErrnoException).code ?? 'error'}).`);
  }
}

const exists = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };

/** The default content of a new workspace file: the schema id, provider auto, and the evidence sibling when the parent folder is named `projects`. */
export function defaultWorkspace(workspaceDir: string): Workspace {
  const ws: Workspace = { schema: WORKSPACE_SCHEMA_ID, provider: 'auto' };
  if (path.basename(workspaceDir) === 'projects') ws.evidenceRoot = toPosix(path.join(path.dirname(workspaceDir), 'evidence'));
  return ws;
}

interface Plan {
  tasksPath: string;
  tasksAction: InitAction;
  tasksReason?: string;
  excludePath: string | null;
  excludeAction: InitAction;
  excludeReason?: string;
  workspacePath: string;
  workspaceAction: InitAction;
  workspaceText: string;
  claudePath: string | null;
  claudeAction: InitAction;
}

export function runInit(opts: InitOptions = {}): CommandResult {
  try {
    return execute(opts);
  } catch (e) {
    if (e instanceof NexusRefusal) return { exitCode: 2, stderr: e.message.split('\n') };
    throw e;
  }
}

function execute(opts: InitOptions): CommandResult {
  const project = path.resolve(opts.project ?? '.');
  assertProjectDir(project);
  if (!existsSync(path.join(project, 'package.json'))) throw new NexusRefusal('NX-E102', 'No package.json in that folder.');
  const write = opts.write === true;
  const isTracked = opts.isTracked ?? defaultIsTracked;

  // workspace folder: never the project or inside it, never another project
  const workspaceDir = path.resolve(opts.workspace ?? path.dirname(project));
  if (isInside(project, workspaceDir)) throw new NexusRefusal('NX-E110', 'nexus.workspace.json must not live inside a project. It belongs in the folder that holds your services.', 'Use --workspace with the folder above the service.');
  if (existsSync(path.join(workspaceDir, 'package.json'))) throw new NexusRefusal('NX-E110', 'That workspace folder is itself a project (it holds a package.json). nexus.workspace.json never goes inside a project.', 'Use --workspace with the folder above the service.');
  if (!existsSync(workspaceDir) || !statSync(workspaceDir).isDirectory()) throw new NexusRefusal('NX-E101', 'The workspace folder does not exist.', 'Check the path after --workspace.');

  // plan (reads only; nothing is written before every refusal is decided)
  const tasksPath = path.join(project, '.vscode', 'tasks.json');
  const plan: Plan = {
    tasksPath, tasksAction: 'create', excludePath: null, excludeAction: 'skip',
    workspacePath: path.join(workspaceDir, WORKSPACE_FILE), workspaceAction: 'create', workspaceText: '',
    claudePath: null, claudeAction: 'skip',
  };
  if (exists(tasksPath)) { plan.tasksAction = 'skip'; plan.tasksReason = 'the file exists and is never overwritten; merge the tasks by hand'; }
  else if (isTracked(project, TASKS_REL)) { plan.tasksAction = 'skip'; plan.tasksReason = 'the file is tracked by git and is never edited; merge the tasks by hand'; }

  const gitDir = path.join(project, '.git');
  if (plan.tasksAction === 'create') {
    let isDir = false;
    try { isDir = lstatSync(gitDir).isDirectory(); } catch { /* not a repository */ }
    if (isDir) {
      plan.excludePath = path.join(gitDir, 'info', 'exclude');
      const text = exists(plan.excludePath) ? readFileSync(plan.excludePath, 'utf8') : '';
      const has = text.split(/\r?\n/).some((l) => l.trim() === TASKS_REL || l.trim() === '/' + TASKS_REL);
      plan.excludeAction = has ? 'skip' : 'append';
      if (has) plan.excludeReason = 'already listed';
    } else {
      plan.excludeReason = 'the project has no .git folder, so there is nothing to ignore (a worktree or submodule needs the ignore line added by hand)';
    }
  } else {
    plan.excludeReason = 'tasks.json is not created, so nothing needs ignoring';
  }

  if (exists(plan.workspacePath)) plan.workspaceAction = 'skip';
  const ws = defaultWorkspace(workspaceDir);
  parseWorkspace(JSON.stringify(ws)); // the default always satisfies the strict schema and the secret rules
  plan.workspaceText = JSON.stringify(ws, null, 2) + '\n';

  if (opts.claude === true) {
    const home = (opts.homeDir ?? homedir)();
    plan.claudePath = path.join(home, ...CLAUDE_COMMAND_REL.split('/'));
    if (exists(plan.claudePath)) plan.claudeAction = 'skip'; else plan.claudeAction = 'create';
  }

  // write
  const items: InitItem[] = [];
  const homeDisplay = (p: string): string => '~/' + CLAUDE_COMMAND_REL + (p ? '' : '');
  const displayWs = toJsonPath(plan.workspacePath);

  if (write && plan.tasksAction === 'create') createNew(plan.tasksPath, tasksText());
  items.push({ id: 'tasks', path: TASKS_REL, action: plan.tasksAction, ...(plan.tasksReason ? { reason: plan.tasksReason } : {}), written: write && plan.tasksAction === 'create' });

  if (plan.excludePath !== null || plan.excludeReason !== undefined) {
    let wrote = false;
    if (write && plan.excludeAction === 'append' && plan.excludePath) {
      try {
        const cur = exists(plan.excludePath) ? readFileSync(plan.excludePath, 'utf8') : '';
        const eol = cur.includes('\r\n') ? '\r\n' : '\n';
        const lead = cur.length === 0 || cur.endsWith('\n') ? '' : eol;
        mkdirSync(path.dirname(plan.excludePath), { recursive: true });
        writeFileSync(plan.excludePath, cur + lead + TASKS_REL + eol, 'utf8');
        wrote = true;
      } catch (e) {
        throw new NexusRefusal('NX-E610', `NEXUS cannot update .git/info/exclude (${(e as NodeJS.ErrnoException).code ?? 'error'}).`);
      }
    }
    items.push({ id: 'exclude', path: '.git/info/exclude', action: plan.excludeAction, ...(plan.excludeReason ? { reason: plan.excludeReason } : {}), written: wrote });
  }

  if (write && plan.workspaceAction === 'create') createNew(plan.workspacePath, plan.workspaceText);
  items.push({ id: 'workspace', path: displayWs, action: plan.workspaceAction, ...(plan.workspaceAction === 'skip' ? { reason: 'the file exists and is never overwritten' } : {}), written: write && plan.workspaceAction === 'create' });

  if (plan.claudePath !== null) {
    if (write && plan.claudeAction === 'create') createNew(plan.claudePath, claudeCommandText());
    items.push({ id: 'claude', path: homeDisplay(plan.claudePath), action: plan.claudeAction, ...(plan.claudeAction === 'skip' ? { reason: 'the file exists and is never overwritten' } : {}), written: write && plan.claudeAction === 'create' });
  }

  const claudeMcpCommand = plan.claudePath !== null
    ? `claude mcp add nexus -- ${process.execPath} ${path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'cli', 'index.js')} mcp`
    : undefined;

  const result: InitResult = {
    schema: 'nexus.init/1', write, project: path.basename(project), items,
    ...(plan.tasksAction === 'skip' ? { tasksToMerge: buildTasksFile() } : {}),
    ...(claudeMcpCommand ? { claudeMcpCommand } : {}),
  };
  const notes: string[] = [];
  if (!write) notes.push('dry run: nothing was written. Run again with --write to create the files listed above.');
  if (claudeMcpCommand) notes.push(`next (optional Claude MCP): ${claudeMcpCommand}`);
  return { exitCode: 0, stdout: result, ...(notes.length ? { stderr: notes } : {}) };
}
