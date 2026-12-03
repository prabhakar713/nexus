import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { inspectOpenApiSpec } from '../src/detect/openapi-spec.js';
import { findConsoleLoggingCalls } from '../src/detect/console-logging.js';

describe('Phase 8: rewrite-openapi spec detector & rewrite-logging-frameworks hygiene', () => {
  it('T77: detects legacy Swagger 2.0 specs in JSON and YAML and distinguishes OpenAPI 3.x', () => {
    const swaggerYaml = [
      'swagger: "2.0"',
      'info:',
      '  title: Payments API',
      '  version: "1.0.0"',
      'host: api.example.com',
      'basePath: /v1',
      'schemes: [https]',
      'definitions: {}',
    ].join('\n');

    const res2 = inspectOpenApiSpec('openapi/swagger.yaml', swaggerYaml);
    expect(res2.isOpenApi).toBe(true);
    expect(res2.version).toBe('2.0');
    expect(res2.legacySwagger2).toBe(true);
    expect(res2.legacyKeys).toEqual(['host', 'basePath', 'schemes', 'definitions']);

    const openapiJson = JSON.stringify({ openapi: '3.1.0', info: { title: 'API', version: '1.0' }, paths: {} });
    const res3 = inspectOpenApiSpec('openapi.json', openapiJson);
    expect(res3.isOpenApi).toBe(true);
    expect(res3.version).toBe('3.1.0');
    expect(res3.legacySwagger2).toBe(false);
    expect(res3.legacyKeys).toEqual([]);

    const unrelated = inspectOpenApiSpec('package.json', '{"name":"svc","version":"1.0.0"}');
    expect(unrelated.isOpenApi).toBe(false);
  });

  it('T78: detects unshadowed console logging calls and leaves shadowed console alone', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/service.ts',
      [
        'console.log("starting");',
        'console.error("failed");',
        'export function localTest() {',
        '  const console = { log: () => {} };',
        '  console.log("shadowed");',
        '}',
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findConsoleLoggingCalls(sf);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.method).toBe('log');
    expect(hits[1]!.method).toBe('error');
    expect(hits.every((h) => h.confidence === 'REVIEW' && h.reason === 'console-logging-in-source')).toBe(true);
  });
});
