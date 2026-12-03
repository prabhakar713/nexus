import { lineOfOffset, lineStarts, type Site } from '../../core/edit.js';
import type { RecipeContext } from '../../core/recipe.js';
import { targetOf } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

const SAFE_SUFFIX = new Set(['', '-slim', '-alpine', '-bookworm', '-bookworm-slim']);
const JENKINSFILE_PATH_RE = /(?:^|\/)(?:Jenkinsfile(?:\.[^/]+)?|[^/]+\.jenkinsfile)$/i;
const IMAGE_RE = /\bimage\s+(['"])((?:docker\.io\/)?(?:library\/)?node:([^'"\s]+))\1/g;
const NODEJS_TOOL_RE = /\b(?:nodejs\s+['"][^'"]+['"]|nodejs\s*\()/g;

export function analyseJenkinsfileNodeImage(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const norm = file.path.replace(/\\/g, '/');
  if (!JENKINSFILE_PATH_RE.test(norm)) return [];

  const starts = lineStarts(file.text);
  const target = targetOf(ctx);
  const sites: Site[] = [];

  for (const m of file.text.matchAll(IMAGE_RE)) {
    const fullMatch = m[0]!;
    const fullImage = m[2]!;
    const tag = m[3]!;
    const matchStart = m.index ?? 0;
    const line = lineOfOffset(starts, matchStart);

    if (fullImage.includes('$') || fullImage.includes('@')) {
      sites.push({ confidence: 'REVIEW', reason: 'dynamic-or-digest-jenkins-image', startLine: line, endLine: line, edits: [] });
      continue;
    }

    const tagParts = /^(\d+)(-[A-Za-z0-9._-]+)?$/.exec(tag);
    if (!tagParts) {
      sites.push({ confidence: 'REVIEW', reason: 'non-plain-node-tag', startLine: line, endLine: line, edits: [] });
      continue;
    }
    const major = Number(tagParts[1]);
    if (major >= target) continue;

    const suffix = tagParts[2] ?? '';
    if (!SAFE_SUFFIX.has(suffix)) {
      sites.push({ confidence: 'REVIEW', reason: 'distro-or-alpine-version-suffix', startLine: line, endLine: line, edits: [] });
      continue;
    }

    const colonInMatch = fullMatch.lastIndexOf(':');
    const editStart = matchStart + colonInMatch + 1;
    const editEnd = editStart + tagParts[1]!.length;

    sites.push({
      confidence: 'SAFE',
      reason: 'jenkinsfile-node-image',
      startLine: line,
      endLine: line,
      edits: [{ start: editStart, end: editEnd, text: String(target) }],
    });
  }

  for (const m of file.text.matchAll(NODEJS_TOOL_RE)) {
    const line = lineOfOffset(starts, m.index ?? 0);
    sites.push({
      confidence: 'REVIEW',
      reason: 'jenkins-nodejs-tool-config',
      startLine: line,
      endLine: line,
      edits: [],
    });
  }

  return sites.sort((a, b) => a.startLine - b.startLine);
}

export const jenkinsfileNodeImageRecipe = defineConfigRecipe(
  {
    id: 'nexus.config.jenkinsfile-node-image',
    description:
      'Upgrade plain official `node:<major>` Docker images in Jenkinsfile to Node 24 and flag `nodejs` tool declarations for review (adapted from OpenRewrite rewrite-jenkins).',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
    files: ['Jenkinsfile', 'Jenkinsfile.*', '**/Jenkinsfile', '**/Jenkinsfile.*', '**/*.jenkinsfile'],
  },
  analyseJenkinsfileNodeImage,
);
