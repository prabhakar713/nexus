import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { ConfigSites, stageOf } from './shared.js';
import { collectFlagHits, planRemovals, type FlagHit } from './flags.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.node-flags-hygiene (T36): flags that Node 24 still ACCEPTS but that do nothing, because the feature they switched on is on by
 * default (executed on v24.22.3: each exits 0). Removing them is hygiene and happens only at the final stage; on an older Node some of them
 * (--experimental-fetch on 16, --experimental-modules on 12) are still required, so nothing is touched at a rung.
 * --experimental-vm-modules (Jest ESM) and --experimental-wasm-modules are still real flags on 24 and are never listed here.
 * Only command-line flags in a node command are read (package.json scripts, Dockerfile CMD / ENTRYPOINT / RUN); NODE_OPTIONS values are left alone.
 */
export const INERT_FLAGS: readonly string[] = [
  '--experimental-modules', '--experimental-json-modules', '--experimental-top-level-await', '--experimental-abortcontroller', '--experimental-fetch',
  '--experimental-global-webcrypto', '--experimental-global-customevent', '--experimental-worker', '--experimental-report', '--experimental-repl-await',
];

export function analyseNodeFlagsHygiene(file: ConfigFile, ctx?: RecipeContext): Site[] {
  if (stageOf(ctx) !== 'final') return [];
  const hits = collectFlagHits(file).filter((h): h is FlagHit => h.kind !== 'node-options' && !h.hasValue && !h.quoted && INERT_FLAGS.includes(h.name));
  if (hits.length === 0) return [];
  const b = new ConfigSites(file.text);
  const ranges = planRemovals(hits);
  hits.forEach((h, i) => {
    const r = ranges[i];
    if (!r) { b.review('removal-not-provable', h.start, h.end); return; }
    b.safe('remove-inert-flag', [{ start: r.start, end: r.end, text: '' }]);
  });
  return b.result();
}

export const nodeFlagsHygieneRecipe = defineConfigRecipe({
  id: 'nexus.cfg.node-flags-hygiene',
  description: 'Flags that Node 24 accepts but that do nothing because the feature is on by default (--experimental-modules, --experimental-json-modules, --experimental-top-level-await, --experimental-abortcontroller, --experimental-fetch, --experimental-global-webcrypto, --experimental-global-customevent, --experimental-worker, --experimental-report, --experimental-repl-await) are removed from node commands in package.json scripts and Dockerfile CMD, ENTRYPOINT and RUN. Final stage only: on an older Node some of them are still required. Flags still needed on 24 (--experimental-vm-modules, --experimental-wasm-modules) are never touched.',
  appliesTo: 24,
  risk: 'low',
  bankingSensitive: false,
  affects: [14, 16, 18],
  files: ['**/package.json', '**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile'],
}, analyseNodeFlagsHygiene);
