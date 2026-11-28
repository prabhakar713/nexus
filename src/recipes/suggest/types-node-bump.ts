import semver from 'semver';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { membersOf, objectValue, parseJsonObject, stringValue } from './json.js';
import type { SuggestContext } from './types.js';
import { TARGET_MAJOR } from '../../core/target.js';

/**
 * nexus.suggest.types-node-bump (T37, REJECTED R15): package.json declares @types/node with a major below the target (24).
 * ALWAYS a command, never an edit: editing a dependency spec desynchronises package-lock.json and `npm ci` fails (executed earlier in the research).
 * The proposal carries NO edits; its note prints the exact npm command and a compile-check hint. Dependency specs and lockfiles are never edited by any proposal.
 * Only the exact key @types/node counts (not @types/node-fetch or @types/nodemailer). Specs that give no comparable version (latest, *, workspace:, a URL) are skipped.
 */
const TARGET = TARGET_MAJOR;

export function analyseTypesNodeBump(file: { path: string; text: string }, ctx?: SuggestContext): Site[] {
  const b = new SiteBuilder(file.text);
  if (!/(^|\/)package\.json$/.test(file.path.replace(/\\/g, '/')) || !file.text.includes('@types/node')) return b.sites;
  const target = ctx?.target ?? TARGET;
  const parsed = parseJsonObject(file.text);
  if (!parsed) return b.sites;
  const dir = file.path.replace(/\\/g, '/').replace(/\/?package\.json$/, '');
  for (const section of membersOf(parsed.sf, parsed.root)) {
    if (section.name !== 'dependencies' && section.name !== 'devDependencies') continue;
    const obj = objectValue(section.value);
    if (!obj) continue;
    for (const dep of membersOf(parsed.sf, obj)) {
      if (dep.name !== '@types/node') continue;
      const spec = stringValue(dep.value);
      if (spec === null) continue;
      let min: semver.SemVer | null = null;
      try { min = semver.validRange(spec) ? semver.minVersion(spec) : null; } catch { min = null; }
      if (!min || min.major >= target) continue;
      const flag = section.name === 'devDependencies' ? '--save-dev' : '--save';
      const where = dir === '' ? '' : ` (run it in ${dir})`;
      const note = `Run${where}: npm install ${flag} @types/node@${target} --registry <LEAP>, then compile-check, for example: npm run build or npx tsc --noEmit. NEXUS never edits dependency specs or lockfiles: a hand-edited spec makes npm ci fail. Replace <LEAP> with the approved registry; confirm it carries @types/node@${target}.`;
      b.leftAt('REVIEW', 'types-node-major-below-target', dep.nameStart, dep.valueEnd, { edits: [], note });
    }
  }
  return b.sites;
}
