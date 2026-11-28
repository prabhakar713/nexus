import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { runDoctor } from '../src/commands/doctor.js';
import { runRecipes } from '../src/core/runner.js';
import { detectInDir } from '../src/detect/index.js';
import { makeDir } from './helpers.js';

describe('doctor', () => {
  it('reports ok on a healthy machine with the expected checks', () => {
    const r = runDoctor();
    expect(r.ok).toBe(true);
    expect(r.checks.map((c) => c.name)).toEqual(['node-version', 'platform', 'git', 'npm', 'temp-writable', 'cwd-writable', 'proxy-env', 'knowledge-base', 'parser']);
    expect(r.checks.find((c) => c.name === 'node-version')?.status).toBe('ok');
  });
  it('never prints proxy values, credentials or registry addresses', () => {
    process.env.HTTPS_PROXY = 'http://someuser:hunter2@proxy.internal:8080';
    try {
      const text = JSON.stringify(runDoctor());
      expect(text).toContain('HTTPS_PROXY');
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('proxy.internal');
    } finally { delete process.env.HTTPS_PROXY; }
  });
});

describe('large file guard', () => {
  it('skips and reports files over 2 MiB in detect and run', async () => {
    const d = makeDir({ 'ok.js': "require('crypto').createCipher('a','b');\n" });
    writeFileSync(path.join(d, 'big.js'), '// ' + 'x'.repeat(3 * 1024 * 1024) + "\nrequire('crypto').createCipher('a','b');\n");
    const det = await detectInDir(d);
    expect(det.skipped).toEqual([{ file: 'big.js', reason: 'larger than 2 MiB' }]);
    expect(det.findings.map((f) => f.file)).toEqual(['ok.js']);
    const run = await runRecipes(d, ['nexus.util-is-array'], { write: false });
    expect(run.skipped.map((s) => s.file)).toEqual(['big.js']);
  });
  it('handles a UTF-8 byte-order mark without corrupting the file', async () => {
    const src = "\uFEFFimport util from 'util';\nutil.isArray(x);\n";
    const d = makeDir({ 'a.js': src });
    await runRecipes(d, ['nexus.util-is-array'], { write: true, force: true });
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(path.join(d, 'a.js'), 'utf8')).toBe("\uFEFFimport util from 'util';\nArray.isArray(x);\n");
  });
});
