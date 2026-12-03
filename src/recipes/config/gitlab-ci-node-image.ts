import { isMap, isScalar, parseAllDocuments, visit, type Scalar } from 'yaml';
import { lineOfOffset, lineStarts, type Site } from '../../core/edit.js';
import type { RecipeContext } from '../../core/recipe.js';
import { targetOf } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

const SAFE_SUFFIX = new Set(['', '-slim', '-alpine', '-bookworm', '-bookworm-slim']);
const OFFICIAL_NODE_RE = /^(docker\.io\/)?(library\/)?node$/;

function judgeImageScalar(
  rawValue: string,
  scalarStart: number,
  rawToken: string,
  line: number,
  target: number,
): Site | null {
  if (rawValue.includes('$')) {
    return { confidence: 'REVIEW', reason: 'variable-image-ref', startLine: line, endLine: line, edits: [] };
  }
  const atIdx = rawValue.indexOf('@');
  if (atIdx >= 0) {
    const base = rawValue.slice(0, atIdx);
    if (OFFICIAL_NODE_RE.test(base.split(':')[0] ?? '')) {
      return { confidence: 'REVIEW', reason: 'digest-pinned-image', startLine: line, endLine: line, edits: [] };
    }
    return null;
  }

  const colonIdx = rawValue.indexOf(':');
  if (colonIdx < 0) return null;
  const imageName = rawValue.slice(0, colonIdx);
  if (!OFFICIAL_NODE_RE.test(imageName)) return null;

  const tag = rawValue.slice(colonIdx + 1);
  const m = /^(\d+)(-[A-Za-z0-9._-]+)?$/.exec(tag);
  if (!m) {
    return { confidence: 'REVIEW', reason: 'non-plain-node-tag', startLine: line, endLine: line, edits: [] };
  }
  const major = Number(m[1]);
  if (major >= target) return null;

  const suffix = m[2] ?? '';
  if (!SAFE_SUFFIX.has(suffix)) {
    return { confidence: 'REVIEW', reason: 'distro-or-alpine-version-suffix', startLine: line, endLine: line, edits: [] };
  }

  const tagOffsetInToken = rawToken.indexOf(rawValue) + colonIdx + 1;
  const editStart = scalarStart + tagOffsetInToken;
  const editEnd = editStart + m[1]!.length;

  return {
    confidence: 'SAFE',
    reason: 'gitlab-ci-node-image',
    startLine: line,
    endLine: line,
    edits: [{ start: editStart, end: editEnd, text: String(target) }],
  };
}

export function analyseGitlabCiNodeImage(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const norm = file.path.replace(/\\/g, '/');
  if (!/(?:^|\/)\.gitlab-ci\.ya?ml$/i.test(norm)) return [];

  let docs;
  try {
    docs = parseAllDocuments(file.text);
  } catch {
    return [];
  }

  const starts = lineStarts(file.text);
  const target = targetOf(ctx);
  const sites: Site[] = [];

  for (const doc of docs) {
    if (doc.errors.length > 0 || !doc.contents) continue;
    visit(doc, {
      Pair(_key, pair) {
        if (!isScalar(pair.key) || pair.key.value !== 'image') return;
        let targetScalar: Scalar | null = null;
        if (isScalar(pair.value)) {
          targetScalar = pair.value;
        } else if (isMap(pair.value)) {
          for (const item of pair.value.items) {
            if (isScalar(item.key) && item.key.value === 'name' && isScalar(item.value)) {
              targetScalar = item.value;
              break;
            }
          }
        }
        if (!targetScalar || !isScalar(targetScalar) || typeof targetScalar.value !== 'string' || !targetScalar.range) {
          return;
        }
        const [start, valueEnd] = targetScalar.range;
        const rawToken = file.text.slice(start, valueEnd);
        const line = lineOfOffset(starts, start);
        const site = judgeImageScalar(targetScalar.value, start, rawToken, line, target);
        if (site) sites.push(site);
      },
    });
  }

  return sites;
}

export const gitlabCiNodeImageRecipe = defineConfigRecipe(
  {
    id: 'nexus.config.gitlab-ci-node-image',
    description:
      'Upgrade plain official `node:<major>` images in `.gitlab-ci.yml` to target Node 24 (adapted from OpenRewrite rewrite-gitlab).',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
    files: ['.gitlab-ci.yml', '.gitlab-ci.yaml', '**/.gitlab-ci.yml', '**/.gitlab-ci.yaml'],
  },
  analyseGitlabCiNodeImage,
);
