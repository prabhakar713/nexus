import { describe, it, expect } from 'vitest';
import { newAnalysisProject } from '../src/core/project.js';
import { buildTypeAttributionReport, formatTypeAttributionReport } from '../src/detect/type-report.js';

describe('Phase 1C: type and binding attribution diagnostics', () => {
  it('classifies module, local, global, and unproven call sites', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/sample.ts',
      [
        "import util from 'node:util';",
        'const localUtil = { isArray: () => false };',
        'export function run(dyn: any) {',
        '  util.isArray([]);',
        '  localUtil.isArray();',
        '  unknownObj.doThing();',
        '  Buffer.from("a");',
        '}',
      ].join('\n'),
      { overwrite: true },
    );

    const all = buildTypeAttributionReport(sf);
    expect(all.some((e) => e.resolution === 'module' && e.module === 'util' && e.confidence === 'SAFE')).toBe(true);
    expect(all.some((e) => e.resolution === 'local')).toBe(true);
    expect(all.some((e) => e.resolution === 'global')).toBe(true);

    const missing = buildTypeAttributionReport(sf, { onlyMissing: true });
    expect(missing.every((e) => e.resolution === 'unproven' || e.inferredType === 'unknown')).toBe(true);

    const formatted = formatTypeAttributionReport(all);
    expect(formatted).toContain('line:col');
    expect(formatted).toContain('module:util');
  });
});
