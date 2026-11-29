import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { verifyRuntimeExecution } from '../src/runtime/verifier.js';
import { createAiProvider } from '../src/ai/provider.js';
import { MultiAgentCoordinator } from '../src/ai/agents.js';
import { GitHubPrProvider, GitLabPrProvider } from '../src/control-plane/git-pr.js';
import { issueAuthToken, verifyAuthToken, assertTokenAuthorized } from '../src/control-plane/governance.js';
import { applyTypeAwarePass } from '../src/detect/type-aware.js';
import { detectInDir } from '../src/detect/index.js';

const require = createRequire(import.meta.url);
const mod = Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown };
const origLoad = mod._load;
mod._load = (id: string, parent: unknown, isMain: boolean) => (id === 'vscode' ? {} : origLoad(id, parent, isMain));
const { renderPreviewDiffHtml } = require('../vscode-extension/extension.js') as {
  renderPreviewDiffHtml: (report: unknown, root: string) => string;
};
mod._load = origLoad;

describe('Phase 2 Gap Remediation Regression Suite', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-p2-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.NEXUS_GH_TEST_TOKEN;
    delete process.env.NEXUS_GL_TEST_TOKEN;
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('GAP-01: verifyRuntimeExecution measures child process memory and event loop delay', async () => {
    const dir = makeTmp();
    const entry = path.join(dir, 'alloc.cjs');
    writeFileSync(
      entry,
      'const buf = Buffer.alloc(24 * 1024 * 1024, 1);\nsetTimeout(() => { if (buf[0] !== 1) process.exit(1); }, 30);\n',
      'utf8',
    );
    const res = await verifyRuntimeExecution({ entryFile: entry, cwd: dir, timeoutMs: 5000 });
    expect(res.status).toBe('passed');
    expect(res.metrics.rssMb).toBeGreaterThan(24);
    expect(res.metrics.heapUsedMb).toBeGreaterThan(0);
    expect(res.metrics.eventLoopDelayMs).toBeGreaterThanOrEqual(0);
  });

  it('GAP-02: renderPreviewDiffHtml maps MigrationPreviewReport fields (changes, startLine, beforeSnippet, afterSnippet)', () => {
    const html = renderPreviewDiffHtml(
      {
        fromMajor: 18,
        toMajor: 24,
        risk: { level: 'medium' },
        filesThatWillChange: [
          {
            file: 'src/app.js',
            editsCount: 1,
            changes: [
              {
                recipe: 'nexus.util-is-array',
                startLine: 12,
                endLine: 12,
                confidence: 'SAFE',
                risk: 'low',
                reason: 'namespace-binding',
                beforeSnippet: 'util.isArray(x)',
                afterSnippet: 'Array.isArray(x)',
                potentialSideEffects: [],
              },
            ],
          },
        ],
      },
      '/tmp/svc',
    );
    expect(html).toContain('1 edit(s) across 1 file(s)');
    expect(html).toContain('Line 12');
    expect(html).toContain('util.isArray(x)');
    expect(html).toContain('Array.isArray(x)');
  });

  it('GAP-06: MultiAgentCoordinator invokes available AiProvider and populates aiSummary', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ai-coord', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');
    const provider = createAiProvider({
      kind: 'openai',
      model: 'gpt-4o',
      transport: async () => ({
        text: 'Ready for Node 24 with 1 SAFE edit.',
        tokensUsed: 25,
        estimatedCostUsd: 0.001,
        model: 'gpt-4o',
      }),
    });
    const coordinator = new MultiAgentCoordinator(provider);
    const report = await coordinator.run(dir, { fromMajor: 18, toMajor: 24 });
    expect(report.providerKind).toBe('openai');
    expect(report.aiSummary).toBe('Ready for Node 24 with 1 SAFE edit.');
  });

  it('GAP-04 & GAP-05: remote GitHub/GitLab PR providers and HMAC-SHA256 RBAC token verification', async () => {
    process.env.NEXUS_GH_TEST_TOKEN = 'ghp_test';
    process.env.NEXUS_GL_TEST_TOKEN = 'glpat_test';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes('github') ? { html_url: 'https://github.com/org/repo/pull/9' } : { web_url: 'https://gitlab.com/org/repo/-/merge_requests/4' },
          ),
          { status: 201 },
        ),
      ),
    );

    const gh = new GitHubPrProvider({ owner: 'org', repo: 'repo', authEnvVar: 'NEXUS_GH_TEST_TOKEN' });
    const ghRes = await gh.openPullRequest({ repoPath: '.', branch: 'nexus/24', title: 'Node 24', body: 'ok' });
    expect(ghRes).toEqual({ opened: true, url: 'https://github.com/org/repo/pull/9' });

    const gl = new GitLabPrProvider({ owner: 'org', repo: 'repo', authEnvVar: 'NEXUS_GL_TEST_TOKEN' });
    const glRes = await gl.openPullRequest({ repoPath: '.', branch: 'nexus/24', title: 'Node 24', body: 'ok' });
    expect(glRes).toEqual({ opened: true, url: 'https://gitlab.com/org/repo/-/merge_requests/4' });

    const secret = 'nexus-super-secret-signing-key-1234';
    const token = issueAuthToken('alice@bank.local', 'security-reviewer', secret, 300);
    const verified = verifyAuthToken(token, secret);
    expect(verified.sub).toBe('alice@bank.local');
    expect(verified.role).toBe('security-reviewer');
    expect(() => assertTokenAuthorized(token, secret, 'approve-high-risk')).not.toThrow();
    expect(() => assertTokenAuthorized(token, secret, 'create-campaign')).toThrow(/Unauthorized role/);
    expect(() => verifyAuthToken(`${token}tamper`, secret)).toThrow(/Invalid auth token signature/);
  });

  it('GAP-08: --type-aware suppresses non-Node custom Buffer/parse lookalikes via TypeChecker', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ta', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true } }),
    );
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(
      path.join(dir, 'src/custom.ts'),
      [
        'class CustomParser { parse(s: string) { return s; } }',
        'const parser = new CustomParser();',
        'export const out = parser.parse("x");',
      ].join('\n'),
    );
    const base = await detectInDir(dir);
    const typed = applyTypeAwarePass(dir, base);
    expect(typed.typeAware.status).toBe('ok');
    expect(typed.findings.some((f) => f.ruleId === 'NX-R006')).toBe(false);
  });

  it('GAP-10: nexus run accepts --include-config alongside --from and --to', () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cfg-run', version: '1.0.0', engines: { node: '>=18' } }));
    writeFileSync(path.join(dir, '.nvmrc'), '18\n');
    const cliBin = path.resolve(process.cwd(), 'dist/cli/index.js');
    const out = execFileSync(process.execPath, [cliBin, 'run', dir, '--from', '18', '--to', '24', '--include-config'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out) as { recipes: string[]; totalEdits: number };
    expect(parsed.recipes.some((r) => r.startsWith('nexus.cfg.'))).toBe(true);
    expect(parsed.totalEdits).toBeGreaterThanOrEqual(1);
  });
});
