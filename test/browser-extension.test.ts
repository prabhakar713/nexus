import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { PortfolioCatalog } from '../src/portfolio/catalog.js';
// @ts-ignore JS module in browser-extension/
import { NexusExtensionApiClient, validateServerUrl } from '../browser-extension/api-client.js';

describe('Phase 14: MV3 Browser Extension & Backend Integration', () => {
  it('validates MV3 manifest, least-privilege permissions, strict CSP, and URL allowlist', () => {
    const manifestPath = path.resolve(process.cwd(), 'browser-extension/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      permissions: string[];
      host_permissions: string[];
      content_security_policy: { extension_pages: string };
      content_scripts?: unknown[];
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(['storage', 'notifications', 'contextMenus']);
    expect(manifest.host_permissions).toEqual(['http://127.0.0.1/*', 'http://localhost/*']);
    expect(manifest.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(manifest.content_scripts).toBeUndefined();

    expect(validateServerUrl('http://127.0.0.1:4040/extra')).toBe('http://127.0.0.1:4040');
    expect(validateServerUrl('https://nexus.internal.bank')).toBe('https://nexus.internal.bank');
    expect(() => validateServerUrl('http://evil.example.com')).toThrow(/HTTPS or localhost/i);
  });

  it('integrates with live startNexusServer for health, coverage, tenant-isolated portfolio, 401 auth errors, and cache isolation', async () => {
    const catalog = new PortfolioCatalog();
    catalog.upsertRepository({
      id: 'ext-repo-1',
      orgId: 'bank-ext',
      projectId: 'p1',
      name: 'payments-api',
      source: 'github',
      defaultBranch: 'main',
      accessible: true,
      nodeMajor: 18,
      packageManager: 'npm',
      frameworks: ['express'],
      directDeps: [],
      buildTools: ['tsc'],
      testFrameworks: ['vitest'],
      hasDocker: true,
      hasK8s: true,
      cicdPlatforms: ['github-actions'],
      lastScannedAt: '2026-11-29T00:00:00Z',
      lastObservedAt: '2026-11-29T00:00:00Z',
      confidence: 1,
    });

    const secret = 'browser-ext-test-secret-12345';
    const handle = await startNexusServer({ port: 0, authSecret: secret, portfolioCatalog: catalog });
    try {
      const token = issueAuthToken('dev@bank.local', 'auditor', secret, 120, { orgId: 'bank-ext' });
      const client = new NexusExtensionApiClient({
        serverUrl: handle.url,
        token,
        orgId: 'bank-ext',
      });

      const health = await client.checkHealth();
      expect(health.ok).toBe(true);

      const cov = await client.getCoverage({ from: 18, to: 24 });
      expect(cov.versionTransition.supported).toBe(true);
      expect(cov.automatedRecipes.length).toBeGreaterThan(20);

      const summary = await client.getPortfolioSummary();
      expect(summary.totalRepos).toBe(1);

      // A token bound to bank-ext cannot read another tenant by changing the header
      client.setAuth({ orgId: 'other-org' });
      await expect(client.getPortfolioSummary()).rejects.toThrow(/403/);

      // Invalid token fails cleanly with 401 message
      client.setAuth({ token: 'bad.token' });
      await expect(client.getCoverage({ from: 18, to: 24 })).rejects.toThrow(/401/);

      // Missing orgId throws client-side before network call
      client.setAuth({ token, orgId: '' });
      await expect(client.getPortfolioSummary()).rejects.toThrow(/Organization ID/i);
    } finally {
      await handle.close();
    }
  });
});
