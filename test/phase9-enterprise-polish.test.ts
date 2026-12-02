import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildReport } from '../src/commands/report.js';
import { startNexusServer } from '../src/api/server.js';
import { renderDashboardHtml } from '../src/api/dashboard.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 9 Audited Suppressions, Telemetry & Dashboard Visuals', () => {
  it('applies audited // nexus-ignore <ruleId> -- <reason> suppressions and populates telemetry in buildReport', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p9-sup-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p9-svc', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'app.js'),
      [
        '// nexus-ignore NX-R012 -- legacy binary protocol compatibility',
        'const a = new Buffer("ok");',
        '// nexus-ignore NX-R012',
        'const b = new Buffer("no-reason-must-not-suppress");',
      ].join('\n') + '\n',
    );

    const report = await buildReport(dir, 18, 24);
    expect(report.suppressed?.length).toBe(1);
    expect(report.suppressed?.[0]).toMatchObject({
      file: 'app.js',
      line: 2,
      ruleId: 'NX-R012',
      reason: 'legacy binary protocol compatibility',
    });
    expect(report.register.some((r) => r.location === 'app.js:4' && r.ruleId === 'NX-R012')).toBe(true);
    expect(report.register.some((r) => r.location === 'app.js:2')).toBe(false);

    expect(report.telemetry).toBeDefined();
    expect(report.telemetry!.totalMs).toBeGreaterThanOrEqual(0);
    expect(report.telemetry!.detectMs).toBeGreaterThanOrEqual(0);
  });

  it('POST /api/visualize renders SVG/Mermaid with Bearer auth & allowedRoots, and dashboard includes Visuals tab', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p9-vis-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p9-vis', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const x = new Buffer("x");\n');

    expect(renderDashboardHtml()).toContain('tab-visuals');
    expect(renderDashboardHtml()).toContain('/api/visualize');

    const handle = await startNexusServer({ port: 0, allowedRoots: [dir] });
    try {
      const svgRes = await fetch(`${handle.url}/api/visualize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${handle.authToken}` },
        body: JSON.stringify({ dir, kind: 'findings', format: 'svg' }),
      });
      expect(svgRes.status).toBe(200);
      const svgJson = (await svgRes.json()) as { content: string };
      expect(svgJson.content).toContain('<svg');
      expect(svgJson.content).toContain('index.js');

      const denied = await fetch(`${handle.url}/api/visualize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${handle.authToken}` },
        body: JSON.stringify({ dir: '/etc', kind: 'module-graph', format: 'mermaid' }),
      });
      expect(denied.status).toBe(403);
    } finally {
      await handle.close();
    }
  });
});
