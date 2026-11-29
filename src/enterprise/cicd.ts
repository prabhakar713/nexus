/**
 * CI/CD & Enterprise Automation Templates + PR Report Generator (Phase 8).
 *
 * Supports GitHub Actions, Jenkins, GitLab CI, Azure DevOps, and Generic CI runners.
 * Enforces headless JSON output, dry-run preview, strict exit codes, approval gates,
 * and NEVER automatically pushes changes or merges branches.
 */

import type { MigrationExecutionPlan } from '../intelligence/migration-planner.js';

export type CiCdProvider = 'github-actions' | 'jenkins' | 'gitlab-ci' | 'azure-devops' | 'bitbucket-pipelines' | 'generic';

export function generateCiCdTemplate(provider: CiCdProvider, targetMajor = 24): string {
  switch (provider) {
    case 'github-actions':
      return [
        'name: NEXUS Node.js Migration Check',
        'on:',
        '  pull_request:',
        '  workflow_dispatch:',
        'jobs:',
        '  nexus-migration-gate:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        `      - uses: actions/setup-node@v4`,
        '        with:',
        `          node-version: '${targetMajor}'`,
        '      - run: npx enbd-nexus detect . --format json > nexus-detect.json',
        '      - run: npx enbd-nexus run . --check --format json > nexus-preview.json',
        '      - uses: actions/upload-artifact@v4',
        '        with:',
        '          name: nexus-migration-artifacts',
        '          path: nexus-*.json',
      ].join('\n') + '\n';

    case 'jenkins':
      return [
        'pipeline {',
        '  agent any',
        '  stages {',
        "    stage('NEXUS Dry-Run & Plan') {",
        '      steps {',
        "        sh 'npx enbd-nexus detect . --format json > nexus-detect.json'",
        "        sh 'npx enbd-nexus run . --check --format json > nexus-preview.json'",
        '      }',
        '    }',
        "    stage('Approval Gate') {",
        '      steps {',
        "        input message: 'Approve Node.js migration changes before local apply?'",
        '      }',
        '    }',
        '  }',
        '  post {',
        '    always {',
        "      archiveArtifacts artifacts: 'nexus-*.json', allowEmptyArchive: true",
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n';

    case 'gitlab-ci':
      return [
        'nexus_migration_check:',
        `  image: node:${targetMajor}-slim`,
        '  stage: test',
        '  script:',
        '    - npx enbd-nexus detect . --format json > nexus-detect.json',
        '    - npx enbd-nexus run . --check --format json > nexus-preview.json',
        '  artifacts:',
        '    when: always',
        '    paths:',
        '      - nexus-*.json',
      ].join('\n') + '\n';

    case 'azure-devops':
      return [
        'trigger: none',
        'pool:',
        '  vmImage: ubuntu-latest',
        'steps:',
        '  - task: NodeTool@0',
        '    inputs:',
        `      versionSpec: '${targetMajor}.x'`,
        '  - script: npx enbd-nexus detect . --format json > $(Build.ArtifactStagingDirectory)/nexus-detect.json',
        '    displayName: NEXUS Detect',
        '  - script: npx enbd-nexus run . --check --format json > $(Build.ArtifactStagingDirectory)/nexus-preview.json',
        '    displayName: NEXUS Dry-Run Gate',
        '  - task: PublishBuildArtifacts@1',
        '    inputs:',
        '      PathtoPublish: $(Build.ArtifactStagingDirectory)',
        '      ArtifactName: nexus-migration-artifacts',
      ].join('\n') + '\n';

    case 'bitbucket-pipelines':
      return [
        `image: node:${targetMajor}-alpine`,
        'pipelines:',
        '  pull-requests:',
        "    '**':",
        '      - step:',
        '          name: NEXUS Node.js Migration Check',
        '          script:',
        '            - npx enbd-nexus detect . --format json > nexus-detect.json',
        '            - npx enbd-nexus run . --check --format json > nexus-preview.json',
      ].join('\n') + '\n';

    case 'generic':
      return [
        '#!/usr/bin/env sh',
        'set -eu',
        'npx enbd-nexus detect . --format json > nexus-detect.json',
        'npx enbd-nexus run . --check --format json > nexus-preview.json',
      ].join('\n') + '\n';
  }
}

export function formatPullRequestReport(plan: MigrationExecutionPlan): string {
  const lines = [
    `## NEXUS Migration Report (Node ${plan.fromMajor} -> ${plan.toMajor})`,
    '',
    `- **Package Manager**: \`${plan.packageManager}\``,
    `- **Recommended Path**: \`${plan.recommendedPath}\` (${plan.intermediateHops.length} hop(s))`,
    `- **Risk**: **${plan.risk.level}** (score: ${plan.risk.score}) | **Complexity**: \`${plan.complexity}\``,
    `- **Manual Approval Required**: ${plan.risk.requiresApproval ? 'YES' : 'No'}`,
    '',
    '### Ordered Recipes',
    ...(plan.requiredRecipes.length > 0 ? plan.requiredRecipes.map((r) => `- \`${r}\``) : ['- None']),
    '',
    '### Dependency Upgrades',
    ...(plan.dependencyUpgrades.length > 0
      ? plan.dependencyUpgrades.map((d) => `- \`${d.name}\`: ${d.from ?? '?'} -> ${d.to ?? '?'} (${d.reason})`)
      : ['- None']),
    '',
    '> Note: This report is generated in non-mutating/PR-safe mode. Automated push/merge is disabled.',
  ];
  return lines.join('\n');
}
