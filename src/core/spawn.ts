/**
 * Spawn helper (T51, UX design 08 section 7 and 06 section 6).
 * On Windows a `.cmd` or `.bat` file (npm.cmd) cannot be started with `shell: false` on current Node (it fails with EINVAL since the 2024
 * hardening of batch-file spawning). The safe way is `cmd.exe /d /s /c "<file> <args>"` with every argument checked against a strict
 * allow-list, so no shell metacharacter can ever reach cmd.exe. On every other platform, and for `.exe` files on Windows, the program is
 * started directly with an argument array and no shell.
 * Pure: it only decides the command line. It never starts a process itself, so tests can check it with a fake platform.
 */
export interface SpawnSpec {
  command: string;
  args: string[];
  /** True only for the cmd.exe form: Node must not add its own quoting. */
  windowsVerbatimArguments: boolean;
}

const SAFE_ARG = /^[A-Za-z0-9._:=@/+-]+$/;
/** Characters cmd.exe treats as syntax even inside quotes, or that could end the quoted file name. */
const UNSAFE_IN_PATH = /["%&|<>^\r\n!]/;

export function isBatchFile(bin: string): boolean {
  return /\.(cmd|bat)$/i.test(bin);
}

export function resolveSpawn(bin: string, args: string[], platform: NodeJS.Platform = process.platform, comSpec = 'cmd.exe'): SpawnSpec {
  if (platform !== 'win32' || !isBatchFile(bin)) return { command: bin, args, windowsVerbatimArguments: false };
  if (UNSAFE_IN_PATH.test(bin)) throw new Error('refusing to start a batch file whose path contains a shell metacharacter');
  for (const a of args) {
    if (!SAFE_ARG.test(a)) throw new Error('refusing to pass an argument with shell metacharacters to cmd.exe');
  }
  const line = `"${bin}"${args.length ? ' ' + args.join(' ') : ''}`;
  // /s makes cmd strip exactly the outer pair of quotes, so a quoted program path with spaces keeps working.
  return { command: comSpec, args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}
