import { isMap, isScalar, isSeq, parseAllDocuments, visit, type Scalar } from 'yaml';
import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { planVersionLiteral } from '../../core/runtime-bump.js';
import { resolveDeclared } from '../../core/node-version.js';
import { codenameMajor, ConfigSites, pinOf, targetOf } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.github-setup-node (T36): the actions/setup-node step's `with.node-version` in GitHub Actions workflows and composite actions.
 *  - a plain literal (18, '18', "20.x") becomes the target major and keeps its quotes and its .x shape;
 *  - an exact version (18.19.0) becomes ctx.pin, else REVIEW;
 *  - a list (flow or block sequence), a ${{ }} expression, an lts/<codename> alias and anything else that is not a plain version are REVIEW;
 *  - a strategy.matrix list of old versions (node-version, node, node_version) is REVIEW: the test matrix is a decision;
 *  - node-version-file is another recipe's concern (.nvmrc), and any other action with a node-version input is a lookalike and is untouched.
 */
export function analyseGithubSetupNode(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const text = file.text;
  const b = new ConfigSites(text);
  const target = targetOf(ctx);
  const pin = pinOf(ctx);
  const docs = parseAllDocuments(text);
  const list = Array.isArray(docs) ? docs : [docs];
  if (list.some((d) => d.errors.length > 0)) return [];

  const versionNode = (node: unknown): void => {
    if (isSeq(node)) { if (node.range) b.review('version-list-is-a-test-matrix', node.range[0], node.range[1]); return; }
    if (!isScalar(node) || !node.range) return;
    const [from, to] = (node as Scalar).range!;
    const raw = text.slice(from, to);
    const quote = /^(['"])([\s\S]*)\1$/.exec(raw);
    const innerText = quote ? quote[2]! : raw;
    if (innerText.includes('${{')) { b.review('expression', from, to); return; }
    const p = planVersionLiteral(innerText, pin, target);
    if (p === null) {
      const lts = /^lts\/([A-Za-z]+)$/i.exec(innerText);
      if (lts) { const m = codenameMajor(lts[1]!); if (m !== null && m < target) b.review('not-a-plain-version', from, to); return; }
      const r = resolveDeclared(innerText);
      if (r.major !== null && r.major < target) b.review('not-a-plain-version', from, to);
      return;
    }
    if ('review' in p) { b.review('exact-pin-needs-approved-version', from, to); return; }
    const q = quote ? quote[1]! : '';
    b.safe('setup-node-version', [{ start: from + q.length, end: to - q.length, text: p.replacement }]);
  };

  for (const doc of list) {
    visit(doc, {
      Map(_key, map) {
        const uses = map.get('uses', true);
        if (isScalar(uses) && typeof uses.value === 'string' && /^actions\/setup-node@/.test(uses.value)) {
          const w = map.get('with', true);
          if (isMap(w)) { const v = w.get('node-version', true); if (v !== undefined) versionNode(v); }
        }
        const matrix = map.get('strategy', true);
        if (isMap(matrix)) {
          const m = matrix.get('matrix', true);
          if (isMap(m)) {
            for (const key of ['node-version', 'node', 'node_version']) {
              const l = m.get(key, true);
              if (!isSeq(l) || !l.range) continue;
              const old = l.items.some((i) => isScalar(i) && (r(i.value) ?? target) < target);
              if (old) b.review('version-list-is-a-test-matrix', l.range[0], l.range[1]);
            }
          }
        }
      },
    });
  }
  return b.result();
}

function r(value: unknown): number | null {
  return resolveDeclared(String(value)).major;
}

export const githubSetupNodeRecipe = defineConfigRecipe({
  id: 'nexus.cfg.github-setup-node',
  description: 'GitHub Actions: the node-version of an actions/setup-node step (workflows and composite actions) moves to Node 24, keeping its quotes and its .x shape. An exact version becomes the bank-approved pin only when one is given, else REVIEW. A version list, a ${{ }} expression, an lts/<codename> alias, a strategy.matrix list of old versions and any value that is not a plain version are REVIEW and left unchanged (a test matrix is a decision). node-version-file is not touched, and another action with a node-version input is a lookalike.',
  appliesTo: 24,
  risk: 'low',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: ['**/.github/workflows/*.yml', '**/.github/workflows/*.yaml', '**/.github/actions/**/action.yml', '**/.github/actions/**/action.yaml'],
}, analyseGithubSetupNode);
