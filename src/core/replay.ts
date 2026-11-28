import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { compareEvidence, type CompareReport } from '../baseline/compare.js';
import { ResultsFileSchema } from '../baseline/schema.js';
import { redactSecrets } from './egress.js';
import { NexusRefusal } from './error-catalogue.js';
import { isInside } from './inside.js';
import { resolveOut, SafeOutError } from './safe-out.js';
import { writeOutputAtomic } from './safe-write.js';

/**
 * Differential replay engine (M046 / GA:T82 / GAP-030):
 * Runs the same synthetic scenario requests against an old Node runtime and Node 24,
 * normalises volatile fields, hashes bodies without storing payloads or header values,
 * checks process survival after the requests (catching unhandled-rejection crashes like SC-099),
 * and compares both runs via `compareEvidence`.
 */

export const ReplayRequestSchema = z.object({
  id: z.string().regex(/^SC-\d{3,}$/),
  method: z.string().default('GET'),
  path: z.string().startsWith('/'),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
});

export const ReplayRequestsFileSchema = z.object({
  schema: z.literal(1),
  synthetic: z.boolean().optional(),
  ignoreKeys: z.array(z.string()).optional(),
  replacements: z.array(z.object({ pattern: z.string(), with: z.string() })).optional(),
  requests: z.array(ReplayRequestSchema).min(1),
});

export type ReplayRequest = z.infer<typeof ReplayRequestSchema>;
export type ReplayRequestsFile = z.infer<typeof ReplayRequestsFileSchema>;

export interface ReplayTargetSpec {
  label: 'old' | 'new';
  project: string;
  nodeBin: string;
  startCommand: string;
  healthPath: string;
  requests: ReplayRequest[];
  settleMs: number;
}

export interface ReplayRawResponse {
  id: string;
  status: number;
  headers: string[];
  body: string;
  durationMs: number;
}

export interface ReplayTargetOutcome {
  nodeVersion: string;
  nodeMajor: number;
  startupMs: number;
  peakRssBytes: number | null;
  processDied: boolean;
  exitCode: number | null;
  responses: ReplayRawResponse[];
}

export interface ReplayPort {
  runTarget(spec: ReplayTargetSpec): Promise<ReplayTargetOutcome>;
}

export interface DifferentialReplayOptions {
  project: string;
  requests: string;
  out: string;
  oldNode: string;
  newNode: string;
  startCommand: string;
  healthPath?: string;
  settleMs?: number;
  serviceName?: string;
  allowSynthetic?: boolean;
}

export interface DifferentialReplayReport {
  schema: 1;
  kind: 'nexus-replay';
  service: string;
  verdict: 'CLEAN' | 'FINDINGS';
  processDiedOld: boolean;
  processDiedNew: boolean;
  oldRuntime: { nodeVersion: string; nodeMajor: number; startupMs: number; peakRssBytes: number | null };
  newRuntime: { nodeVersion: string; nodeMajor: number; startupMs: number; peakRssBytes: number | null };
  compare: CompareReport;
  files: { oldResults: string; newResults: string; compare: string; summary: string };
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function containsSensitivePattern(value: unknown): string | null {
  if (typeof value === 'string') {
    for (const m of value.matchAll(/\b\d{13,19}\b/g)) {
      if (luhnValid(m[0])) return 'PAN-like Luhn number';
    }
    if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(value)) return 'IBAN-like string';
    if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(value)) return 'email-address pattern';
    return null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = containsSensitivePattern(v);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      const hit = containsSensitivePattern(v);
      if (hit) return hit;
    }
  }
  return null;
}

/** GAP-030: Refuse scenario files containing PAN/IBAN/email patterns unless marked `synthetic: true`. Never prints the value. */
export function assertSyntheticRequests(doc: ReplayRequestsFile, allowSynthetic = false): void {
  if (doc.synthetic === true || allowSynthetic) return;
  for (const req of doc.requests) {
    const hit = containsSensitivePattern(req.body) ?? containsSensitivePattern(req.headers) ?? containsSensitivePattern(req.path);
    if (hit) {
      throw new NexusRefusal(
        'NX-E110',
        `Scenario ${req.id} contains a ${hit} and is not marked synthetic: true. Refusing to replay non-synthetic data.`,
        'Replace with dummy data and set "synthetic": true in the scenario file.',
      );
    }
  }
}

const sortKeys = (v: unknown, ignoreKeys: Set<string>): unknown =>
  Array.isArray(v)
    ? v.map((x) => sortKeys(x, ignoreKeys))
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v as Record<string, unknown>).filter((k) => !ignoreKeys.has(k)).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k], ignoreKeys)]))
      : v;

export function normaliseBodyForHash(text: string, ignoreKeys: Set<string>, replacements: Array<[RegExp, string]>): string {
  let body = text;
  try {
    body = JSON.stringify(sortKeys(JSON.parse(text), ignoreKeys));
  } catch { /* non-JSON body hashed directly */ }
  for (const [re, to] of replacements) body = body.replace(re, to);
  return body;
}

function readServiceName(projectDir: string, override?: string): string {
  if (override) return override;
  try {
    const pkg = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as { name?: unknown };
    if (typeof pkg.name === 'string' && pkg.name.trim().length > 0) return pkg.name.trim();
  } catch { /* fall back */ }
  return path.basename(projectDir);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function sendLoopback(port: number, req: ReplayRequest): Promise<ReplayRawResponse> {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const payload = req.body === undefined ? undefined : typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const headers: Record<string, string | number> = { ...(req.headers ?? {}) };
    if (payload !== undefined) {
      headers['content-length'] = Buffer.byteLength(payload);
      if (typeof req.body !== 'string' && !headers['content-type']) headers['content-type'] = 'application/json';
    }
    const r = http.request({
      protocol: 'http:',
      hostname: '127.0.0.1',
      port,
      method: req.method || 'GET',
      path: req.path,
      headers,
      timeout: 15_000,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({
        id: req.id,
        status: res.statusCode ?? 0,
        headers: Object.keys(res.headers).sort(),
        body: Buffer.concat(chunks).toString('utf8'),
        durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
      }));
    });
    const fail = () => resolve({
      id: req.id, status: 0, headers: [], body: '',
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
    });
    r.on('timeout', () => { r.destroy(); fail(); });
    r.on('error', fail);
    r.end(payload);
  });
}

async function waitForHealth(port: number, healthPath: string, exited: () => boolean): Promise<number> {
  const start = Date.now();
  while (Date.now() - start < 15_000) {
    if (exited()) throw new NexusRefusal('NX-E110', 'Target service exited before becoming healthy.');
    const res = await sendLoopback(port, { id: 'SC-000', method: 'GET', path: healthPath });
    if (res.status > 0 && res.status < 500) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new NexusRefusal('NX-E110', 'Target service did not respond on health check within 15s.');
}

export const defaultReplayPort: ReplayPort = {
  async runTarget(spec: ReplayTargetSpec): Promise<ReplayTargetOutcome> {
    if (!existsSync(spec.nodeBin)) {
      throw new NexusRefusal('NX-E101', `Node binary not found: ${spec.nodeBin}`);
    }
    const port = await freePort();
    const parts = spec.startCommand.trim().split(/\s+/);
    const child = spawn(spec.nodeBin, parts, {
      cwd: spec.project,
      shell: false,
      env: { PATH: process.env.PATH ?? '', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test' },
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    let exited = false;
    let exitCode: number | null = null;
    child.on('exit', (code) => { exited = true; exitCode = code; });
    try {
      const startupMs = await waitForHealth(port, spec.healthPath, () => exited);
      const responses: ReplayRawResponse[] = [];
      for (const req of spec.requests) {
        responses.push(await sendLoopback(port, req));
      }
      if (spec.settleMs > 0) await new Promise((r) => setTimeout(r, spec.settleMs));
      const verRes = await new Promise<{ version: string; major: number }>((resolve) => {
        const p = spawn(spec.nodeBin, ['-p', 'process.versions.node'], { shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
        let out = '';
        p.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); });
        p.on('close', () => {
          const v = out.trim() || '0.0.0';
          resolve({ version: v, major: Number(v.split('.')[0]) || 0 });
        });
      });
      return {
        nodeVersion: verRes.version,
        nodeMajor: verRes.major,
        startupMs,
        peakRssBytes: null,
        processDied: exited,
        exitCode,
        responses,
      };
    } finally {
      if (!exited) child.kill('SIGTERM');
    }
  },
};

export async function runDifferentialReplay(
  opts: DifferentialReplayOptions,
  port: ReplayPort = defaultReplayPort,
): Promise<DifferentialReplayReport> {
  const projectDir = path.resolve(opts.project);
  const outDir = path.resolve(opts.out);
  if (isInside(outDir, projectDir)) {
    throw new NexusRefusal('NX-E106', 'Refusing to write evidence inside the project directory.', 'Pass --out outside the service repository.');
  }
  try {
    resolveOut(outDir, { projectDirs: [projectDir], kind: 'dir', allowMissingParent: true });
  } catch (e) {
    throw new NexusRefusal('NX-E106', e instanceof SafeOutError || e instanceof Error ? e.message : 'Invalid output path.');
  }

  let rawReq: unknown;
  try {
    rawReq = JSON.parse(readFileSync(path.resolve(opts.requests), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new NexusRefusal('NX-E805', `Scenario requests file cannot be read: ${opts.requests}`);
  }
  const parsedReq = ReplayRequestsFileSchema.safeParse(rawReq);
  if (!parsedReq.success) {
    throw new NexusRefusal('NX-E806', 'Scenario requests file does not match schema.');
  }
  assertSyntheticRequests(parsedReq.data, opts.allowSynthetic);

  const service = readServiceName(projectDir, opts.serviceName);
  const healthPath = opts.healthPath ?? '/health';
  const settleMs = opts.settleMs ?? 250;

  const ignoreKeys = new Set(parsedReq.data.ignoreKeys ?? []);
  const replacements: Array<[RegExp, string]> = [
    [/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<timestamp>'],
    [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>'],
    ...(parsedReq.data.replacements ?? []).map((r): [RegExp, string] => [new RegExp(r.pattern, 'g'), String(r.with)]),
  ];

  const toResultsDoc = (label: 'old' | 'new', outcome: ReplayTargetOutcome) => {
    const doc = {
      schema: 1 as const,
      kind: 'nexus-scenario-results' as const,
      service,
      runtime: { label, nodeVersion: outcome.nodeVersion, nodeMajor: outcome.nodeMajor },
      recordedAt: new Date().toISOString(),
      harness: 'nexus-replay',
      results: outcome.responses.map((r) => ({
        id: r.id,
        status: r.status,
        headers: [...new Set(r.headers.map((h) => h.toLowerCase()))].sort(),
        bodySha256: createHash('sha256').update(normaliseBodyForHash(r.body, ignoreKeys, replacements)).digest('hex'),
        durationMs: r.durationMs,
      })),
    };
    return ResultsFileSchema.parse(doc);
  };

  const oldOutcome = await port.runTarget({
    label: 'old', project: projectDir, nodeBin: opts.oldNode, startCommand: opts.startCommand,
    healthPath, requests: parsedReq.data.requests, settleMs,
  });
  const newOutcome = await port.runTarget({
    label: 'new', project: projectDir, nodeBin: opts.newNode, startCommand: opts.startCommand,
    healthPath, requests: parsedReq.data.requests, settleMs,
  });

  mkdirSync(outDir, { recursive: true });
  const oldFile = path.join(outDir, 'old-results.json');
  const newFile = path.join(outDir, 'new-results.json');
  const compareFile = path.join(outDir, 'compare.json');
  const summaryFile = path.join(outDir, 'replay-summary.json');

  writeOutputAtomic(oldFile, Buffer.from(redactSecrets(JSON.stringify(toResultsDoc('old', oldOutcome), null, 2)) + '\n', 'utf8'));
  writeOutputAtomic(newFile, Buffer.from(redactSecrets(JSON.stringify(toResultsDoc('new', newOutcome), null, 2)) + '\n', 'utf8'));

  const compare = compareEvidence(oldFile, newFile, { expectNew: newOutcome.nodeMajor });
  writeOutputAtomic(compareFile, Buffer.from(redactSecrets(JSON.stringify(compare, null, 2)) + '\n', 'utf8'));

  const verdict: 'CLEAN' | 'FINDINGS' =
    compare.verdict === 'CLEAN' && !oldOutcome.processDied && !newOutcome.processDied ? 'CLEAN' : 'FINDINGS';

  const report: DifferentialReplayReport = {
    schema: 1,
    kind: 'nexus-replay',
    service,
    verdict,
    processDiedOld: oldOutcome.processDied,
    processDiedNew: newOutcome.processDied,
    oldRuntime: {
      nodeVersion: oldOutcome.nodeVersion, nodeMajor: oldOutcome.nodeMajor,
      startupMs: oldOutcome.startupMs, peakRssBytes: oldOutcome.peakRssBytes,
    },
    newRuntime: {
      nodeVersion: newOutcome.nodeVersion, nodeMajor: newOutcome.nodeMajor,
      startupMs: newOutcome.startupMs, peakRssBytes: newOutcome.peakRssBytes,
    },
    compare,
    files: { oldResults: oldFile, newResults: newFile, compare: compareFile, summary: summaryFile },
  };
  writeOutputAtomic(summaryFile, Buffer.from(redactSecrets(JSON.stringify(report, null, 2)) + '\n', 'utf8'));
  return report;
}
