import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { findLegacyObservability } from '../src/detect/observability-legacy.js';
import { findLegacyCryptoApis } from '../src/detect/crypto-legacy.js';

describe('Phase 13: rewrite-micrometer & rewrite-migrate-java detectors', () => {
  it('T87: detects legacy observability packages and process.hrtime() while ignoring OpenTelemetry and hrtime.bigint()', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/obs.ts',
      [
        "import * as opentracing from 'opentracing';",
        "const am = require('appmetrics');",
        "import { trace } from '@opentelemetry/api';",
        'const start = process.hrtime();',
        'const ns = process.hrtime.bigint();',
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findLegacyObservability(sf);
    expect(hits).toHaveLength(3);
    expect(hits.filter((h) => h.reason === 'legacy-observability-package')).toHaveLength(2);
    expect(hits.filter((h) => h.reason === 'legacy-process-hrtime' && h.confidence === 'REVIEW')).toHaveLength(1);
  });

  it('T88: detects deprecated node:crypto APIs when bound to crypto and ignores shadowed crypto or createCipheriv', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/sec.ts',
      [
        "import crypto from 'node:crypto';",
        'const c1 = crypto.createCipher("aes192", "pw");',
        'const c2 = crypto.pseudoRandomBytes(16);',
        'const ok = crypto.createCipheriv("aes-256-gcm", key, iv);',
        'function localTest() {',
        '  const crypto = { createCipher: () => null };',
        '  return crypto.createCipher();',
        '}',
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findLegacyCryptoApis(sf);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.member).toBe('createCipher');
    expect(hits[1]!.member).toBe('pseudoRandomBytes');
    expect(hits.every((h) => h.confidence === 'SAFE' && h.reason === 'legacy-node-crypto-api')).toBe(true);
  });
});
