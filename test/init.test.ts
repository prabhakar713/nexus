/** T55: `nexus init` (UX design 04 section 4, 08 section 2.5 and 9). Temp HOME and temp folders only. */
import { describe, it, expect } from 'vitest';
import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TASKS_REL, buildTasksFile, defaultWorkspace, runInit, tasksText, type InitResult } from '../src/commands/init.js';
import { claudeCommandText, CLAUDE_COMMAND_LINES } from '../src/core/claude-command.js';
import { VSCODE_LINE_REGEXP } from '../src/core/format-vscode.js';
import { WorkspaceSchema, parseWorkspace } from '../src/core/workspace.js';
import { registerInit } from '../src/cli/register-init.js';
import type { CliContext, CommandResult } from '../src/core/cmd.js';
import { git, makeDir, makeRepo } from './helpers.js';

/** A layout like the VDI guide: <root>/projects/<service> and <root>/evidence. */
function layout(repo = false): { root: string; project: string; parent: string; home: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'nx-init-'));
  const parent = path.join(root, 'projects');
  mkdirSync(parent);
  const home = path.join(root, 'home');
  mkdirSync(home);
  const project = path.join(parent, 'payments-api');
  if (repo) {
    const r = makeRepo({ 'package.json': '{"name":"payments-api"}\n', 'src/a.js': 'x\n' });
    // move the repo into the layout
    mkdirSync(project);
    writeFileSync(path.join(project, 'package.json'), '{"name":"payments-api"}\n');
    rmSync(r, { recursive: true, force: true });
    git(project, 'init', '-q');
    mkdirSync(path.join(project, 'src'));
    writeFileSync(path.join(project, 'src', 'a.js'), 'x\n');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'init');
  } else {
    mkdirSync(project);
    writeFileSync(path.join(project, 'package.json'), '{"name":"payments-api"}\n');
  }
  return { root, project, parent, home };
}

function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = path.join(d, n);
      if (n === '.git') continue;
      out.push(path.relative(dir, p) + (statSync(p).isDirectory() ? '/' : ''));
      if (statSync(p).isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

const res = (r: CommandResult): InitResult => r.stdout as InitResult;
const noHome = (): string => { throw new Error('the home folder must not be looked up'); };

describe('init: dry run', () => {
  it('writes nothing and lists the paths it would create', () => {
    const l = layout(true);
    const before = tree(l.root);
    const r = runInit({ project: l.project, homeDir: noHome });
    expect(r.exitCode).toBe(0);
    expect(tree(l.root)).toEqual(before);
    expect(readFileSync(path.join(l.project, '.git', 'info', 'exclude'), 'utf8')).not.toContain('tasks.json');
    const out = res(r);
    expect(out.write).toBe(false);
    expect(out.items.map((i) => [i.id, i.action, i.written])).toEqual([['tasks', 'create', false], ['exclude', 'append', false], ['workspace', 'create', false]]);
    expect(out.items[0].path).toBe(TASKS_REL);
    expect(out.items[2].path).toBe(path.join(l.parent, 'nexus.workspace.json').split(path.sep).join('/'));
    expect(r.stderr![0]).toContain('dry run');
  });
});

describe('init --write', () => {
  it('creates tasks.json and nexus.workspace.json, adds the ignore line, and leaves the git tree clean', () => {
    const l = layout(true);
    const r = runInit({ project: l.project, write: true, homeDir: noHome });
    expect(r.exitCode).toBe(0);
    expect(res(r).items.map((i) => [i.id, i.written])).toEqual([['tasks', true], ['exclude', true], ['workspace', true]]);
    const tasks = readFileSync(path.join(l.project, '.vscode', 'tasks.json'), 'utf8');
    expect(tasks).toBe(tasksText());
    expect(tasks).not.toMatch(/\r/);
    expect(tasks.charCodeAt(0)).not.toBe(0xfeff);
    expect(readFileSync(path.join(l.project, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((x) => x === '.vscode/tasks.json')).toHaveLength(1);
    expect(git(l.project, 'status', '--porcelain')).toBe('');
    const wsFile = JSON.parse(readFileSync(path.join(l.parent, 'nexus.workspace.json'), 'utf8'));
    expect(WorkspaceSchema.parse(wsFile)).toEqual({ schema: 'nexus.workspace/1', provider: 'auto', evidenceRoot: path.join(l.root, 'evidence').split(path.sep).join('/') });
    expect(git(l.project, 'status', '--porcelain', '--ignored')).toContain('!! .vscode/');
    // the project's own files are byte-identical
    expect(readFileSync(path.join(l.project, 'package.json'), 'utf8')).toBe('{"name":"payments-api"}\n');
  });

  it('a second run changes nothing and adds the ignore line only once', () => {
    const l = layout(true);
    runInit({ project: l.project, write: true });
    const exclude = readFileSync(path.join(l.project, '.git', 'info', 'exclude'), 'utf8');
    const r = runInit({ project: l.project, write: true });
    expect(res(r).items.map((i) => [i.id, i.action, i.written])).toEqual([['tasks', 'skip', false], ['exclude', 'skip', false], ['workspace', 'skip', false]]);
    expect(readFileSync(path.join(l.project, '.git', 'info', 'exclude'), 'utf8')).toBe(exclude);
  });

  it('never overwrites an existing tasks.json (returns the tasks to merge) or workspace file', () => {
    const l = layout(true);
    mkdirSync(path.join(l.project, '.vscode'));
    writeFileSync(path.join(l.project, '.vscode', 'tasks.json'), '{"mine":true}\n');
    writeFileSync(path.join(l.parent, 'nexus.workspace.json'), '{"schema":"nexus.workspace/1","provider":"docker"}\n');
    const r = runInit({ project: l.project, write: true });
    expect(r.exitCode).toBe(0);
    expect(readFileSync(path.join(l.project, '.vscode', 'tasks.json'), 'utf8')).toBe('{"mine":true}\n');
    expect(readFileSync(path.join(l.parent, 'nexus.workspace.json'), 'utf8')).toBe('{"schema":"nexus.workspace/1","provider":"docker"}\n');
    const out = res(r);
    expect(out.tasksToMerge?.tasks.map((t) => t.label)).toHaveLength(7);
    expect(out.items.find((i) => i.id === 'tasks')!.reason).toContain('never overwritten');
    expect(out.items.find((i) => i.id === 'exclude')!.action).toBe('skip');
    expect(readFileSync(path.join(l.project, '.git', 'info', 'exclude'), 'utf8')).not.toContain('tasks.json');
  });

  it('never edits a tracked file: a tracked tasks.json deleted from the work tree is not recreated', () => {
    const l = layout(true);
    mkdirSync(path.join(l.project, '.vscode'));
    writeFileSync(path.join(l.project, '.vscode', 'tasks.json'), '{"v":1}\n');
    git(l.project, 'add', '-A');
    git(l.project, 'commit', '-q', '-m', 'tasks');
    rmSync(path.join(l.project, '.vscode', 'tasks.json'));
    const r = runInit({ project: l.project, write: true });
    expect(existsSync(path.join(l.project, '.vscode', 'tasks.json'))).toBe(false);
    expect(res(r).items[0]).toMatchObject({ id: 'tasks', action: 'skip' });
    expect(res(r).items[0].reason).toContain('tracked');
    // a fake tracked-check is honoured too
    const l2 = layout(false);
    const r2 = runInit({ project: l2.project, write: true, isTracked: () => true });
    expect(res(r2).items[0].action).toBe('skip');
    expect(existsSync(path.join(l2.project, '.vscode'))).toBe(false);
  });

  it('a project that is not a git repository still gets tasks.json; the exclude step says why it is skipped', () => {
    const l = layout(false);
    const r = runInit({ project: l.project, write: true });
    expect(existsSync(path.join(l.project, '.vscode', 'tasks.json'))).toBe(true);
    const ex = res(r).items.find((i) => i.id === 'exclude')!;
    expect(ex.action).toBe('skip');
    expect(ex.reason).toContain('no .git folder');
  });

  it('keeps the line endings and content of an existing .git/info/exclude (CRLF stays CRLF, no trailing newline is handled)', () => {
    const l = layout(true);
    const ex = path.join(l.project, '.git', 'info', 'exclude');
    writeFileSync(ex, '# mine\r\n*.log');
    runInit({ project: l.project, write: true });
    expect(readFileSync(ex, 'utf8')).toBe('# mine\r\n*.log\r\n.vscode/tasks.json\r\n');
  });

  it('the workspace file goes in --workspace; it is refused inside the project or inside another project, before anything is written', () => {
    const l = layout(false);
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'nx-ws-'));
    const ok = runInit({ project: l.project, write: true, workspace: elsewhere });
    expect(ok.exitCode).toBe(0);
    expect(existsSync(path.join(elsewhere, 'nexus.workspace.json'))).toBe(true);
    const l2 = layout(false);
    const sub = path.join(l2.project, 'sub');
    mkdirSync(sub);
    const before = tree(l2.root);
    for (const w of [l2.project, sub]) {
      const r = runInit({ project: l2.project, write: true, workspace: w });
      expect(r.exitCode).toBe(2);
      expect(r.stderr![0]).toMatch(/^NX-E110: nexus\.workspace\.json must not live inside a project/);
    }
    const proj2 = makeDir({ 'package.json': '{}' });
    const r3 = runInit({ project: l2.project, write: true, workspace: proj2 });
    expect(r3.exitCode).toBe(2);
    expect(r3.stderr![0]).toMatch(/^NX-E110/);
    expect(tree(l2.root)).toEqual(before);
  });

  it('refuses a missing folder (NX-E101), a folder with no package.json (NX-E102) and a missing workspace folder', () => {
    expect(runInit({ project: path.join(tmpdir(), 'nx-no-such-init') }).stderr![0]).toMatch(/^NX-E101/);
    expect(runInit({ project: makeDir({ 'a.js': 'x' }) }).stderr![0]).toMatch(/^NX-E102/);
    const l = layout(false);
    expect(runInit({ project: l.project, workspace: path.join(l.root, 'nope') }).stderr![0]).toMatch(/^NX-E101/);
  });

  it('a read-only target gives NX-E610 and exit 2 (nothing existing is changed)', () => {
    const l = layout(false);
    writeFileSync(path.join(l.project, '.vscode'), 'i am a file, not a folder');
    const r = runInit({ project: l.project, write: true });
    expect(r.exitCode).toBe(2);
    expect(r.stderr![0]).toMatch(/^NX-E610/);
    expect(readFileSync(path.join(l.project, '.vscode'), 'utf8')).toBe('i am a file, not a folder');
  });
});

describe('init --claude (temp HOME)', () => {
  it('without --claude the home folder is never looked up and never touched', () => {
    const l = layout(false);
    runInit({ project: l.project, write: true, homeDir: noHome });
    expect(readdirSync(l.home)).toEqual([]);
  });
  it('--claude without --write only lists the path', () => {
    const l = layout(false);
    const r = runInit({ project: l.project, claude: true, homeDir: () => l.home });
    expect(readdirSync(l.home)).toEqual([]);
    const c = res(r).items.find((i) => i.id === 'claude')!;
    expect(c).toMatchObject({ action: 'create', written: false, path: '~/.claude/commands/nexus-upgrade.md' });
  });
  it('--claude --write creates the command file with the exact text of design 04 section 7, and never overwrites it', () => {
    const l = layout(false);
    const r = runInit({ project: l.project, write: true, claude: true, homeDir: () => l.home });
    expect(r.exitCode).toBe(0);
    const f = path.join(l.home, '.claude', 'commands', 'nexus-upgrade.md');
    const text = readFileSync(f, 'utf8');
    expect(text).toBe(claudeCommandText());
    expect(text.startsWith('---\ndescription: Guided NEXUS upgrade of the current service to Node 24 (dry run first)\ndisable-model-invocation: true\n---\n')).toBe(true);
    expect(text).not.toMatch(/\r/);
    expect(text).toMatch(/^[\x00-\x7f]*$/);
    expect(text).toContain('nexus.cmd doctor --project "<SERVICE_DIR>" --format text');
    expect(text).toContain('--no-input --json');
    expect(text).toContain('Never run --apply or --commit yourself.');
    expect(CLAUDE_COMMAND_LINES.length).toBeGreaterThan(40);
    writeFileSync(f, 'edited by hand\n');
    const again = runInit({ project: l.project, write: true, claude: true, homeDir: () => l.home });
    expect(readFileSync(f, 'utf8')).toBe('edited by hand\n');
    expect(res(again).items.find((i) => i.id === 'claude')!.action).toBe('skip');
  });
  it('a different launcher replaces nexus.cmd everywhere', () => {
    expect(claudeCommandText('REPLACE-NEXUS-LAUNCHER')).not.toContain('nexus.cmd');
    expect(claudeCommandText('REPLACE-NEXUS-LAUNCHER')).toContain('REPLACE-NEXUS-LAUNCHER upgrade --project');
  });
});

describe('the tasks.json it writes', () => {
  const file = buildTasksFile();
  const parsed = JSON.parse(tasksText()) as { version: string; inputs: Array<{ id: string }>; tasks: Array<Record<string, unknown>> };
  it('parses as JSON with version 2.0.0 and seven tasks', () => {
    expect(parsed.version).toBe('2.0.0');
    expect(parsed.tasks).toHaveLength(7);
    expect(file.tasks).toHaveLength(7);
  });
  it('every ${input:x} is defined', () => {
    const defined = new Set(parsed.inputs.map((i) => i.id));
    const used = [...tasksText().matchAll(/\$\{input:([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(10);
    for (const u of used) expect(defined.has(u), u).toBe(true);
    for (const d of defined) expect(used).toContain(d);
  });
  it('every dependsOn label exists; every windows block mirrors the base arguments through cmd.exe /d /c nexus.cmd', () => {
    const labels = new Set(parsed.tasks.map((t) => t.label));
    for (const t of parsed.tasks) {
      for (const d of (t.dependsOn as string[] | undefined) ?? []) expect(labels.has(d), d).toBe(true);
      if (t.windows) {
        const w = t.windows as { command: string; args: string[] };
        expect(w.command).toBe('cmd.exe');
        expect(w.args).toEqual(['/d', '/c', 'nexus.cmd', ...(t.args as string[])]);
        expect(t.command).toBe('nexus');
      }
    }
    expect(parsed.tasks.filter((t) => t.windows)).toHaveLength(6);
  });
  it('the apply task has --apply --execute --commit and no --yes; no task has an override flag', () => {
    const apply = parsed.tasks.find((t) => String(t.label).includes('--apply'))!;
    expect(apply.args).toEqual(expect.arrayContaining(['--apply', '--execute', '--commit']));
    for (const t of parsed.tasks) for (const a of (t.args as string[] | undefined) ?? []) expect(['--yes', '--accept-dep', '--accept-baseline-failure', '--restart']).not.toContain(a);
  });
  it('the problem matcher regexp is the one of 04 section 3 and matches a line of --format vscode', () => {
    const t = parsed.tasks.find((x) => x.problemMatcher && !Array.isArray(x.problemMatcher))!;
    const pm = t.problemMatcher as { pattern: { regexp: string } };
    expect(new RegExp(pm.pattern.regexp).source).toBe(VSCODE_LINE_REGEXP.source);
    expect(new RegExp(pm.pattern.regexp).test('C:\\w\\p\\src\\a b.js:3:1: warning NX-R003 x')).toBe(true);
  });
  it('is UTF-8 without BOM, LF only, and ASCII', () => {
    const t = tasksText();
    expect(t).not.toMatch(/\r/);
    expect(t).toMatch(/^[\x00-\x7f]*$/);
    expect(t.endsWith('\n')).toBe(true);
  });
});

describe('workspace default and registration', () => {
  it('defaultWorkspace names the evidence sibling only under a folder called projects, and always satisfies the strict schema', () => {
    expect(defaultWorkspace('/w/projects')).toEqual({ schema: 'nexus.workspace/1', provider: 'auto', evidenceRoot: '/w/evidence' });
    expect(defaultWorkspace('/w/code')).toEqual({ schema: 'nexus.workspace/1', provider: 'auto' });
    expect(() => parseWorkspace(JSON.stringify(defaultWorkspace('/w/projects')))).not.toThrow();
  });
  it('registerInit wires the command to the handler with the flags of 08 section 2.5', async () => {
    const l = layout(false);
    const program = new Command();
    program.exitOverride();
    const seen: CommandResult[] = [];
    const ctx: CliContext = { program, withAudit: (c) => c, run: async (fn) => { seen.push(await fn()); } };
    registerInit(ctx);
    await program.parseAsync(['node', 'nexus', 'init', '--project', l.project]);
    expect(seen[0].exitCode).toBe(0);
    expect(res(seen[0]).write).toBe(false);
    await program.parseAsync(['node', 'nexus', 'init', '--project', l.project, '--write', '--workspace', l.parent]);
    expect(existsSync(path.join(l.project, '.vscode', 'tasks.json'))).toBe(true);
  });

  it('includes claudeMcpCommand when --claude is passed', async () => {
    const l = layout(false);
    const out = await runInit({ project: l.project, claude: true, homeDir: () => l.parent });
    expect(out.exitCode).toBe(0);
    expect(res(out).claudeMcpCommand).toContain('claude mcp add nexus --');
    expect(res(out).claudeMcpCommand).toContain('mcp');
  });
});
