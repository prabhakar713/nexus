import { readFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { listMatching } from './files.js';
import type { RecipeContext } from './recipe.js';
import { planProject } from '../commands/project-plan.js';
import { TARGET_MAJOR } from './target.js';

/**
 * Builds the plain project facts recipes may read (RecipeContext). This module reads files, so it lives OUTSIDE the recipe sandbox
 * (src/recipes and src/detect never import it; test/sandbox.test.ts and test/module-boundaries.test.ts enforce that).
 * Nothing here executes project code, and every value is either a plain fact or null ("unknown").
 */

interface PkgFacts { dir: string; type: 'commonjs' | 'module' | null }

function readJson(file: string): Record<string, unknown> | null {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

function lowestVersion(range: unknown): semver.SemVer | null {
  if (typeof range !== 'string') return null;
  try { return semver.minVersion(range); } catch { return null; }
}

export interface ContextOptions {
  /** Explicit effective runtime (an exact semver or a major): the rung being applied, or an operator override. Wins over what the project declares. */
  effectiveNode?: string | null;
  /** Skip reading the declared Node version (faster; effectiveNode stays null unless given). */
  skipDeclared?: boolean;
}

export async function buildRecipeContext(root: string, opts: ContextOptions = {}): Promise<RecipeContext> {
  const abs = path.resolve(root);
  const rootPkg = readJson(path.join(abs, 'package.json'));
  const deps: Record<string, unknown> = { ...(rootPkg?.dependencies as object | undefined), ...(rootPkg?.devDependencies as object | undefined) };
  const ts = lowestVersion(deps['typescript']);
  const types = lowestVersion(deps['@types/node']);

  const pkgFiles = await listMatching(abs, ['**/package.json'], ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**']);
  const pkgs: PkgFacts[] = [];
  for (const rel of pkgFiles) {
    const j = readJson(path.join(abs, rel));
    const t = j?.type;
    pkgs.push({ dir: path.posix.dirname(rel.replace(/\\/g, '/')), type: t === 'module' ? 'module' : t === 'commonjs' ? 'commonjs' : null });
  }
  const moduleSystem = (file: string): 'commonjs' | 'esm' | 'unknown' => {
    const f = file.replace(/\\/g, '/').replace(/^\/+/, '');
    if (/\.(cjs|cts)$/.test(f)) return 'commonjs';
    if (/\.(mjs|mts)$/.test(f)) return 'esm';
    let dir = path.posix.dirname(f);
    for (;;) {
      const p = pkgs.find((x) => x.dir === dir);
      if (p) return p.type === 'module' ? 'esm' : p.type === 'commonjs' ? 'commonjs' : /\.(js|jsx)$/.test(f) ? 'commonjs' : 'unknown';
      if (dir === '.' || dir === '') break;
      dir = path.posix.dirname(dir);
    }
    return 'unknown';
  };

  let effective: string | null = opts.effectiveNode ?? null;
  if (effective === null && !opts.skipDeclared) {
    try {
      const plan = await planProject(abs);
      if ((plan.status === 'ok' || plan.status === 'already-target') && plan.current !== null) effective = `${plan.current}.0.0`;
    } catch { effective = null; }
  }
  if (effective !== null && /^\d+$/.test(effective)) effective = `${effective}.0.0`;
  return {
    target: TARGET_MAJOR,
    effectiveNode: effective,
    typescript: ts ? ts.version : null,
    typesNode: types ? types.major : null,
    moduleSystem,
  };
}
