import { isScalar, parseAllDocuments, visit } from 'yaml';
import { lineOfOffset, lineStarts, type Site } from '../../core/edit.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

const SETUP_NODE_RE = /^actions\/setup-node@(.+)$/;
const TARGET_ACTION_MAJOR = 4;

export function analyseGithubActionNodeRuntime(file: ConfigFile): Site[] {
  const norm = file.path.replace(/\\/g, '/');
  const isWorkflow = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(norm);
  const isActionDef = /(?:^|\/)action\.ya?ml$/i.test(norm);
  if (!isWorkflow && !isActionDef) return [];

  let docs;
  try {
    docs = parseAllDocuments(file.text);
  } catch {
    return [];
  }

  const starts = lineStarts(file.text);
  const sites: Site[] = [];

  for (const doc of docs) {
    if (doc.errors.length > 0 || !doc.contents) continue;
    visit(doc, {
      Pair(_key, pair) {
        if (!isScalar(pair.key) || !isScalar(pair.value) || typeof pair.value.value !== 'string' || !pair.value.range) {
          return;
        }
        const keyName = String(pair.key.value);
        const val = pair.value.value;
        const [start, valueEnd] = pair.value.range;
        const rawToken = file.text.slice(start, valueEnd);
        const line = lineOfOffset(starts, start);

        if (isWorkflow && keyName === 'uses') {
          const m = SETUP_NODE_RE.exec(val);
          if (!m) return;
          const ref = m[1]!;
          if (/^[0-9a-f]{40}$/i.test(ref)) {
            sites.push({ confidence: 'REVIEW', reason: 'sha-pinned-action', startLine: line, endLine: line, edits: [] });
            return;
          }
          const ver = /^v(\d+)(?:\.\d+\.\d+)?$/.exec(ref);
          if (!ver) {
            sites.push({ confidence: 'REVIEW', reason: 'non-semver-action-ref', startLine: line, endLine: line, edits: [] });
            return;
          }
          if (Number(ver[1]) >= TARGET_ACTION_MAJOR) return;

          const atOffset = rawToken.indexOf(val) + 'actions/setup-node@'.length;
          const editStart = start + atOffset;
          const editEnd = editStart + ref.length;
          sites.push({
            confidence: 'SAFE',
            reason: 'upgrade-setup-node-action',
            startLine: line,
            endLine: line,
            edits: [{ start: editStart, end: editEnd, text: `v${TARGET_ACTION_MAJOR}` }],
          });
        } else if (isActionDef && keyName === 'using' && (val === 'node12' || val === 'node16')) {
          sites.push({
            confidence: 'REVIEW',
            reason: 'deprecated-github-action-node-runtime',
            startLine: line,
            endLine: line,
            edits: [],
          });
        }
      },
    });
  }

  return sites;
}

export const githubActionNodeRuntimeRecipe = defineConfigRecipe(
  {
    id: 'nexus.config.github-action-node-runtime',
    description:
      'Upgrade `actions/setup-node@v1..v3` to `@v4` in GitHub workflows and flag deprecated `runs.using: node12|node16` in `action.yml` (adapted from OpenRewrite rewrite-github-actions).',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
    files: ['.github/workflows/*.yml', '.github/workflows/*.yaml', 'action.yml', 'action.yaml', '**/action.yml', '**/action.yaml'],
  },
  analyseGithubActionNodeRuntime,
);
