import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTestGen } from '../src/commands/test-gen.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('nexus test-gen', () => {
  it('refuses --out inside the project directory', () => {
    const proj = makeTmp('nexus-tg-proj-');
    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'svc', version: '1.0.0' }));
    const res = runTestGen({ dir: proj, out: path.join(proj, 'generated-tests') });
    expect(res.exitCode).toBe(2);
    expect(res.stderr?.[0]).toMatch(/inside the project/i);
  });

  it('discovers Express routes and generates runnable characterization tests + manifest', () => {
    const proj = makeTmp('nexus-tg-proj-');
    const out = makeTmp('nexus-tg-out-');
    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo-api', version: '1.0.0' }));
    mkdirSync(path.join(proj, 'src'), { recursive: true });
    writeFileSync(path.join(proj, 'src', 'app.js'), `
const express = require('express');
const app = express();
app.get('/health', (req, res) => res.json({ ok: true }));
app.post('/transfers', (req, res) => res.status(201).json({ id: '1' }));
function computeFee(amount) { return amount * 0.01; }
module.exports = { computeFee };
`);

    const res = runTestGen({ dir: proj, out });
    expect(res.exitCode).toBe(0);
    const summary = res.stdout as { routesDiscovered: number; exportsDiscovered: number; testCases: Array<{ id: string; method?: string; path?: string }> };
    expect(summary.routesDiscovered).toBe(2);
    expect(summary.exportsDiscovered).toBeGreaterThanOrEqual(0);
    expect(summary.testCases[0]).toMatchObject({ id: 'TC-001', method: 'GET', path: '/health' });
    expect(summary.testCases[1]).toMatchObject({ id: 'TC-002', method: 'POST', path: '/transfers' });

    const testFile = path.join(out, 'characterization.api.test.mjs');
    const manifestFile = path.join(out, 'characterization-manifest.json');
    expect(existsSync(testFile)).toBe(true);
    expect(existsSync(manifestFile)).toBe(true);
    const content = readFileSync(testFile, 'utf8');
    expect(content).toContain("import test from 'node:test'");
    expect(content).toContain('/health');
    expect(content).toContain('/transfers');
  });

  it('supports --format pretty output', () => {
    const proj = makeTmp('nexus-tg-proj-');
    const out = makeTmp('nexus-tg-out-');
    writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo-api', version: '1.0.0' }));
    const res = runTestGen({ dir: proj, out, format: 'pretty' });
    expect(res.exitCode).toBe(0);
    expect(typeof res.stdout).toBe('string');
    expect(res.stdout as string).toContain('NEXUS Test-Gen');
    expect(res.stdout as string).toContain('RECORD_BASELINE=1');
  });
});
