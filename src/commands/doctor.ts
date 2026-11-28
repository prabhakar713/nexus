import { spawnSync } from 'node:child_process';
import { resolveSpawn, type SpawnSpec } from '../core/spawn.js';
import { mkdtempSync, rmSync, writeFileSync, accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Project } from 'ts-morph';
import { loadKnowledgeBase } from '../kb/index.js';

export interface DoctorCheck { name: string; status: 'ok' | 'warn' | 'fail'; detail: string }
export interface DoctorReport { ok: boolean; checks: DoctorCheck[] }

/** Lowest Node that can run NEXUS itself. Not the migration target (that is TARGET_MAJOR in core/target.ts). */
export const MIN_NODE = [22, 12, 0] as const;

function atLeast(have: string, need: readonly number[]): boolean {
  const h = have.split('.').map(Number);
  for (let i = 0; i < need.length; i++) {
    if ((h[i] ?? 0) > need[i]) return true;
    if ((h[i] ?? 0) < need[i]) return false;
  }
  return true;
}

/** How `doctor` starts git or npm. `shell` is always false. On Windows, npm is npm.cmd through the checked cmd.exe form. */
export function doctorSpawn(cmd: 'git' | 'npm', args: readonly string[], platform: NodeJS.Platform = process.platform): SpawnSpec & { shell: false } {
  const bin = platform === 'win32' && cmd === 'npm' ? 'npm.cmd' : cmd;
  return { ...resolveSpawn(bin, [...args], platform), shell: false };
}

function tool(cmd: 'git' | 'npm', args: string[]): string | null {
  const spec = doctorSpawn(cmd, args);
  const r = spawnSync(spec.command, spec.args, { encoding: 'utf8', shell: spec.shell, timeout: 15000, windowsVerbatimArguments: spec.windowsVerbatimArguments });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
}

/**
 * Environment self-check for VDI and build hosts. Reports only names and yes/no facts:
 * never environment values, proxy addresses, registry URLs or user names.
 */
export function runDoctor(): DoctorReport {
  const checks: DoctorCheck[] = [];
  const add = (name: string, status: DoctorCheck['status'], detail: string) => checks.push({ name, status, detail });

  const nodeOk = atLeast(process.versions.node, MIN_NODE);
  add('node-version', nodeOk ? 'ok' : 'fail', nodeOk ? `Node ${process.versions.node} (needs ${MIN_NODE.join('.')} or newer)` : `Node ${process.versions.node} is too old; NEXUS needs ${MIN_NODE.join('.')} or newer`);
  add('platform', 'ok', `${process.platform} ${process.arch}`);

  const git = tool('git', ['--version']);
  add('git', git ? 'ok' : 'warn', git ?? 'git not found. Scanning and detection work, but --write refuses to run without git.');
  const npm = tool('npm', ['--version']);
  add('npm', npm ? 'ok' : 'warn', npm ? `npm ${npm}` : 'npm not found. Needed only to build NEXUS or to validate a service, not to run the portable bundle.');

  try {
    const d = mkdtempSync(path.join(tmpdir(), 'nexus-doctor-'));
    writeFileSync(path.join(d, 'x'), 'ok');
    rmSync(d, { recursive: true, force: true });
    add('temp-writable', 'ok', 'can create and delete files in the system temp directory');
  } catch (e) {
    add('temp-writable', 'fail', 'cannot write to the system temp directory: ' + (e instanceof Error ? e.message.split('\n')[0] : 'error'));
  }
  try { accessSync(process.cwd(), constants.W_OK); add('cwd-writable', 'ok', 'current directory is writable'); }
  catch { add('cwd-writable', 'warn', 'current directory is read-only; reports must be written elsewhere'); }

  const proxyNames = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY'].filter((n) => process.env[n] !== undefined || process.env[n.toLowerCase()] !== undefined);
  add('proxy-env', 'ok', proxyNames.length ? `proxy variables set (names only): ${proxyNames.join(', ')}` : 'no proxy variables set (NEXUS makes no network calls)');

  try {
    const kb = loadKnowledgeBase();
    add('knowledge-base', 'ok', `${kb.entries.length} entries, checked ${kb.checkedOn}`);
  } catch { add('knowledge-base', 'fail', 'data/knowledge-base.json could not be loaded; the installation is incomplete'); }

  try {
    const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile('/t.ts', 'const a: number = 1;');
    add('parser', sf.getVariableDeclarations().length === 1 ? 'ok' : 'fail', 'ts-morph parser works');
  } catch { add('parser', 'fail', 'ts-morph parser failed to start'); }

  return { ok: !checks.some((c) => c.status === 'fail'), checks };
}
