import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { PortfolioCatalog } from '../src/portfolio/catalog.js';

describe('Phase 16: Platform 90%+ Completion (Distributed Control-Plane, Risk, AI & SSE)', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-phase16-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('wires real native-addon and dependency counts into POST /api/risk and AI provider into POST /api/copilot', async () => {
    const appDir = makeTmp();
    writeFileSync(
      path.join(appDir, 'package.json'),
      JSON.stringify({
        name: 'risk-native-app',
        version: '1.0.0',
        dependencies: {
          bcrypt: '^5.0.0',
          request: '^2.88.2',
        },
      }),
    );
    writeFileSync(path.join(appDir, 'index.js'), 'const b = require("bcrypt");\n');

    const handle = await startNexusServer({
      port: 0,
      allowedRoots: [appDir],
      aiProvider: {
        kind: 'enterprise-hosted',
        model: 'corp-node-advisor',
        transport: async (req) => ({
          text: `AI_VERIFIED_ADVICE for ${req.model}`,
          tokensUsed: 42,
          estimatedCostUsd: 0.001,
          model: req.model,
        }),
      },
    });
    try {
      const authHdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${handle.authToken}` };
      const riskRes = await fetch(`${handle.url}/api/risk`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ dir: appDir, fromMajor: 18, toMajor: 24 }),
      });
      expect(riskRes.status).toBe(200);
      const riskJson = (await riskRes.json()) as {
        overallScore: number;
        factors: Array<{ factor: string; points: number; explanation: string }>;
      };
      const depFactor = riskJson.factors.find((f) => f.factor === 'dependencies-and-native-abi');
      expect(depFactor).toBeDefined();
      expect(depFactor!.points).toBeGreaterThan(0);
      expect(depFactor!.explanation).not.toContain('0 incompatible dependency(ies) and 0 native addon(s)');

      const copilotRes = await fetch(`${handle.url}/api/copilot`, {
        method: 'POST',
        headers: authHdr,
        body: JSON.stringify({ dir: appDir, question: 'What are the native risks?' }),
      });
      expect(copilotRes.status).toBe(200);
      const copilotJson = (await copilotRes.json()) as { mode: string; answer: string };
      expect(copilotJson.mode).toBe('ai-assisted');
      expect(copilotJson.answer).toContain('AI_VERIFIED_ADVICE');
    } finally {
      await handle.close();
    }
  });

  it('supports distributed worker & job queue HTTP protocol, campaign lifecycle, RBAC, portfolio progress, and SSE', async () => {
    const stateDir = makeTmp();
    const secret = 'phase16-platform-secret-12345';
    const catalog = new PortfolioCatalog(path.join(stateDir, 'portfolio.json'));
    catalog.upsertRepository({
      id: 'app-1',
      orgId: 'org-16',
      projectId: 'proj-16',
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
      lastScannedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      confidence: 1,
    });

    const jobRepo = makeTmp();
    const campRepo = makeTmp();
    const handle = await startNexusServer({ port: 0, authSecret: secret, stateDir, portfolioCatalog: catalog, allowedRoots: [jobRepo, campRepo] });
    try {
      const adminTok = issueAuthToken('admin@bank.local', 'platform-admin', secret, 120, { orgId: 'org-16' });
      const auditorTok = issueAuthToken('auditor@bank.local', 'auditor', secret, 120, { orgId: 'org-16' });

      // 1. Portfolio Progress API + Tenant isolation
      const badOrg = await fetch(`${handle.url}/api/portfolio/progress`, {
        headers: { Authorization: `Bearer ${adminTok}` },
      });
      expect(badOrg.status).toBe(403);

      const recProg = await fetch(`${handle.url}/api/portfolio/progress`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminTok}`,
          'x-nexus-org': 'org-16',
        },
        body: JSON.stringify({ appId: 'app-1', stage: 'production-confirmed' }),
      });
      expect(recProg.status).toBe(200);

      const getProg = await fetch(`${handle.url}/api/portfolio/progress`, {
        headers: { Authorization: `Bearer ${auditorTok}`, 'x-nexus-org': 'org-16' },
      });
      expect(getProg.status).toBe(200);
      const progJson = (await getProg.json()) as { productionConfirmed: number; productionCompletionPct: number };
      expect(progJson.productionConfirmed).toBe(1);
      expect(progJson.productionCompletionPct).toBe(100);

      // 2. Distributed Worker & Job Queue HTTP lifecycle
      const enq = await fetch(`${handle.url}/api/jobs/enqueue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ id: 'http-j1', dedupeKey: 'dk-http-1', campaignId: 'c-http', serviceId: 'svc-1', repoPath: jobRepo }),
      });
      expect(enq.status).toBe(201);

      const reg = await fetch(`${handle.url}/api/workers/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ workerId: 'remote-w1', capabilities: ['node24'], maxConcurrency: 2 }),
      });
      expect(reg.status).toBe(200);

      const lease = await fetch(`${handle.url}/api/workers/lease`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ workerId: 'remote-w1' }),
      });
      expect(lease.status).toBe(200);
      const leasedJson = (await lease.json()) as { job: { id: string } | null };
      expect(leasedJson.job?.id).toBe('http-j1');

      const hb = await fetch(`${handle.url}/api/workers/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ workerId: 'remote-w1' }),
      });
      expect(hb.status).toBe(200);

      const comp = await fetch(`${handle.url}/api/workers/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ workerId: 'remote-w1', jobId: 'http-j1' }),
      });
      expect(comp.status).toBe(200);

      const workersState = await fetch(`${handle.url}/api/workers`, {
        headers: { Authorization: `Bearer ${auditorTok}` },
      });
      const wsJson = (await workersState.json()) as { queue: { completed: number } };
      expect(wsJson.queue.completed).toBe(1);

      // 3. Campaign lifecycle + RBAC denial for auditor
      const deniedCamp = await fetch(`${handle.url}/api/campaigns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auditorTok}` },
        body: JSON.stringify({ id: 'camp-denied', name: 'Denied', repos: [] }),
      });
      expect(deniedCamp.status).toBe(403);

      const createCamp = await fetch(`${handle.url}/api/campaigns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({
          id: 'camp-16',
          name: 'Wave 16',
          fromMajor: 18,
          toMajor: 24,
          repos: [{ id: 'app-1', name: 'payments-api', path: campRepo, fromMajor: 18, toMajor: 24, criticality: 'critical' }],
        }),
      });
      expect(createCamp.status).toBe(201);

      const pauseRes = await fetch(`${handle.url}/api/campaigns/camp-16/pause`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}` },
      });
      expect(((await pauseRes.json()) as { status: string }).status).toBe('paused');

      const resumeRes = await fetch(`${handle.url}/api/campaigns/camp-16/resume`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}` },
      });
      expect(((await resumeRes.json()) as { status: string }).status).toBe('running');

      const approveRes = await fetch(`${handle.url}/api/campaigns/camp-16/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
        body: JSON.stringify({ repoId: 'app-1' }),
      });
      expect(approveRes.status).toBe(200);

      const cancelRes = await fetch(`${handle.url}/api/campaigns/camp-16/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}` },
      });
      expect(((await cancelRes.json()) as { status: string }).status).toBe('cancelled');

      // 4. SSE /api/events initial handshake
      const ac = new AbortController();
      const sseRes = await fetch(`${handle.url}/api/events`, {
        headers: { Authorization: `Bearer ${auditorTok}` },
        signal: ac.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
      const reader = sseRes.body!.getReader();
      const firstChunk = await reader.read();
      const decoded = new TextDecoder().decode(firstChunk.value);
      expect(decoded).toContain('event: nexus');
      expect(decoded).toContain('"connected"');
      ac.abort();
    } finally {
      await handle.close();
    }
  });
});
