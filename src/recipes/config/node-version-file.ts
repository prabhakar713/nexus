import { resolveDeclared } from '../../core/node-version.js';
import { planVersionLiteral } from '../../core/runtime-bump.js';
import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { baseName, codenameMajor, ConfigSites, LTS_CODENAMES, physicalLines, pinOf, targetOf } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.node-version-file (T36): .nvmrc and .node-version name the Node a developer or CI machine uses.
 * Only the FIRST significant line counts (a blank line or a # comment line is skipped; a trailing # comment is kept).
 * - a major literal (18, v18, 18.x) becomes the target major (the v prefix and the x-range shape are kept);
 * - an exact version (v16.20.2) becomes the bank-approved pin when ctx.pin is set, else REVIEW; NEXUS never invents a release;
 * - lts/<codename> of an older line becomes lts/<target codename>;
 * - lts/*, lts/-1 and anything that is not a version are REVIEW; node, stable, latest, current are left alone (they already float to the newest).
 */
export function analyseNodeVersionFile(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const base = baseName(file.path);
  if (base !== '.nvmrc' && base !== '.node-version') return [];
  const b = new ConfigSites(file.text);
  const target = targetOf(ctx);
  const pin = pinOf(ctx);
  for (const line of physicalLines(file.text)) {
    const content = line.raw.replace(/^\uFEFF/, '');
    const lead = line.raw.length - content.length;
    const hash = content.indexOf('#');
    const code = hash >= 0 ? content.slice(0, hash) : content;
    if (code.trim() === '') continue; // blank or comment line
    const m = /^(\s*)(\S+)(\s*)$/.exec(code);
    if (!m) { b.review('floating-or-unparseable', line.start, line.end); break; }
    const start = line.start + lead + m[1]!.length;
    const end = start + m[2]!.length;
    classify(b, m[2]!, start, end, target, pin);
    break; // only the first significant line counts
  }
  return b.result();
}

function classify(b: ConfigSites, token: string, start: number, end: number, target: number, pin: string | null): void {
  const lts = /^(lts\/)([A-Za-z]+)$/i.exec(token);
  if (lts) {
    const major = codenameMajor(lts[2]!);
    const wanted = LTS_CODENAMES[target];
    if (major === null) { b.review('floating-or-unparseable', start, end); return; }
    if (major >= target) return;
    if (!wanted) { b.review('lts-target-has-no-codename', start, end); return; }
    const at = start + lts[1]!.length;
    b.safe('lts-codename', [{ start: at, end, text: wanted }]);
    return;
  }
  if (/^lts\/(\*|-\d+)$/i.test(token)) { b.review('floating-lts-alias', start, end); return; }
  if (/^(node|stable|latest|current|unstable)$/i.test(token)) return; // always the newest line
  const p = planVersionLiteral(token, pin, target);
  if (p === null) {
    const r = resolveDeclared(token);
    if (r.major !== null && r.major < target) b.review('not-a-plain-literal', start, end);
    else if (!/^v?\d+/.test(token)) b.review('floating-or-unparseable', start, end);
    return;
  }
  if ('review' in p) { b.review('exact-pin-needs-approved-version', start, end); return; }
  b.safe('version-file', [{ start, end, text: p.replacement }]);
}

export const nodeVersionFileRecipe = defineConfigRecipe({
  id: 'nexus.cfg.node-version-file',
  description: '.nvmrc and .node-version: the first significant line (blank and # comment lines are skipped) moves to Node 24. A major literal (18, v18, 18.x) becomes 24 and keeps its v prefix; an exact version becomes the bank-approved pin only when one is given (ctx.pin), else REVIEW; lts/<older codename> becomes lts/krypton. lts/*, lts/-1 and other aliases are REVIEW. CRLF and a byte-order mark are kept. Verify that the bank nvm mirror knows the alias.',
  appliesTo: 24,
  risk: 'low',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: ['**/.nvmrc', '**/.node-version'],
}, analyseNodeVersionFile);
