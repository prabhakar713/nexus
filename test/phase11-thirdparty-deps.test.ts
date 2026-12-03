import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { findAwsSdkV2Usage } from '../src/detect/aws-sdk-v2.js';
import { inspectPackageJsonHygiene } from '../src/detect/package-json-hygiene.js';

describe('Phase 11: rewrite-third-party AWS SDK v2 & rewrite-java-dependencies hygiene', () => {
  it('T83: detects aws-sdk v2 imports and requires and maps subpath clients to @aws-sdk/client-*', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/aws-usage.ts',
      [
        "import AWS from 'aws-sdk';",
        "import S3 from 'aws-sdk/clients/s3';",
        "const sqs = require('aws-sdk/clients/sqs');",
        "import { S3Client } from '@aws-sdk/client-s3';",
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findAwsSdkV2Usage(sf);
    expect(hits).toHaveLength(3);
    expect(hits[0]!.specifier).toBe('aws-sdk');
    expect(hits[1]!.suggestedPackage).toBe('@aws-sdk/client-s3');
    expect(hits[2]!.suggestedPackage).toBe('@aws-sdk/client-sqs');
    expect(hits.every((h) => h.confidence === 'SAFE' && h.reason === 'aws-sdk-v2-usage')).toBe(true);
  });

  it('T84: detects redundant dependencies across sections and relocated/EOL npm packages', () => {
    const pkg = JSON.stringify({
      name: 'payments-svc',
      dependencies: {
        'aws-sdk': '^2.1600.0',
        request: '^2.88.2',
        lodash: '^4.17.21',
      },
      devDependencies: {
        lodash: '^4.17.21',
        tslint: '^6.1.3',
      },
    });

    const findings = inspectPackageJsonHygiene(pkg);
    expect(findings.some((f) => f.kind === 'redundant-dependency' && f.packageName === 'lodash')).toBe(true);
    expect(findings.some((f) => f.kind === 'relocated-or-eol-package' && f.packageName === 'request' && f.replacement === 'undici / fetch')).toBe(true);
    expect(findings.some((f) => f.kind === 'relocated-or-eol-package' && f.packageName === 'tslint' && f.replacement === 'eslint')).toBe(true);

    expect(inspectPackageJsonHygiene('{bad-json')).toEqual([]);
  });
});
