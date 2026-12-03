import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { issueAuthToken, TokenRevocationList, verifyAuthToken } from '../src/control-plane/governance.js';
import { createCampaign, loadCampaign } from '../src/control-plane/campaigns.js';
import { startNexusServer } from '../src/api/server.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';
import { runSelfCorrectionLoop } from '../src/ai/correction-loop.js';
import { egressCheck } from '../src/core/egress.js';
import { createAiProvider } from '../src/ai/provider.js';
import { beginJournal, finishJournal, recoverJournal } from '../src/core/write-journal.js';
import { GitHubPrProvider, GitLabPrProvider } from '../src/control-plane/git-pr.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 1 P0 Hardening: Tenant, Path, AI Egress, Journal & Git PR', () => {
  it('P1-01: binds orgId in tokens, blocks cross-tenant x-nexus-org, and blocks campaign/job path traversal', async () => {
    const secret = 'test-secret-key-at-least-16-chars';
    const tokA = issueAuthToken('alice', 'platform-admin', secret, 3600, { orgId: 'org-a' });
    const parsed = verifyAuthToken(tokA, secret);
    expect(parsed.orgId).toBe('org-a');
    expect(typeof parsed.jti).toBe('string');
    const revokedList = new TokenRevocationList();
    revokedList.revoke(parsed.jti!);
    expect(() => verifyAuthToken(tokA, secret, revokedList)).toThrow(/revoked/);

    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p0-srv-')));
    temps.push(root);
    const allowedDir = path.join(root, 'allowed');
    mkdirSync(allowedDir, { recursive: true });

    const srv = await startNexusServer({
      port: 0,
      authSecret: secret,
      stateDir: path.join(root, 'state'),
      campaignRoot: allowedDir,
      allowedRoots: [allowedDir],
    });

    try {
      // Cross-tenant spoofing blocked
      const crossRes = await fetch(`${srv.url}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${tokA}`, 'x-nexus-org': 'org-b' },
      });
      expect(crossRes.status).toBe(403);

      // Same-tenant allowed
      const okRes = await fetch(`${srv.url}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${tokA}`, 'x-nexus-org': 'org-a' },
      });
      expect(okRes.status).toBe(200);

      // A signed token with no orgId cannot pick a tenant from the header
      const unbound = issueAuthToken('mallory', 'platform-admin', secret, 3600);
      const unboundRes = await fetch(`${srv.url}/api/portfolio/summary`, {
        headers: { Authorization: `Bearer ${unbound}`, 'x-nexus-org': 'org-a' },
      });
      expect(unboundRes.status).toBe(403);
      expect(await unboundRes.json()).toMatchObject({ error: expect.stringMatching(/missing orgId/) });

      // /api/campaigns rejects repoPath outside allowedRoots
      const campRes = await fetch(`${srv.url}/api/campaigns`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'camp-1',
          name: 'Test',
          repos: [{ id: 'r1', name: 'r1', path: '/etc', fromMajor: 18, toMajor: 24 }],
        }),
      });
      expect(campRes.status).toBe(403);

      // /api/jobs/enqueue rejects repoPath outside allowedRoots
      const jobRes = await fetch(`${srv.url}/api/jobs/enqueue`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'j1',
          dedupeKey: 'dk1',
          campaignId: 'camp-1',
          serviceId: 'svc-1',
          repoPath: '/etc',
        }),
      });
      expect(jobRes.status).toBe(403);

      const emptyPath = await fetch(`${srv.url}/api/campaigns`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'camp-empty',
          name: 'Empty',
          repos: [{ id: 'r1', name: 'r1', path: '  ' }],
        }),
      });
      expect(emptyPath.status).toBe(400);
    } finally {
      await srv.close();
    }

    expect(() =>
      createCampaign(root, {
        id: '../../evil',
        name: 'Bad',
        fromMajor: 18,
        toMajor: 24,
        repos: [],
      }),
    ).toThrow(/Invalid campaign ID/);
    expect(() => loadCampaign(root, '../escape')).toThrow(/Invalid campaign ID/);
  });

  it('P1-02: rejects path traversal in rollback migrationId and correction-loop candidateFile', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p0-rb-')));
    temps.push(dir);
    expect(() => createRollbackManifest('../../escape', dir, [], dir)).toThrow(/Invalid migrationId/);

    const badManifest = path.join(dir, 'bad.json');
    writeFileSync(
      badManifest,
      JSON.stringify({ schema: 1, kind: 'nexus-rollback-manifest/1', migrationId: '../bad', projectDir: dir, createdAt: '', files: [] }),
    );
    expect(() => executeRollback(badManifest, { projectDir: dir })).toThrow(/Invalid migrationId/);

    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p0-loop', version: '1.0.0' }));
    const res = await runSelfCorrectionLoop(dir, {
      maxRetries: 1,
      simulateFailureOnAttempt: (n) => (n === 1 ? '../../outside.js:1 syntax error' : null),
    });
    expect(res.escalationReasons.some((r) => r.includes('Refused path outside project root'))).toBe(true);
  });

  it('P1-03: unifies egressCheck patterns, redacts AI prompts, and blocks insecure/metadata AI endpoints', async () => {
    const skSample = 'sk-' + '1234567890abcdef1234';
    const ghpSample = 'ghp_' + 'AbCdEf1234567890';
    expect(egressCheck(`key=${skSample}`, { mode: 'strict' }).ok).toBe(false);
    expect(egressCheck(`tok=${ghpSample}`, { mode: 'strict' }).ok).toBe(false);

    let capturedUser = '';
    const provider = createAiProvider({
      kind: 'openai',
      authEnvVar: 'UNUSED',
      transport: async (req) => {
        capturedUser = req.userPrompt;
        return { text: 'ok', tokensUsed: 10, estimatedCostUsd: 0.001, model: req.model };
      },
    });
    await provider.complete('sys', `token is ${skSample}`);
    expect(capturedUser).not.toContain(skSample);
    expect(capturedUser).toContain('[redacted]');

    process.env.NEXUS_TEST_AI_KEY = 'dummy-key';
    try {
      expect(() =>
        createAiProvider({ kind: 'openai', authEnvVar: 'NEXUS_TEST_AI_KEY', endpoint: 'http://api.openai.com/v1/chat/completions' }),
      ).toThrow(/HTTPS is required/);
      expect(() =>
        createAiProvider({ kind: 'openai', authEnvVar: 'NEXUS_TEST_AI_KEY', endpoint: 'https://169.254.169.254/latest/meta-data' }),
      ).toThrow(/metadata IP/);
      expect(() =>
        createAiProvider({ kind: 'local', endpoint: 'http://127.0.0.1:11434/v1/chat/completions' }),
      ).not.toThrow();
      expect(() =>
        createAiProvider({
          kind: 'openai',
          endpoint: 'http://evil.example/v1',
          transport: async () => ({ text: 'x', tokensUsed: 1, estimatedCostUsd: 0, model: 'm' }),
        }),
      ).toThrow(/HTTPS is required/);
    } finally {
      delete process.env.NEXUS_TEST_AI_KEY;
    }
  });

  it('P1-04: writes open.json atomically in write-journal and rejects unsafe git branch names', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p0-jrn-')));
    temps.push(dir);
    mkdirSync(path.join(dir, '.git'), { recursive: true });
    const target = path.join(dir, 'a.js');
    writeFileSync(target, 'const a = 1;\n');
    beginJournal(dir, [{ abs: target, rel: 'a.js', before: Buffer.from('const a = 1;\n') }]);
    writeFileSync(target, 'const a = 2;\n');
    const rec = recoverJournal(dir);
    expect(rec?.restored).toEqual(['a.js']);
    expect(readFileSync(target, 'utf8')).toBe('const a = 1;\n');
    finishJournal(dir);

    const gh = new GitHubPrProvider({ owner: 'o', repo: 'r' });
    const gl = new GitLabPrProvider({ owner: 'o', repo: 'r' });
    await expect(gh.createBranch(dir, '--upload-pack=evil')).rejects.toThrow(/Unsafe git branch/);
    await expect(gl.createBranch(dir, 'feat/../bad')).rejects.toThrow(/Unsafe git branch/);
  });
});
