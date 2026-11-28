import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { ConfigSites, stageOf } from './shared.js';
import { collectFlagHits, planRemovals, type FlagHit } from './flags.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.node-flags (T36): Node.js command-line flags that make Node 24 exit at start-up ("node: bad option", exit 9; executed on v24.22.3).
 *  - REMOVE (SAFE, final stage): --trace-atomics-wait, --harmony-top-level-await, --harmony-weak-refs. The two harmony flags only switched on
 *    what V8 now ships by default; --trace-atomics-wait was a tracing aid. Removal is the only way to start on 24.
 *  - RENAME (SAFE, final stage): --experimental-permission becomes --permission (24 rejects the old name and accepts the new one).
 *  - REVIEW: flags that also crash 24 or hide a real problem, where removal CHANGES behaviour (--no-experimental-fetch re-enables fetch,
 *    --openssl-legacy-provider hides ERR_OSSL_EVP_UNSUPPORTED, loaders, network imports, policy ...). Reported, never edited.
 * At a rung (an intermediate hop) every change is REVIEW with reason stage-not-final: on the older Node the flag still works and removing it could break the service.
 * Where it looks: package.json scripts, Dockerfile CMD / ENTRYPOINT / RUN / ENV (shell form, exec form and NODE_OPTIONS), only where Node itself reads a flag.
 */
export const DEAD_FLAGS: readonly string[] = ['--trace-atomics-wait', '--harmony-top-level-await', '--harmony-weak-refs'];
export const RENAMED_FLAGS: Readonly<Record<string, string>> = { '--experimental-permission': '--permission' };
export const REVIEW_FLAGS: readonly string[] = [
  '--harmony-import-assertions', '--experimental-import-assertions', '--experimental-policy', '--experimental-network-imports', '--experimental-default-type',
  '--no-experimental-fetch', '--no-experimental-global-customevent', '--no-experimental-global-webcrypto', '--experimental-specifier-resolution',
  '--es-module-specifier-resolution', '--openssl-legacy-provider', '--experimental-loader', '--loader', '--tls-min-v1.0', '--tls-min-v1.1', '--insecure-http-parser',
];

export function analyseNodeFlags(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const hits = collectFlagHits(file);
  if (hits.length === 0) return [];
  const b = new ConfigSites(file.text);
  const final = stageOf(ctx) === 'final';
  const removable: FlagHit[] = [];
  for (const h of hits) {
    if (DEAD_FLAGS.includes(h.name)) {
      if (h.hasValue || h.quoted) b.review('flag-not-plain', h.start, h.end);
      else if (!final) b.review('stage-not-final', h.start, h.end);
      else removable.push(h);
    } else if (h.name in RENAMED_FLAGS) {
      if (h.hasValue || h.quoted) b.review('flag-not-plain', h.start, h.end);
      else if (!final) b.review('stage-not-final', h.start, h.end);
      else b.safe('rename-flag', [{ start: h.start, end: h.end, text: RENAMED_FLAGS[h.name]! }]);
    } else if (REVIEW_FLAGS.includes(h.name)) {
      b.review('flag-needs-a-decision:' + h.name, h.start, h.end);
    }
  }
  const ranges = planRemovals(removable);
  removable.forEach((h, i) => {
    const r = ranges[i];
    if (!r) { b.review(h.kind === 'node-options' ? 'removal-empties-value' : 'removal-not-provable', h.start, h.end); return; }
    b.safe(h.kind === 'exec' ? 'remove-dead-flag-exec-form' : 'remove-dead-flag', [{ start: r.start, end: r.end, text: '' }]);
  });
  return b.result();
}

export const nodeFlagsRecipe = defineConfigRecipe({
  id: 'nexus.cfg.node-flags',
  description: 'Node command-line flags that make Node 24 exit at start-up ("bad option", exit 9). At the final stage: --trace-atomics-wait, --harmony-top-level-await and --harmony-weak-refs are removed and --experimental-permission becomes --permission, in package.json scripts and in Dockerfile CMD, ENTRYPOINT, RUN and ENV (shell form, exec form and NODE_OPTIONS). Flags where removal changes behaviour (--no-experimental-fetch, --openssl-legacy-provider, --loader, network imports, policy, import-assertion flags ...) are REVIEW and never edited. A flag after the script name is an argument of the script and is not touched. Before the final stage every change is REVIEW (the older Node still needs the flag).',
  appliesTo: 24,
  risk: 'medium',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: ['**/package.json', '**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile'],
}, analyseNodeFlags);
