/**
 * T38: the Node.js flags that Node 24.22.3 rejected at start-up in the executed experiment
 * (research/capability-design/recipes/experiments/flags.out: exit code 9, "bad option" or "invalid negation", on the command line and in
 * NODE_OPTIONS). Used by NX-R056 in source code (t38-checks.ts) and in configuration text (t38-config-rules.ts).
 * Only flags with an executed exit 9 are listed; a flag that was accepted there (for example --openssl-legacy-provider, --tls-min-v1.0,
 * --experimental-specifier-resolution) is never listed, and --experimental-loader is not listed because its executed exit code was 1 for a
 * missing file, which says nothing about the flag.
 */
export const REMOVED_NODE24_FLAGS: readonly string[] = [
  '--trace-atomics-wait',
  '--no-experimental-fetch',
  '--no-experimental-global-customevent',
  '--no-experimental-global-webcrypto',
  '--experimental-permission',
  '--harmony-top-level-await',
  '--harmony-weak-refs',
  '--experimental-policy',
  '--experimental-network-imports',
  '--experimental-default-type',
  '--experimental-async-context-frame',
  '--harmony-import-assertions',
  '--experimental-import-assertions',
];

/** The flags NX-R044 (config-rules.ts) already reports in PM2 and compose files; NX-R056 skips them there so a line is not reported twice. */
export const REPORTED_BY_NX_R044: readonly string[] = [
  '--trace-atomics-wait', '--no-experimental-fetch', '--no-experimental-global-customevent', '--no-experimental-global-webcrypto', '--experimental-permission',
];

const FLAG_SET = new Set(REMOVED_NODE24_FLAGS);

/** The removed flags named in one piece of text (a command line, a NODE_OPTIONS value, an execArgv element). `--flag=value` counts as `--flag`. */
export function flagsIn(text: string, skip: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const token of text.split(/[\s,"'`[\]()]+/)) {
    if (!token.startsWith('--')) continue;
    const name = token.split('=')[0]!;
    if (FLAG_SET.has(name) && !skip.includes(name) && !out.includes(name)) out.push(name);
  }
  return out;
}
