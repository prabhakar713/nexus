import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { ResultsFileSchema } from '../src/baseline/schema.js';
import { baselineCli, jsonOf, writeJson } from './baseline-support.js';
import { FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, REPO_ROOT, seedsIn, tempDir } from './phase3-helpers.js';

// T33: the replay harness TEMPLATE (data/templates/replay-harness.mjs). It is not a NEXUS command: these tests run it against a local server.

const HARNESS = path.join(REPO_ROOT, 'data', 'templates', 'replay-harness.mjs');
const EXAMPLE = path.join(REPO_ROOT, 'data', 'templates', 'scenario-requests.example.json');

let server: http.Server;
let base = '';
let timeBump = 0;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/health') { res.setHeader('x-secret-header', FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, generatedAt: new Date(Date.now() + timeBump).toISOString(), requestId: String(Math.random()) })); return; }
      if (req.url?.startsWith('/items') && req.method === 'GET') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ token: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, items: [{ b: 2, a: 1 }] })); return; }
      if (req.url === '/items' && req.method === 'POST') {
        const name = JSON.parse(body).name;
        res.statusCode = name ? 201 : 400; res.end(name ? 'created' : 'name required'); return;
      }
      res.statusCode = 404; res.end('nope');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function harness(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HARNESS, ...args], { env: {} });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}
const std = (out: string, label = 'old', requests = EXAMPLE): string[] => ['--base-url', base, '--requests', requests, '--service', 'synthetic-svc', '--label', label, '--out', out];

describe('replay harness template (T33)', () => {
  it('writes a results file that validates against the F2 schema', async () => {
    const out = path.join(tempDir('nx-replay-'), 'scenario-results.json');
    const r = await harness(std(out));
    expect(r.code, r.stderr).toBe(0);
    const doc = JSON.parse(readFileSync(out, 'utf8'));
    const parsed = ResultsFileSchema.safeParse(doc);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(doc.results.map((x: any) => [x.id, x.status])).toEqual([['SC-001', 200], ['SC-002', 200], ['SC-003', 201], ['SC-004', 400]]);
    expect(doc.runtime).toMatchObject({ label: 'old', nodeMajor: Number(process.versions.node.split('.')[0]) });
    for (const x of doc.results) expect(Object.keys(x)).toEqual(['id', 'status', 'headers', 'bodySha256', 'durationMs']);
    expect(doc.results[0].headers).toEqual([...doc.results[0].headers].sort());
    expect(doc.results[0].headers).toContain('x-secret-header'); // the NAME is recorded, never the value
  });

  it('records no body, header value or URL; a seed in a response body or header never reaches the file', async () => {
    const out = path.join(tempDir('nx-replay-'), 'scenario-results.json');
    await harness(std(out));
    const text = readFileSync(out, 'utf8');
    expect(seedsIn({ file: text })).toEqual([]);
    for (const needle of ['127.0.0.1', 'http://', '/items', 'synthetic item', 'created', 'name required', 'application/json']) expect(text).not.toContain(needle);
  });

  it('volatile keys and timestamps are normalised: two runs a minute apart hash the same body', async () => {
    const dir = tempDir('nx-replay-');
    const a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
    await harness(std(a));
    timeBump = 60_000;
    await harness(std(b));
    timeBump = 0;
    const ha = JSON.parse(readFileSync(a, 'utf8')).results, hb = JSON.parse(readFileSync(b, 'utf8')).results;
    expect(hb[0].bodySha256).toBe(ha[0].bodySha256);
    expect(ha[1].bodySha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('feeds `nexus compare`: the same service replayed twice compares CLEAN (the old file is relabelled as an Node 18 run, as there is one Node here)', async () => {
    const dir = tempDir('nx-replay-');
    await harness(std(path.join(dir, 'old.json'), 'old'));
    await harness(std(path.join(dir, 'new.json'), 'new'));
    const oldDoc = JSON.parse(readFileSync(path.join(dir, 'old.json'), 'utf8'));
    oldDoc.runtime.nodeVersion = '18.19.1'; oldDoc.runtime.nodeMajor = 18;
    writeFileSync(path.join(dir, 'old.json'), JSON.stringify(oldDoc));
    const r = await baselineCli(['compare', path.join(dir, 'old.json'), path.join(dir, 'new.json'), '--expect-new', String(Number(process.versions.node.split('.')[0]))]);
    expect(r.exitCode, r.stderr).toBe(0);
    expect(jsonOf(r)).toMatchObject({ verdict: 'CLEAN', summary: { same: 4 } });
  });

  it('a connection failure is recorded as status 0 (valid), not as a crash', async () => {
    const out = path.join(tempDir('nx-replay-'), 'r.json');
    const r = await harness(['--base-url', 'http://127.0.0.1:1', '--requests', EXAMPLE, '--service', 'svc', '--label', 'old', '--out', out]);
    expect(r.code).toBe(0);
    const doc = JSON.parse(readFileSync(out, 'utf8'));
    expect(doc.results.every((x: any) => x.status === 0)).toBe(true);
    expect(ResultsFileSchema.safeParse(doc).success).toBe(true);
  });

  it('refuses a non-loopback base URL, a bad label, missing arguments and an existing out file (nothing written)', async () => {
    const dir = tempDir('nx-replay-');
    const out = path.join(dir, 'r.json');
    expect((await harness(['--base-url', 'http://example.com', '--requests', EXAMPLE, '--service', 's', '--label', 'old', '--out', out])).code).toBe(2);
    expect((await harness(['--base-url', 'https://127.0.0.1:1', '--requests', EXAMPLE, '--service', 's', '--label', 'old', '--out', out])).code).toBe(2);
    expect((await harness(std(out, 'middle'))).code).toBe(2);
    expect((await harness([])).code).toBe(2);
    expect(existsSync(out)).toBe(false);
    writeFileSync(out, 'keep');
    expect((await harness(std(out))).code).not.toBe(0);
    expect(readFileSync(out, 'utf8')).toBe('keep');
  });

  it('request files with a BOM and custom replacements work', async () => {
    const dir = tempDir('nx-replay-');
    const req = path.join(dir, 'req.json');
    writeFileSync(req, '\uFEFF' + JSON.stringify({ schema: 1, requests: [{ id: 'SC-010', method: 'GET', path: '/items' }], replacements: [{ pattern: 'FAKE_[A-Z_0-9]+', with: '<x>' }] }));
    const out = path.join(dir, 'r.json');
    const r = await harness(std(out, 'old', req));
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8')).results).toHaveLength(1);
  });

  it('the template reads no environment variable and imports only Node built-ins', () => {
    const src = readFileSync(HARNESS, 'utf8');
    expect(src).not.toMatch(/process\.env/);
    expect(src).not.toMatch(/\bchild_process\b|\bnode:net\b|\bnode:https\b|\bnode:dns\b/);
    const specs = [...src.matchAll(/^import\s.*?from\s+'([^']+)'/gm)].map((m) => m[1]);
    expect(specs.length).toBeGreaterThan(0);
    for (const s of specs) expect(s).toMatch(/^node:/);
  });

  it('the example requests file is synthetic JSON with unique valid ids', () => {
    const doc = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
    const ids = doc.requests.map((r: any) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^SC-\d{3,}$/);
    writeJson(path.join(tempDir('nx-replay-'), 'copy.json'), doc);
  });
});
