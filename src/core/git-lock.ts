/**
 * Locked git invocations (SEC-001). A repository `.git/config` is hostile: `core.fsmonitor`, hooks, aliases,
 * clean/smudge filters and `gpg.program` run programs. Every git process NEXUS starts passes these `-c` overrides
 * (they beat repo, include and global config) and drops environment variables that inject config.
 *
 * `safe.directory` is not set here. NEXUS does not widen the dubious-ownership check.
 * Commit identity is read from global or system config only (`git.ts`); a `user.name` that exists only in the repo is ignored.
 */
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let hooksDir: string | null = null;

/** An empty directory NEXUS owns. `core.hooksPath` points here so repo hooks never run. */
export function emptyHooksDir(): string {
  if (hooksDir === null) {
    hooksDir = path.join(tmpdir(), 'nexus-no-hooks');
    mkdirSync(hooksDir, { recursive: true });
  }
  return hooksDir;
}

const DROP_ENV = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_EXTERNAL_DIFF', 'GIT_PAGER', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_INDEX_FILE',
]);

/** Child environment for git. Keeps `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` (identity). Drops injected config. */
export function gitChildEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (DROP_ENV.has(k) || k.startsWith('GIT_CONFIG_KEY_') || k.startsWith('GIT_CONFIG_VALUE_')) continue;
    env[k] = v;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

/** Keys whose values can execute a program. Blanked with `-c key=`. */
export function executableConfigKeys(text: string): string[] {
  const keys: string[] = [];
  let section = '';
  let subsection = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\[([A-Za-z0-9.-]+)(?:\s+"([^"]*)")?\]\s*$/.exec(line);
    if (sec) {
      section = sec[1]!.toLowerCase();
      subsection = (sec[2] ?? '').toLowerCase();
      continue;
    }
    const kv = /^([A-Za-z0-9-]+)\s*=/.exec(line);
    if (!kv || section === '') continue;
    const name = kv[1]!.toLowerCase();
    if (section === 'alias') keys.push(`alias.${name}`);
    else if (section === 'filter' && subsection !== '' && (name === 'clean' || name === 'smudge' || name === 'process')) keys.push(`filter.${subsection}.${name}`);
    else if (section === 'diff' && subsection !== '' && (name === 'command' || name === 'textconv')) keys.push(`diff.${subsection}.${name}`);
  }
  return keys;
}

function configFileOf(dir: string): string | null {
  const git = path.join(dir, '.git');
  let st;
  try { st = lstatSync(git); } catch { return null; }
  if (st.isSymbolicLink()) return null;
  if (st.isDirectory()) return path.join(git, 'config');
  if (!st.isFile()) return null;
  let text: string;
  try { text = readFileSync(git, 'utf8'); } catch { return null; }
  const m = /^gitdir:\s*(.+)$/m.exec(text);
  if (!m) return null;
  const gd = path.resolve(dir, m[1]!.trim());
  return path.join(gd, 'config');
}

/** Read repo config text, including `include` files that are regular files (not symlinks), so their aliases can be blanked. */
function collectConfig(file: string, seen: Set<string>, depth: number): string {
  if (depth > 5 || seen.has(file)) return '';
  seen.add(file);
  let st;
  try { st = lstatSync(file); } catch { return ''; }
  if (st.isSymbolicLink() || !st.isFile() || st.size > 1024 * 1024) return '';
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return ''; }
  const more: string[] = [];
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[([A-Za-z0-9.-]+)/.exec(line);
    if (sec) { section = sec[1]!.toLowerCase(); continue; }
    if (section !== 'include' && section !== 'includeif') continue;
    const m = /^path\s*=\s*(.+)$/.exec(line);
    if (!m) continue;
    const rel = m[1]!.trim().replace(/^["']|["']$/g, '');
    if (rel === '' || rel.includes('\0')) continue;
    more.push(path.resolve(path.dirname(file), rel));
  }
  let out = text;
  for (const next of more) out += '\n' + collectConfig(next, seen, depth + 1);
  return out;
}

/** `-c` overrides for one git invocation. `repoDir` is used only to discover alias and filter names to blank. */
export function gitLockArgs(repoDir?: string): string[] {
  const hooks = emptyHooksDir();
  const args = [
    '-c', 'core.fsmonitor=',
    '-c', 'core.fsmonitorHookVersion=',
    '-c', `core.hooksPath=${hooks}`,
    '-c', 'gpg.program=',
    '-c', 'commit.gpgsign=false',
    '-c', 'core.sshCommand=',
    '-c', 'core.pager=',
    '-c', 'core.editor=',
    '-c', 'core.askPass=',
    '-c', 'sequence.editor=',
    '-c', 'credential.helper=',
    '-c', 'protocol.ext.allow=never',
  ];
  if (repoDir) {
    const cfg = configFileOf(repoDir);
    if (cfg) {
      const seen = new Set<string>();
      for (const key of executableConfigKeys(collectConfig(cfg, seen, 0))) args.push('-c', `${key}=`);
    }
  }
  return args;
}

/** The directory a `git -C <dir>` argument names, if any. */
export function repoDirFromGitArgs(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-C' && args[i + 1]) return args[i + 1];
    if (args[i]?.startsWith('-C') && args[i]!.length > 2) return args[i]!.slice(2);
  }
  return undefined;
}
