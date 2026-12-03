import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appendChainedAudit, buildAuditRecord } from '../src/core/audit.js';
import { withExclusiveLock } from '../src/core/file-lock.js';
import { issueAuthToken, TokenRevocationList, verifyAuthToken } from '../src/control-plane/governance.js';
import { startNexusServer } from '../src/api/server.js';
import { PluginManager } from '../src/plugins/manager.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p4-'));
  temps.push(dir);
  return dir;
}

describe('file locks, durable revocation, and plugin enable policy', () => {
  it('waits out a held lock, replaces a stale lock, and refuses a lock symlink', () => {
    const dir = tmp();
    const lock = path.join(dir, 'held.lock');
    writeFileSync(lock, 'held');
    expect(() => withExclusiveLock(lock, () => 1, { timeoutMs: 40, staleMs: 60_000 })).toThrow(/Could not acquire file lock/);

    const stale = path.join(dir, 'stale.lock');
    writeFileSync(stale, 'old');
    const old = new Date(Date.now() - 60_000);
    utimesSync(stale, old, old);
    expect(withExclusiveLock(stale, () => 7, { timeoutMs: 200, staleMs: 1_000 })).toBe(7);
    expect(existsSync(stale)).toBe(false);

    const link = path.join(dir, 'link.lock');
    symlinkSync(lock, link);
    expect(() => withExclusiveLock(link, () => 1, { timeoutMs: 50, staleMs: 60_000 })).toThrow(/symbolic link/);
  });

  it('keeps the audit hash chain under the file lock', () => {
    const file = path.join(tmp(), 'audit.jsonl');
    const record = buildAuditRecord({ command: 'scan', args: [], exitCode: 0, durationMs: 1, summary: {} });
    const first = appendChainedAudit(file, record);
    const second = appendChainedAudit(file, record);
    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(second.prev).toBe(first.hash);
  });

  it('loads a revoked jti from the state directory after the server restarts', async () => {
    const dir = tmp();
    const secret = 'phase4-secret-at-least-16';
    const token = issueAuthToken('ops@bank.local', 'platform-admin', secret, 600);
    const first = await startNexusServer({ port: 0, authSecret: secret, stateDir: dir, allowedRoots: [dir] });
    try {
      const revoked = await fetch(`${first.url}/api/auth/revoke`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      });
      expect(revoked.status).toBe(200);
    } finally {
      await first.close();
    }
    expect(readFileSync(path.join(dir, 'revoked-jti.json'), 'utf8')).toContain(verifyAuthToken(token, secret, new TokenRevocationList()).jti ?? '');
    const second = await startNexusServer({ port: 0, authSecret: secret, stateDir: dir, allowedRoots: [dir] });
    try {
      const metrics = await fetch(`${second.url}/metrics`, { headers: { Authorization: `Bearer ${token}` } });
      expect(metrics.status).toBe(401);
    } finally {
      await second.close();
    }
  });

  it('refuses a production plugin that has no signature, and still enables one with no policy gate', () => {
    const mgr = new PluginManager(tmp());
    const manifest = {
      id: 'corp-cleanup',
      name: 'Corp cleanup',
      version: '1.0.0',
      description: 'Cleans legacy Node calls',
      author: 'Platform',
      category: 'recipe' as const,
      supportedEngineRange: '^1.0.0',
      supportedNodeMajors: [24],
      entry: './index.js',
      permissions: ['report' as const],
    };
    mgr.register(manifest);
    const policy = {
      environment: 'production' as const,
      allowedPublishers: [],
      blockedPluginIds: [],
      approvedPluginVersions: {},
      requireSignatureInProd: true,
    };
    expect(() => mgr.enable(manifest.id, { policy, trustState: 'approved', hasValidSignature: false })).toThrow(/Refused plugin/);
    expect(mgr.enable(manifest.id).enabled).toBe(true);
  });
});
