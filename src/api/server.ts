/**
 * Local / Enterprise HTTP Control-Plane API & Web Dashboard (GAP-07).
 *
 * Binds to 127.0.0.1 by default, supports optional HMAC-SHA256 bearer token
 * authentication (`assertTokenAuthorized`), and exposes read-only / dry-run
 * diagnostic endpoints plus a CSP-locked HTML dashboard.
 */

import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { isInsideReal } from '../core/inside.js';
import { NEXUS_VERSION } from '../core/version.js';
import {
  readFixHistory,
  buildRecheckPrompt,
  buildReviewSnapshot,
} from '../core/fix-history.js';
import { detectInDirCached as detectInDir } from '../core/detect-cached.js';
import { generateMigrationPreview } from '../core/preview.js';
import { auditBankingSecurity } from '../enterprise/banking-security.js';
import {
  assertTokenAuthorized,
  issueAuthToken,
  TokenRevocationList,
  type ControlPlaneAction,
  type EnterpriseRole,
  type SignedRoleTokenPayload,
} from '../control-plane/governance.js';
import { DEFAULT_ENTERPRISE_POLICY_RULES, evaluateMigrationPolicies } from '../enterprise/policy-engine.js';
import { evaluateFactorizedMigrationRisk } from '../enterprise/risk-gates.js';
import { planDependencyUpgrade } from '../deps/planner.js';
import { analyzeDependencyIntelligence } from '../deps/intelligence.js';
import { discoverEnterpriseInventory } from '../enterprise/multi-service.js';
import { analyzeDatabaseCloudAndApis } from '../intelligence/infra-db-analyzer.js';
import { analyzeKafkaArchitecture } from '../intelligence/kafka-analyzer.js';
import { buildEnterpriseRecommendations, filterRecommendations } from '../intelligence/recommendation-engine.js';
import { analyzeTypeScriptAndModules } from '../intelligence/ts-module-analyzer.js';
import { planMigration } from '../kb/index.js';
import { askMigrationCopilot } from '../ai/copilot.js';
import { createAiProvider, type AiProviderConfig, type AiProviderKind } from '../ai/provider.js';
import {
  approveCampaignJob,
  cancelCampaign,
  computeFleetMetrics,
  createCampaign,
  listCampaigns,
  pauseCampaign,
  resumeCampaign,
  type CampaignRepoSpec,
} from '../control-plane/campaigns.js';
import { DurableJobQueue } from '../control-plane/job-queue.js';
import { WorkerPool } from '../control-plane/worker-pool.js';
import { exploreMigrationCoverage } from '../intelligence/coverage-explorer.js';
import { CompatibilityKnowledgeGraph, createDefaultCompatibilityGraph } from '../intelligence/compat-graph.js';
import { runCompatibilityMonitor } from '../intelligence/compat-monitor.js';
import { evaluateKnowledgeFreshness } from '../intelligence/freshness.js';
import { CompatibilityWatchlistStore } from '../intelligence/watchlist.js';
import { FailureIntelligenceStore } from '../intelligence/failure-intelligence.js';
import { evaluateRecipeHealth } from '../intelligence/recipe-health.js';
import { ReleaseIntelligenceCollector } from '../intelligence/release-collector.js';
import { RecipeGovernanceRegistry } from '../recipes/governance.js';
import { FileSystemRecipeGovernanceStore } from '../control-plane/recipe-governance-store.js';
import { PluginManager } from '../plugins/manager.js';
import { PortfolioCatalog } from '../portfolio/catalog.js';
import { prioritizePortfolio } from '../portfolio/prioritizer.js';
import { exportPortfolioReport, PortfolioProgressTracker, type ProgressLifecycleStage } from '../portfolio/progress.js';
import { moduleGraphToDiagram, dependencyGraphToDiagram, hopsToDiagram, findingsHeatmapToDiagram } from '../visuals/generators.js';
import { renderMermaid, renderDot, renderSvg } from '../visuals/render.js';
import { buildModuleSymbolGraph } from '../intelligence/module-graph.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { buildHops } from '../upgrade/hops.js';
import { renderDashboardHtml } from './dashboard.js';

export interface NexusServerOptions {
  port?: number;
  host?: string;
  /** Optional HMAC secret enabling Bearer token authentication on /api/* routes. */
  authSecret?: string;
  /** Optional per-IP rate limit per minute (defaults to 120). */
  rateLimitPerMin?: number;
  /** Optional control-plane root directory for /api/campaigns. */
  campaignRoot?: string;
  /** Optional shared queue & worker pool for /api/workers. */
  jobQueue?: DurableJobQueue;
  workerPool?: WorkerPool;
  /** Optional PortfolioCatalog for tenant-isolated /api/portfolio/* endpoints. */
  portfolioCatalog?: PortfolioCatalog;
  /** Optional PortfolioProgressTracker for /api/portfolio/progress endpoints. */
  progressTracker?: PortfolioProgressTracker;
  /** Optional AI provider configuration for /api/copilot (defaults to deterministic 'none'). */
  aiProvider?: AiProviderConfig;
  /** Optional persistent state directory wiring jobQueue, workerPool, portfolioCatalog, and releaseCollector. */
  stateDir?: string;
  /** Optional allowlist of root directories that /api/* scan endpoints may inspect. Defaults to the campaign root only. */
  allowedRoots?: string[];
  /** Explicitly opt into unauthenticated mode on loopback (not recommended; blocked on non-loopback hosts). */
  allowUnauthenticated?: boolean;
}

export interface NexusServerHandle {
  url: string;
  port: number;
  authRequired: boolean;
  /** Auto-generated operator Bearer token when authSecret was omitted and allowUnauthenticated is not set. */
  authToken?: string;
  close(): Promise<void>;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function setSecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none';");
}

function isAllowedLoopbackHostHeader(hostHeader: string | undefined, boundHost: string): boolean {
  if (!LOOPBACK_HOSTS.has(boundHost)) return true;
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  // Strip optional :port (IPv6 [::1]:4310 or 127.0.0.1:4310)
  const hostOnly = trimmed.startsWith('[')
    ? trimmed.slice(0, trimmed.indexOf(']') + 1)
    : trimmed.split(':')[0] ?? '';
  return LOOPBACK_HOSTS.has(hostOnly);
}

function assertDirWithinAllowedRoots(targetDir: string, allowedRoots: string[]): void {
  const absTarget = path.resolve(targetDir);
  if (!allowedRoots.some((r) => isInsideReal(r, absTarget))) {
    throw new Error(`Forbidden directory outside allowed roots: ${absTarget}`);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Nexus-Api-Version': '1.0',
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Request body exceeds 1 MiB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      if (!contentType.startsWith('application/json')) {
        return reject(new Error('Unsupported Media Type: Content-Type must be application/json'));
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return reject(new Error('Request body must be a JSON object'));
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function authorizeIfConfigured(
  req: IncomingMessage,
  authSecret: string | undefined,
  action: ControlPlaneAction,
  revoked?: TokenRevocationList,
): SignedRoleTokenPayload | undefined {
  if (!authSecret) return undefined;
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1];
  if (!token) {
    throw new Error('Missing Bearer authorization token.');
  }
  return assertTokenAuthorized(token, authSecret, action, revoked);
}

function resolveAiProviderConfig(explicit?: AiProviderConfig): AiProviderConfig {
  if (explicit) return explicit;
  const envKind = process.env.NEXUS_AI_PROVIDER as AiProviderKind | undefined;
  if (!envKind || envKind === 'none') return { kind: 'none' };
  return {
    kind: envKind,
    model: process.env.NEXUS_AI_MODEL,
    endpoint: process.env.NEXUS_AI_ENDPOINT,
    authEnvVar: process.env.NEXUS_AI_AUTH_ENV,
  };
}

export async function startNexusServer(opts: NexusServerOptions = {}): Promise<NexusServerHandle> {
  const host = opts.host ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(host) && !opts.authSecret) {
    throw new Error(`Refusing to bind non-loopback host "${host}" without authSecret configured.`);
  }
  const effectiveSecret = opts.authSecret ?? (opts.allowUnauthenticated ? undefined : randomBytes(24).toString('hex'));
  const defaultOperatorToken =
    !opts.authSecret && effectiveSecret
      ? issueAuthToken('local-operator', 'platform-admin', effectiveSecret, 86_400)
      : undefined;
  const requestedPort = opts.port ?? 4310;
  const maxReqs = opts.rateLimitPerMin ?? 120;
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  let totalRequests = 0;
  let totalScans = 0;
  let lastScanDurationMs = 0;
  let draining = false;
  const startedAt = Date.now();
  const sseClients = new Set<ServerResponse>();

  const emitEvent = (type: string, payload: unknown): void => {
    const chunk = `event: nexus\ndata: ${JSON.stringify({ type, ts: new Date().toISOString(), payload })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const resolvedCampaignRoot = opts.campaignRoot ?? opts.stateDir ?? process.cwd();
  const allowedRoots = (opts.allowedRoots ?? [resolvedCampaignRoot]).map((r) => path.resolve(r));
  const revocations = new TokenRevocationList(opts.stateDir ? path.join(opts.stateDir, 'revoked-jti.json') : undefined);
  const resolvedQueue = opts.jobQueue ?? new DurableJobQueue(opts.stateDir ? path.join(opts.stateDir, 'job-queue.json') : undefined);
  const resolvedPool = opts.workerPool ?? new WorkerPool(30_000, opts.stateDir ? path.join(opts.stateDir, 'workers.json') : undefined);
  const resolvedPortfolio = opts.portfolioCatalog ?? (opts.stateDir ? new PortfolioCatalog(path.join(opts.stateDir, 'portfolio.json')) : new PortfolioCatalog());
  const resolvedProgress = opts.progressTracker ?? new PortfolioProgressTracker(opts.stateDir ? path.join(opts.stateDir, 'portfolio-progress.json') : undefined);
  const resolvedCollector = new ReleaseIntelligenceCollector(opts.stateDir ? path.join(opts.stateDir, 'release-collector.json') : undefined);
  const resolvedGraph = opts.stateDir ? new CompatibilityKnowledgeGraph(path.join(opts.stateDir, 'compat-graph.json')) : createDefaultCompatibilityGraph();
  const resolvedWatchlist = new CompatibilityWatchlistStore(opts.stateDir ? path.join(opts.stateDir, 'watchlist.json') : undefined);
  const resolvedFailures = new FailureIntelligenceStore(opts.stateDir ? path.join(opts.stateDir, 'failure-intel.json') : undefined);
  const resolvedRecipeGov = new RecipeGovernanceRegistry(opts.stateDir ? new FileSystemRecipeGovernanceStore(path.join(opts.stateDir, 'recipe-governance.json')) : undefined);
  const resolvedAiConfig = resolveAiProviderConfig(opts.aiProvider);

  const server = http.createServer(async (req, res) => {
    totalRequests++;
    const reqUrl = new URL(req.url ?? '/', `http://${host}`);
    const corrId = String(req.headers['x-correlation-id'] ?? `nx-${Date.now().toString(36)}`);
    res.setHeader('X-Correlation-Id', corrId);
    setSecurityHeaders(res);

    if (!isAllowedLoopbackHostHeader(req.headers.host, host)) {
      sendJson(res, 403, { error: 'Forbidden Host header.' });
      return;
    }

    const ip = req.socket.remoteAddress ?? 'local';
    const now = Date.now();
    if (rateBuckets.size > 10_000) {
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now || rateBuckets.size > 10_000) rateBuckets.delete(k);
        if (rateBuckets.size <= 5_000) break;
      }
    }
    const bucket = rateBuckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      bucket.count++;
      if (bucket.count > maxReqs) {
        sendJson(res, 429, { error: 'Rate limit exceeded.' });
        return;
      }
    }

    try {
      if (req.method === 'GET' && reqUrl.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderDashboardHtml());
        return;
      }

      if (req.method === 'GET' && (reqUrl.pathname === '/health' || reqUrl.pathname === '/health/live')) {
        sendJson(res, 200, {
          ok: true,
          status: 'live',
          version: NEXUS_VERSION,
          apiVersion: '1.0',
          authRequired: Boolean(effectiveSecret),
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/health/startup') {
        sendJson(res, 200, { ok: true, status: 'started', version: NEXUS_VERSION });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/health/ready') {
        const ready = !draining;
        sendJson(res, ready ? 200 : 503, {
          ok: ready,
          status: ready ? 'ready' : 'draining',
          authConfigured: Boolean(effectiveSecret),
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/metrics') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const qMetrics = resolvedQueue?.getMetrics();
        const wUtil = resolvedPool?.getUtilization();
        const rss = process.memoryUsage().rss;
        const lines = [
          '# HELP nexus_http_requests_total Total HTTP requests handled',
          '# TYPE nexus_http_requests_total counter',
          `nexus_http_requests_total ${totalRequests}`,
          '# HELP nexus_process_rss_bytes Resident set size in bytes',
          '# TYPE nexus_process_rss_bytes gauge',
          `nexus_process_rss_bytes ${rss}`,
          '# HELP nexus_queue_jobs_queued Queued migration jobs',
          '# TYPE nexus_queue_jobs_queued gauge',
          `nexus_queue_jobs_queued ${qMetrics?.queued ?? 0}`,
          '# HELP nexus_workers_healthy Healthy registered workers',
          '# TYPE nexus_workers_healthy gauge',
          `nexus_workers_healthy ${wUtil?.healthyWorkers ?? 0}`,
          '# HELP nexus_scans_total Total /api/detect scans executed',
          '# TYPE nexus_scans_total counter',
          `nexus_scans_total ${totalScans}`,
          '# HELP nexus_last_scan_duration_ms Duration of the latest /api/detect scan in milliseconds',
          '# TYPE nexus_last_scan_duration_ms gauge',
          `nexus_last_scan_duration_ms ${lastScanDurationMs}`,
        ];
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
        res.end(lines.join('\n') + '\n');
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/openapi.json') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        sendJson(res, 200, {
          openapi: '3.1.0',
          info: { title: 'NEXUS Control-Plane API', version: NEXUS_VERSION },
          paths: {
            '/health': { get: { summary: 'Health check' } },
            '/api/events': { get: { summary: 'Real-time SSE event stream for control-plane updates' } },
            '/api/metrics/summary': { get: { summary: 'Structured JSON control-plane metrics summary for Web Dashboard' } },
            '/api/detect': { post: { summary: 'Scan and detect Node.js compatibility findings' } },
            '/api/preview': { post: { summary: 'Generate non-mutating migration diff preview' } },
            '/api/audit-security': { post: { summary: 'Run banking-grade security audit' } },
            '/api/risk': { post: { summary: 'Evaluate factorized migration risk' } },
            '/api/policy': { post: { summary: 'Evaluate enterprise migration policies' } },
            '/api/copilot': { post: { summary: 'Ask evidence-grounded AI Migration Copilot' } },
            '/api/coverage': { get: { summary: 'Explore automated, partial, manual, and unsupported migration coverage' } },
            '/api/monitor/check': { post: { summary: 'Evaluate upstream release snapshot against compatibility knowledge graph' } },
            '/api/intelligence/freshness': { get: { summary: 'Evaluate knowledge freshness and staleness states' } },
            '/api/intelligence/watchlist': { get: { summary: 'Evaluate compatibility watchlists with deduplicated alerts' }, post: { summary: 'Register or update a monitored application watchlist entry' } },
            '/api/intelligence/failures': { get: { summary: 'List sanitized migration failure intelligence records' }, post: { summary: 'Record and classify a sanitized migration failure' } },
            '/api/intelligence/recipe-health': { get: { summary: 'Inspect recipe governance health and quality metrics' } },
            '/api/campaigns': { get: { summary: 'List migration campaigns and fleet metrics' }, post: { summary: 'Create a new migration campaign' } },
            '/api/jobs/enqueue': { post: { summary: 'Enqueue a migration job into the durable job queue' } },
            '/api/workers': { get: { summary: 'Inspect worker pool and durable job queue utilization' } },
            '/api/workers/register': { post: { summary: 'Register a distributed migration worker' } },
            '/api/workers/heartbeat': { post: { summary: 'Send worker heartbeat' } },
            '/api/workers/lease': { post: { summary: 'Lease next eligible job for a worker' } },
            '/api/workers/complete': { post: { summary: 'Mark leased job completed' } },
            '/api/workers/fail': { post: { summary: 'Mark leased job failed' } },
            '/api/plugins': { get: { summary: 'List registered plugins and metadata' } },
            '/api/portfolio/summary': { get: { summary: 'Tenant-isolated enterprise portfolio technology summary' } },
            '/api/portfolio/priorities': { get: { summary: 'Tenant-isolated application modernization priorities' } },
            '/api/portfolio/progress': { get: { summary: 'Tenant-isolated portfolio modernization progress summary' }, post: { summary: 'Record application modernization progress stage' } },
            '/api/portfolio/export': { get: { summary: 'Redacted tenant-isolated CSV/JSON portfolio export' } },
          },
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/events') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(`event: nexus\ndata: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/plugins') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const dir = reqUrl.searchParams.get('dir') ?? '.';
        assertDirWithinAllowedRoots(dir, allowedRoots);
        const mgr = new PluginManager(dir);
        sendJson(res, 200, { schema: 1, plugins: mgr.list() });
        return;
      }

      if ((req.method === 'GET' || req.method === 'POST') && reqUrl.pathname.startsWith('/api/portfolio/')) {
        const actor = authorizeIfConfigured(
          req,
          effectiveSecret,
          req.method === 'POST' ? 'register-repo' : 'read-metrics',
          revocations,
        );
        const headerOrg = typeof req.headers['x-nexus-org'] === 'string' ? req.headers['x-nexus-org'] : undefined;
        const queryOrg = reqUrl.searchParams.get('orgId') ?? undefined;
        if (!headerOrg || (queryOrg && queryOrg !== headerOrg)) {
          sendJson(res, 403, { error: 'Missing or mismatched x-nexus-org tenant header.' });
          return;
        }
        if (actor && !actor.orgId) {
          sendJson(res, 403, { error: 'Auth token is missing orgId; tenant routes require an org-bound token.' });
          return;
        }
        if (actor?.orgId && actor.orgId !== headerOrg) {
          sendJson(res, 403, { error: `Token orgId "${actor.orgId}" is not authorized for tenant "${headerOrg}".` });
          return;
        }
        const catalog = resolvedPortfolio;
        if (req.method === 'GET' && reqUrl.pathname === '/api/portfolio/summary') {
          sendJson(res, 200, catalog.summarizeTechnologyInventory(headerOrg));
          return;
        }
        if (req.method === 'GET' && reqUrl.pathname === '/api/portfolio/priorities') {
          sendJson(res, 200, { orgId: headerOrg, priorities: prioritizePortfolio(catalog, headerOrg) });
          return;
        }
        if (req.method === 'GET' && reqUrl.pathname === '/api/portfolio/progress') {
          const repos = catalog.listRepositories(headerOrg);
          sendJson(res, 200, resolvedProgress.summarize(headerOrg, repos.length));
          return;
        }
        if (req.method === 'POST' && reqUrl.pathname === '/api/portfolio/progress') {
          const body = await readJsonBody(req);
          if (typeof body.appId !== 'string' || !body.appId || typeof body.stage !== 'string' || !body.stage) {
            sendJson(res, 400, { error: 'Missing required "appId" and "stage" strings.' });
            return;
          }
          const state = {
            appId: body.appId,
            orgId: headerOrg,
            stage: body.stage as ProgressLifecycleStage,
            blocked: body.blocked === true,
            failed: body.failed === true,
            updatedAt: new Date().toISOString(),
          };
          resolvedProgress.record(state);
          emitEvent('portfolio.progress', { orgId: headerOrg, appId: state.appId, stage: state.stage, actor: actor?.sub });
          sendJson(res, 200, { ok: true, state });
          return;
        }
        if (req.method === 'GET' && reqUrl.pathname === '/api/portfolio/export') {
          const fmt = reqUrl.searchParams.get('format') === 'csv' ? 'csv' : 'json';
          const out = exportPortfolioReport(catalog, headerOrg, fmt);
          if (fmt === 'csv') {
            res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' });
            res.end(out);
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(out);
          }
          return;
        }
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/coverage') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const from = Number(reqUrl.searchParams.get('from') ?? '18');
        const to = Number(reqUrl.searchParams.get('to') ?? '24');
        const framework = reqUrl.searchParams.get('framework') ?? undefined;
        const packageManager = reqUrl.searchParams.get('pm') ?? undefined;
        const risk = reqUrl.searchParams.get('risk') as 'low' | 'medium' | 'high' | null;
        sendJson(res, 200, exploreMigrationCoverage({
          fromMajor: Number.isFinite(from) ? from : 18,
          toMajor: Number.isFinite(to) ? to : 24,
          framework,
          packageManager,
          risk: risk ?? undefined,
        }));
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/monitor/check') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        const records = Array.isArray(body.records) ? body.records : [];
        const report = runCompatibilityMonitor(records, resolvedGraph, resolvedCollector);
        sendJson(res, 200, report);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/intelligence/freshness') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        sendJson(res, 200, evaluateKnowledgeFreshness(resolvedCollector, resolvedGraph));
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/intelligence/watchlist') {
        const actor = authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const orgId = typeof req.headers['x-nexus-org'] === 'string' ? req.headers['x-nexus-org'] : undefined;
        if (actor && !actor.orgId) {
          sendJson(res, 403, { error: 'Auth token is missing orgId; tenant routes require an org-bound token.' });
          return;
        }
        if (actor?.orgId && orgId !== actor.orgId) {
          sendJson(res, 403, { error: `Token orgId "${actor.orgId}" is not authorized for tenant "${orgId ?? ''}".` });
          return;
        }
        sendJson(res, 200, {
          entries: resolvedWatchlist.list(orgId),
          evaluations: resolvedWatchlist.evaluateAll(resolvedGraph, resolvedCollector, orgId),
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/intelligence/watchlist') {
        const actor = authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.appId !== 'string' || !body.appId || typeof body.orgId !== 'string' || !body.orgId) {
          sendJson(res, 400, { error: 'Missing required "appId" and "orgId" strings.' });
          return;
        }
        if (actor && !actor.orgId) {
          sendJson(res, 403, { error: 'Auth token is missing orgId; tenant routes require an org-bound token.' });
          return;
        }
        if (actor?.orgId && body.orgId !== actor.orgId) {
          sendJson(res, 403, { error: `Token orgId "${actor.orgId}" is not authorized for tenant "${body.orgId}".` });
          return;
        }
        const headerOrg = typeof req.headers['x-nexus-org'] === 'string' ? req.headers['x-nexus-org'] : undefined;
        if (actor?.orgId && headerOrg && headerOrg !== actor.orgId) {
          sendJson(res, 403, { error: `Token orgId "${actor.orgId}" is not authorized for tenant "${headerOrg}".` });
          return;
        }
        const entry = resolvedWatchlist.upsert({
          appId: body.appId,
          orgId: body.orgId,
          currentNodeMajor: typeof body.currentNodeMajor === 'number' ? body.currentNodeMajor : 18,
          targetNodeMajor: typeof body.targetNodeMajor === 'number' ? body.targetNodeMajor : 24,
          frameworks: Array.isArray(body.frameworks) ? body.frameworks.map(String) : [],
          dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : [],
          nativeAddons: Array.isArray(body.nativeAddons) ? body.nativeAddons.map(String) : [],
        });
        emitEvent('intelligence.watchlist', { appId: entry.appId, orgId: entry.orgId });
        sendJson(res, 201, entry);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/intelligence/failures') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        sendJson(res, 200, {
          countsByCategory: resolvedFailures.summarizeByCategory(),
          records: resolvedFailures.list(),
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/intelligence/failures') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.id !== 'string' || !body.id || typeof body.message !== 'string' || !body.message) {
          sendJson(res, 400, { error: 'Missing required "id" and "message" strings.' });
          return;
        }
        const record = resolvedFailures.recordFailure({
          id: body.id,
          message: body.message,
          recipeId: typeof body.recipeId === 'string' ? body.recipeId : undefined,
          kbId: typeof body.kbId === 'string' ? body.kbId : undefined,
          nodeMajor: typeof body.nodeMajor === 'number' ? body.nodeMajor : 24,
        });
        emitEvent('intelligence.failure', { id: record.id, category: record.category });
        sendJson(res, 201, record);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/intelligence/recipe-health') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const freshness = evaluateKnowledgeFreshness(resolvedCollector, resolvedGraph);
        sendJson(res, 200, evaluateRecipeHealth(resolvedRecipeGov, freshness, resolvedFailures));
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/detect') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const t0 = Date.now();
        const report = await detectInDir(body.dir);
        totalScans++;
        lastScanDurationMs = Date.now() - t0;
        sendJson(res, 200, report);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/enterprise-analyze') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        const dir = typeof body.dir === 'string' ? body.dir : '';
        if (!dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(dir, allowedRoots);
        const fromMajor = typeof body.fromMajor === 'number' ? body.fromMajor : 18;
        const toMajor = typeof body.toMajor === 'number' ? body.toMajor : 24;
        const inventory = discoverEnterpriseInventory(dir, toMajor);
        const detect = await detectInDir(dir);
        const depsIntel = await analyzeDependencyIntelligence(dir, fromMajor, toMajor);
        const kafka = await analyzeKafkaArchitecture(dir);
        const apiAndInfra = await analyzeDatabaseCloudAndApis(dir);
        const tsModule = analyzeTypeScriptAndModules(dir, toMajor);
        const kbPlan = planMigration(fromMajor, toMajor);
        const recommendations = buildEnterpriseRecommendations({
          fromMajor,
          toMajor,
          inventory,
          depsIntel,
          detect,
          kbPlan,
          kafka,
          apiAndInfra,
          tsModule,
        });
        sendJson(res, 200, { schema: 1, inventory, depsIntel, kafka, apiAndInfra, tsModule, recommendations });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/recommendations') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        const dir = typeof body.dir === 'string' ? body.dir : '';
        if (!dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(dir, allowedRoots);
        const fromMajor = typeof body.fromMajor === 'number' ? body.fromMajor : 18;
        const toMajor = typeof body.toMajor === 'number' ? body.toMajor : 24;
        const [detect, depsIntel, kafka, apiAndInfra] = await Promise.all([
          detectInDir(dir),
          analyzeDependencyIntelligence(dir, fromMajor, toMajor),
          analyzeKafkaArchitecture(dir),
          analyzeDatabaseCloudAndApis(dir),
        ]);
        const report = buildEnterpriseRecommendations({
          fromMajor,
          toMajor,
          inventory: discoverEnterpriseInventory(dir, toMajor),
          depsIntel,
          detect,
          kbPlan: planMigration(fromMajor, toMajor),
          kafka,
          apiAndInfra,
          tsModule: analyzeTypeScriptAndModules(dir, toMajor),
        });
        const filtered = body.filters ? filterRecommendations(report, body.filters as Parameters<typeof filterRecommendations>[1]) : report.recommendations;
        sendJson(res, 200, { ...report, totalRecommendations: filtered.length, recommendations: filtered });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/fixes') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const dir = reqUrl.searchParams.get('root') || reqUrl.searchParams.get('dir') || '';
        if (!dir) {
          sendJson(res, 400, { error: 'Missing required "root" query parameter.' });
          return;
        }
        assertDirWithinAllowedRoots(dir, allowedRoots);
        const detect = await detectInDir(dir, { useCache: false, workers: 1 });
        sendJson(res, 200, { ...buildReviewSnapshot(dir, detect), root: path.resolve(dir) });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/fixes/recheck') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        const rootDir = typeof body.root === 'string' ? body.root : (typeof body.dir === 'string' ? body.dir : '');
        const fixId = typeof body.fixId === 'string' ? body.fixId : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!rootDir || !fixId || !message) {
          sendJson(res, 400, { error: 'Missing required "root", "fixId", or "message".' });
          return;
        }
        assertDirWithinAllowedRoots(rootDir, allowedRoots);
        const recorded = readFixHistory(rootDir).find(entry => entry.id === fixId);
        if (!recorded) {
          sendJson(res, 404, { error: 'Fix entry not found.' });
          return;
        }
        // read-metrics credentials may generate a prompt, never mutate repository history.
        const entry = { ...recorded, resolutionStatus: 'pending' as const };
        const recheckPrompt = buildRecheckPrompt(entry, message);
        sendJson(res, 200, { schema: 1, entry, recheckPrompt, persisted: false });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/visualize') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const kind = typeof body.kind === 'string' ? body.kind : 'module-graph';
        const format = typeof body.format === 'string' ? body.format : 'svg';
        const fromMajor = typeof body.fromMajor === 'number' ? body.fromMajor : 18;
        const toMajor = typeof body.toMajor === 'number' ? body.toMajor : 24;

        const model = kind === 'deps-graph'
          ? dependencyGraphToDiagram(buildDependencyGraph(path.resolve(body.dir)))
          : kind === 'hops'
            ? hopsToDiagram(buildHops(fromMajor, 'stepwise', {}, toMajor))
            : kind === 'findings'
              ? findingsHeatmapToDiagram(await detectInDir(body.dir))
              : moduleGraphToDiagram(await buildModuleSymbolGraph(path.resolve(body.dir)));

        const content = format === 'mermaid'
          ? renderMermaid(model)
          : format === 'dot'
            ? renderDot(model)
            : renderSvg(model);

        sendJson(res, 200, { schema: 1, kind, format, content, model });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/preview') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const report = await generateMigrationPreview(body.dir, {
          fromMajor: typeof body.fromMajor === 'number' ? body.fromMajor : 18,
          toMajor: typeof body.toMajor === 'number' ? body.toMajor : 24,
          includeConfig: body.includeConfig === true,
        });
        sendJson(res, 200, report);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/audit-security') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const report = await auditBankingSecurity(body.dir);
        sendJson(res, 200, report);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/risk') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const fromMajor = typeof body.fromMajor === 'number' ? body.fromMajor : 18;
        const toMajor = typeof body.toMajor === 'number' ? body.toMajor : 24;
        const det = await detectInDir(body.dir);
        const sec = await auditBankingSecurity(body.dir);
        let incompatibleDepsCount = 0;
        let nativeAddonsCount = 0;
        try {
          const depsPlan = await planDependencyUpgrade(body.dir, { fromMajor, toMajor });
          nativeAddonsCount = depsPlan.nativeModules.modules.length;
          incompatibleDepsCount = depsPlan.recommendations.filter(
            (r) => r.action === 'upgrade' || r.action === 'replace' || r.action === 'manual-review',
          ).length;
        } catch {
          // Directory may lack package.json; keep 0 fallback
        }
        const risk = evaluateFactorizedMigrationRisk({
          fromMajor,
          toMajor,
          breakingApiCount: det.findings.filter((f) => f.severity === 'must-fix').length,
          deprecatedApiCount: det.findings.filter((f) => f.severity !== 'must-fix').length,
          incompatibleDepsCount,
          nativeAddonsCount,
          securityFindingsCount: sec.criticalCount + sec.highCount,
          hasAuthOrDbIntegration: sec.bankingProfile.domainsDetected.length > 0,
          hasTests: true,
          affectedModules: [...new Set(det.findings.map((f) => f.file))],
        });
        sendJson(res, 200, risk);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/policy') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        const policyReport = evaluateMigrationPolicies(DEFAULT_ENTERPRISE_POLICY_RULES, {
          environment: body.environment === 'production' || body.environment === 'staging' ? body.environment : 'development',
          targetNodeMajor: typeof body.toMajor === 'number' ? body.toMajor : 24,
          isBankingService: body.isBankingService === true,
          riskScore: typeof body.riskScore === 'number' ? body.riskScore : 20,
          highRiskChangesCount: typeof body.highRiskChangesCount === 'number' ? body.highRiskChangesCount : 0,
          testsPassed: body.testsPassed !== false,
          manualApprovalGranted: body.manualApprovalGranted === true,
          productionDeployAuthorized: body.productionDeployAuthorized === true,
          autoDeployRequested: body.autoDeployRequested === true,
        });
        sendJson(res, 200, policyReport);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/copilot') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const body = await readJsonBody(req);
        if (typeof body.dir !== 'string' || !body.dir) {
          sendJson(res, 400, { error: 'Missing required "dir" string.' });
          return;
        }
        assertDirWithinAllowedRoots(body.dir, allowedRoots);
        const q = typeof body.question === 'string' && body.question.trim() ? body.question : 'Summarize migration risks and next steps.';
        const ans = await askMigrationCopilot(body.dir, q, {
          fromMajor: typeof body.fromMajor === 'number' ? body.fromMajor : 18,
          toMajor: typeof body.toMajor === 'number' ? body.toMajor : 24,
          provider: createAiProvider(resolvedAiConfig),
        });
        sendJson(res, 200, ans);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/campaigns') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        sendJson(res, 200, {
          metrics: computeFleetMetrics(resolvedCampaignRoot),
          campaigns: listCampaigns(resolvedCampaignRoot),
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/campaigns') {
        const actor = authorizeIfConfigured(req, effectiveSecret, 'create-campaign', revocations);
        const body = await readJsonBody(req);
        if (typeof body.id !== 'string' || typeof body.name !== 'string' || !Array.isArray(body.repos)) {
          sendJson(res, 400, { error: 'Missing required "id", "name", and "repos" fields.' });
          return;
        }
        for (const repo of body.repos as Array<{ path?: unknown; repoPath?: unknown }>) {
          const rPath = typeof repo?.path === 'string' ? repo.path : typeof repo?.repoPath === 'string' ? repo.repoPath : '';
          if (!rPath.trim()) {
            sendJson(res, 400, { error: 'Each campaign repo requires a non-empty path.' });
            return;
          }
          assertDirWithinAllowedRoots(rPath, allowedRoots);
        }
        const campaign = createCampaign(resolvedCampaignRoot, {
          id: body.id,
          name: body.name,
          fromMajor: typeof body.fromMajor === 'number' ? body.fromMajor : 18,
          toMajor: typeof body.toMajor === 'number' ? body.toMajor : 24,
          repos: body.repos as CampaignRepoSpec[],
          actorRole: (actor?.role ?? 'migration-admin') as EnterpriseRole,
        });
        emitEvent('campaign.created', { id: campaign.id, status: campaign.status });
        sendJson(res, 201, campaign);
        return;
      }

      const campMatch = /^\/api\/campaigns\/([^/]+)\/(pause|resume|cancel|approve)$/.exec(reqUrl.pathname);
      if (req.method === 'POST' && campMatch) {
        const campId = decodeURIComponent(campMatch[1]!);
        const op = campMatch[2]!;
        const actor = authorizeIfConfigured(
          req,
          effectiveSecret,
          op === 'approve' ? 'approve-high-risk' : 'run-campaign',
          revocations,
        );
        const role = (actor?.role ?? (op === 'approve' ? 'approver' : 'migration-admin')) as EnterpriseRole;
        let updated;
        if (op === 'pause') updated = pauseCampaign(resolvedCampaignRoot, campId, role);
        else if (op === 'resume') updated = resumeCampaign(resolvedCampaignRoot, campId, role);
        else if (op === 'cancel') updated = cancelCampaign(resolvedCampaignRoot, campId, role);
        else {
          const body = await readJsonBody(req);
          if (typeof body.repoId !== 'string' || !body.repoId) {
            sendJson(res, 400, { error: 'Missing required "repoId" string.' });
            return;
          }
          updated = approveCampaignJob(resolvedCampaignRoot, campId, body.repoId, role);
        }
        emitEvent(`campaign.${op}`, { id: updated.id, status: updated.status });
        sendJson(res, 200, updated);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/metrics/summary') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        const campaigns = listCampaigns(resolvedCampaignRoot);
        sendJson(res, 200, {
          totalRequests,
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          rssBytes: process.memoryUsage().rss,
          queue: resolvedQueue.getMetrics(),
          workers: resolvedPool.getUtilization(),
          campaignsCount: campaigns.length,
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/workers') {
        authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        sendJson(res, 200, {
          queue: resolvedQueue.getMetrics(),
          utilization: resolvedPool.getUtilization(),
          workers: resolvedPool.listWorkers(),
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/jobs/enqueue') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.id !== 'string' || typeof body.dedupeKey !== 'string' || typeof body.campaignId !== 'string' || typeof body.serviceId !== 'string' || typeof body.repoPath !== 'string') {
          sendJson(res, 400, { error: 'Missing required job fields (id, dedupeKey, campaignId, serviceId, repoPath).' });
          return;
        }
        assertDirWithinAllowedRoots(body.repoPath, allowedRoots);
        const enqueued = resolvedQueue.enqueue({
          id: body.id,
          dedupeKey: body.dedupeKey,
          campaignId: body.campaignId,
          serviceId: body.serviceId,
          repoPath: body.repoPath,
          priority: typeof body.priority === 'number' ? body.priority : undefined,
          dependsOn: Array.isArray(body.dependsOn) ? body.dependsOn.map(String) : undefined,
          maxAttempts: typeof body.maxAttempts === 'number' ? body.maxAttempts : undefined,
          ttlMs: typeof body.ttlMs === 'number' ? body.ttlMs : undefined,
        });
        emitEvent('job.enqueued', { id: enqueued.job.id, campaignId: enqueued.job.campaignId, status: enqueued.job.status });
        sendJson(res, 201, enqueued);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/workers/register') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.workerId !== 'string' || !body.workerId) {
          sendJson(res, 400, { error: 'Missing required "workerId" string.' });
          return;
        }
        const reg = resolvedPool.registerWorker(
          body.workerId,
          Array.isArray(body.capabilities) ? body.capabilities.map(String) : ['node24', 'ast'],
          typeof body.maxConcurrency === 'number' ? body.maxConcurrency : 2,
        );
        emitEvent('worker.registered', { workerId: reg.workerId, status: reg.status });
        sendJson(res, 200, reg);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/workers/heartbeat') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.workerId !== 'string' || !body.workerId) {
          sendJson(res, 400, { error: 'Missing required "workerId" string.' });
          return;
        }
        const reg = resolvedPool.heartbeat(body.workerId);
        sendJson(res, 200, reg);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/workers/lease') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.workerId !== 'string' || !body.workerId) {
          sendJson(res, 400, { error: 'Missing required "workerId" string.' });
          return;
        }
        const leaseMs = typeof body.leaseMs === 'number' ? body.leaseMs : 30_000;
        const job = resolvedPool.assignNext(resolvedQueue, body.workerId, leaseMs);
        if (job) emitEvent('job.leased', { id: job.id, workerId: body.workerId });
        sendJson(res, 200, { job });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/workers/complete') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.workerId !== 'string' || typeof body.jobId !== 'string') {
          sendJson(res, 400, { error: 'Missing required "workerId" and "jobId" strings.' });
          return;
        }
        resolvedPool.completeJob(resolvedQueue, body.workerId, body.jobId);
        emitEvent('job.completed', { id: body.jobId, workerId: body.workerId });
        sendJson(res, 200, { ok: true, jobId: body.jobId });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/workers/fail') {
        authorizeIfConfigured(req, effectiveSecret, 'register-repo', revocations);
        const body = await readJsonBody(req);
        if (typeof body.workerId !== 'string' || typeof body.jobId !== 'string') {
          sendJson(res, 400, { error: 'Missing required "workerId" and "jobId" strings.' });
          return;
        }
        resolvedPool.failJob(resolvedQueue, body.workerId, body.jobId, typeof body.error === 'string' ? body.error : 'Worker job failure');
        emitEvent('job.failed', { id: body.jobId, workerId: body.workerId });
        sendJson(res, 200, { ok: true, jobId: body.jobId });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/auth/revoke') {
        const actor = authorizeIfConfigured(req, effectiveSecret, 'read-metrics', revocations);
        if (!actor?.jti) {
          sendJson(res, 401, { error: 'Auth token is missing jti.' });
          return;
        }
        const body = await readJsonBody(req);
        const requested = typeof body.jti === 'string' ? body.jti : actor.jti;
        if (requested !== actor.jti && actor.role !== 'platform-admin') {
          sendJson(res, 403, { error: 'Only a platform-admin can revoke another token.' });
          return;
        }
        revocations.revoke(requested);
        sendJson(res, 200, { revoked: true });
        return;
      }

      sendJson(res, 404, { error: `Not found: ${req.method} ${reqUrl.pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = /Unsupported Media Type/i.test(msg)
        ? 415
        : /Forbidden directory|Unauthorized role/i.test(msg)
          ? 403
          : /token|Unauthorized/i.test(msg)
            ? 401
            : 400;
      sendJson(res, status, { error: msg });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : requestedPort;
  return {
    url: `http://${host}:${port}`,
    port,
    authRequired: Boolean(effectiveSecret),
    ...(defaultOperatorToken ? { authToken: defaultOperatorToken } : {}),
    close: () => {
      draining = true;
      for (const client of sseClients) {
        try { client.end(); } catch {}
      }
      sseClients.clear();
      return new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}
