import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { findLegacyDateLibraries } from '../src/detect/legacy-date-libs.js';
import { findLegacyHttpAndTls } from '../src/detect/legacy-http-tls.js';

describe('Phase 12: rewrite-joda & rewrite-okhttp/netty detectors', () => {
  it('T85: detects moment and moment-timezone imports/requires and ignores luxon/dayjs', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/dates.ts',
      [
        "import moment from 'moment';",
        "const tz = require('moment-timezone');",
        "import { DateTime } from 'luxon';",
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findLegacyDateLibraries(sf);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.specifier).toBe('moment');
    expect(hits[1]!.specifier).toBe('moment-timezone');
    expect(hits.every((h) => h.confidence === 'SAFE' && h.reason === 'legacy-moment-library')).toBe(true);
  });

  it('T86: detects legacy HTTP clients and weak TLS options while ignoring modern TLSv1.3/undici', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/http.ts',
      [
        "import fetch from 'node-fetch';",
        "const req = require('request');",
        "import { request } from 'undici';",
        "const badAgent = { secureProtocol: 'TLSv1_method', rejectUnauthorized: false };",
        "const goodAgent = { minVersion: 'TLSv1.3', rejectUnauthorized: true };",
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findLegacyHttpAndTls(sf);
    expect(hits).toHaveLength(4);
    expect(hits.filter((h) => h.reason === 'legacy-http-client')).toHaveLength(2);
    expect(hits.some((h) => h.reason === 'weak-tls-protocol' && h.confidence === 'REVIEW')).toBe(true);
    expect(hits.some((h) => h.reason === 'tls-reject-unauthorized-false' && h.confidence === 'REVIEW')).toBe(true);
  });
});
