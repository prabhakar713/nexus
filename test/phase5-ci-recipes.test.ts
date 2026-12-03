import { describe, it, expect } from 'vitest';
import { applyEdits } from '../src/core/edit.js';
import { resolveRecipes } from '../src/recipes/all.js';
import type { ConfigRecipe } from '../src/recipes/config/types.js';
import { gitlabCiNodeImageRecipe } from '../src/recipes/config/gitlab-ci-node-image.js';
import { githubActionNodeRuntimeRecipe } from '../src/recipes/config/github-action-node-runtime.js';

function applyConfig(recipe: ConfigRecipe, filePath: string, text: string) {
  const sites = recipe.analyse({ path: filePath, text });
  const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
  return { after: applyEdits(text, safe), sites };
}

describe('Phase 5: rewrite-gitlab & rewrite-github-actions CI/CD recipes', () => {
  it('T70: upgrades plain GitLab CI node images to 24 and leaves variables/digests/node24 alone', () => {
    const before = [
      'image: node:18-alpine',
      'test_job:',
      '  image:',
      '    name: node:20-slim',
      'custom_job:',
      '  image: $CI_NODE_IMAGE',
      'pinned_job:',
      '  image: node:18@sha256:abcdef123456',
      'already_24:',
      '  image: node:24-alpine',
    ].join('\r\n');

    const { after, sites } = applyConfig(gitlabCiNodeImageRecipe, '.gitlab-ci.yml', before);
    expect(sites.filter((s) => s.confidence === 'SAFE')).toHaveLength(2);
    expect(sites.some((s) => s.confidence === 'REVIEW')).toBe(true);
    expect(after).toBe([
      'image: node:24-alpine',
      'test_job:',
      '  image:',
      '    name: node:24-slim',
      'custom_job:',
      '  image: $CI_NODE_IMAGE',
      'pinned_job:',
      '  image: node:18@sha256:abcdef123456',
      'already_24:',
      '  image: node:24-alpine',
    ].join('\r\n'));

    expect(applyConfig(gitlabCiNodeImageRecipe, '.gitlab-ci.yml', after).after).toBe(after);
  });

  it('T71: upgrades actions/setup-node@v1..v3 to @v4 and flags deprecated action.yml node12/node16', () => {
    const workflow = [
      'jobs:',
      '  build:',
      '    steps:',
      '      - uses: actions/setup-node@v3',
      '      - uses: actions/setup-node@v2.5.1',
      '      - uses: actions/setup-node@v4',
      '      - uses: actions/setup-node@0123456789abcdef0123456789abcdef01234567',
    ].join('\n');

    const { after, sites } = applyConfig(githubActionNodeRuntimeRecipe, '.github/workflows/ci.yml', workflow);
    expect(sites.filter((s) => s.confidence === 'SAFE')).toHaveLength(2);
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason === 'sha-pinned-action')).toBe(true);
    expect(after).toBe([
      'jobs:',
      '  build:',
      '    steps:',
      '      - uses: actions/setup-node@v4',
      '      - uses: actions/setup-node@v4',
      '      - uses: actions/setup-node@v4',
      '      - uses: actions/setup-node@0123456789abcdef0123456789abcdef01234567',
    ].join('\n'));

    expect(applyConfig(githubActionNodeRuntimeRecipe, '.github/workflows/ci.yml', after).after).toBe(after);

    const actionDef = ['name: Legacy', 'runs:', '  using: node16', '  main: dist/index.js'].join('\n');
    const actionRes = applyConfig(githubActionNodeRuntimeRecipe, 'action.yml', actionDef);
    expect(actionRes.after).toBe(actionDef);
    expect(actionRes.sites).toHaveLength(1);
    expect(actionRes.sites[0]!.confidence).toBe('REVIEW');
    expect(actionRes.sites[0]!.reason).toBe('deprecated-github-action-node-runtime');
  });

  it('registers both Phase 5 config recipes in OPT_IN_CONFIG_RECIPES', () => {
    const resolved = resolveRecipes([
      'nexus.config.gitlab-ci-node-image',
      'nexus.config.github-action-node-runtime',
    ]);
    expect(resolved.code).toEqual([]);
    expect(resolved.config).toHaveLength(2);
  });
});
