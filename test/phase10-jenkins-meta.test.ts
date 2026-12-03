import { describe, it, expect } from 'vitest';
import { applyEdits } from '../src/core/edit.js';
import { allRecipeMetas, optInRecipeMetas, resolveRecipes } from '../src/recipes/all.js';
import { jenkinsfileNodeImageRecipe } from '../src/recipes/config/jenkinsfile-node-image.js';
import { lintRecipeRegistry } from '../src/recipes/meta-lint.js';

describe('Phase 10: rewrite-jenkins & rewrite-rewrite meta-linter', () => {
  it('T81: upgrades plain node images in Jenkinsfile and flags tools { nodejs } as REVIEW', () => {
    const before = [
      'pipeline {',
      "  agent { docker { image 'node:18-alpine' } }",
      '  tools {',
      "    nodejs 'node-18'",
      '  }',
      '  stages {',
      "    stage('Test') {",
      '      agent { docker { image "node:20-slim" } }',
      "      steps { sh 'npm test' }",
      '    }',
      '  }',
      '}',
    ].join('\r\n');

    const sites = jenkinsfileNodeImageRecipe.analyse({ path: 'Jenkinsfile', text: before });
    const safe = sites.filter((s) => s.confidence === 'SAFE').flatMap((s) => s.edits);
    const after = applyEdits(before, safe);

    expect(sites.filter((s) => s.confidence === 'SAFE')).toHaveLength(2);
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason === 'jenkins-nodejs-tool-config')).toBe(true);
    expect(after).toBe([
      'pipeline {',
      "  agent { docker { image 'node:24-alpine' } }",
      '  tools {',
      "    nodejs 'node-18'",
      '  }',
      '  stages {',
      "    stage('Test') {",
      '      agent { docker { image "node:24-slim" } }',
      "      steps { sh 'npm test' }",
      '    }',
      '  }',
      '}',
    ].join('\r\n'));

    const second = jenkinsfileNodeImageRecipe.analyse({ path: 'Jenkinsfile', text: after });
    expect(second.filter((s) => s.confidence === 'SAFE')).toHaveLength(0);
    expect(resolveRecipes(['nexus.config.jenkinsfile-node-image']).config).toHaveLength(1);
  });

  it('T82: validates recipe registry metadata and catches duplicate IDs or missing trailing periods', () => {
    const valid = lintRecipeRegistry([...allRecipeMetas(), ...optInRecipeMetas()]);
    expect(valid.issues).toEqual([]);

    const bad = lintRecipeRegistry([
      { id: 'dup.id', description: 'Valid description.', appliesTo: 24 },
      { id: 'dup.id', description: 'Missing period', appliesTo: 0 },
    ]);
    expect(bad.issues.some((i) => i.code === 'DUPLICATE_RECIPE_ID')).toBe(true);
    expect(bad.issues.some((i) => i.code === 'DESCRIPTION_NO_PERIOD')).toBe(true);
    expect(bad.issues.some((i) => i.code === 'INVALID_APPLIES_TO')).toBe(true);
  });
});
