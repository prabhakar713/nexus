import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildReport, writeReport } from '../src/commands/report.js';
import { makeDir } from './helpers.js';

const SECRET = 'ZZ-NOT-A-REAL-SECRET-991';

function project(): string {
  return makeDir({
    'package.json': '{}\n',
    'src/b.js': `const url = require('url');\nurl.parse('http://example.test');\n`,
    'src/a.js': `const crypto = require('crypto');\ncrypto.createCipher('aes-256-cbc', 'example');\nconst hidden = '${SECRET}';\n`,
  });
}

describe('report', () => {
  it('assigns stable MIG ids with must-fix first in the markdown and lists stages not run', async () => {
    const dir = project();
    const out = makeDir({});
    const a = await writeReport(dir, 18, 24, out);
    const b = await buildReport(dir, 18, 24);
    expect(a.register.map((r) => r.id)).toEqual(b.register.map((r) => r.id));
    expect(a.register[0]).toMatchObject({ id: 'MIG-001', severity: 'must-fix', status: 'open', owner: null });
    expect(a.register[0].location).toMatch(/src\/a\.js:\d+/);
    expect(a.register[0].evidence).toBe(a.register[0].location);
    expect(a.stagesNotRun).toEqual([
      { stage: 'build', status: 'not run' },
      { stage: 'tests', status: 'not run' },
      { stage: 'security scan', status: 'not run' },
      { stage: 'performance', status: 'not run' },
    ]);
    const md = readFileSync(path.join(out, 'report.md'), 'utf8');
    const json = readFileSync(path.join(out, 'report.json'), 'utf8');
    expect(md.indexOf('## Must fix')).toBeLessThan(md.indexOf('## Other findings'));
    expect(md.indexOf('MIG-001')).toBeLessThan(md.indexOf('MIG-002'));
    expect(json).not.toContain(SECRET);
    expect(md).not.toContain(SECRET);
    expect(json).not.toContain('aes-256-cbc');
  });

  it('NEGATIVE: refuses an evidence directory inside the project', async () => {
    const dir = project();
    await expect(writeReport(dir, 18, 24, path.join(dir, 'evidence'))).rejects.toThrow(/inside the project/);
  });
});
