import { describe, expect, it, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createAiProvider } from '../src/ai/provider.js';
import { resolveRecipes, optInRecipeMetas } from '../src/recipes/all.js';
import { analyseTsconfigNodeNext } from '../src/recipes/config/tsconfig-nodenext.js';
import { analyseEslintFlatConfig, generateEslintFlatConfigStarter } from '../src/recipes/config/eslint-flat-config.js';

const require = createRequire(import.meta.url);
const mod = Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown };
const origLoad = mod._load;
mod._load = (id: string, parent: unknown, isMain: boolean) => (id === 'vscode' ? {} : origLoad(id, parent, isMain));
const { renderPreviewDiffHtml } = require('../vscode-extension/extension.js') as {
  renderPreviewDiffHtml: (report: unknown, root: string) => string;
};
mod._load = origLoad;

describe('NEXUS 1.0.0 Final Roadmap Features', () => {
  const tempDirs: string[] = [];
  const makeTmp = (): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-roadmap-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.NEXUS_TEST_OPENAI_KEY;
    delete process.env.NEXUS_TEST_AZURE_KEY;
    delete process.env.NEXUS_TEST_ANTHROPIC_KEY;
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('supports built-in fetch HTTP transports for openai, azure-openai, and anthropic', async () => {
    process.env.NEXUS_TEST_OPENAI_KEY = 'sk-test-openai';
    process.env.NEXUS_TEST_AZURE_KEY = 'az-test-key';
    process.env.NEXUS_TEST_ANTHROPIC_KEY = 'sk-ant-test';

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('anthropic.com')) {
        return new Response(
          JSON.stringify({
            model: 'claude-3-5-sonnet',
            content: [{ type: 'text', text: '{"ok":"anthropic"}' }],
            usage: { input_tokens: 10, output_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          model: (init?.headers as Record<string, string>)?.['api-key'] ? 'gpt-4o-azure' : 'gpt-4o',
          choices: [{ message: { content: '{"ok":"openai"}' } }],
          usage: { total_tokens: 42 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const openai = createAiProvider({ kind: 'openai', model: 'gpt-4o', authEnvVar: 'NEXUS_TEST_OPENAI_KEY' });
    expect(openai.available).toBe(true);
    const r1 = await openai.complete('sys', 'usr');
    expect(r1?.text).toBe('{"ok":"openai"}');
    expect(r1?.tokensUsed).toBe(42);

    const azure = createAiProvider({
      kind: 'azure-openai',
      endpoint: 'https://my-res.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-02-01',
      authEnvVar: 'NEXUS_TEST_AZURE_KEY',
    });
    expect(azure.available).toBe(true);
    const r2 = await azure.complete('sys', 'usr');
    expect(r2?.model).toBe('gpt-4o-azure');

    const anthropic = createAiProvider({
      kind: 'anthropic',
      model: 'claude-3-5-sonnet',
      authEnvVar: 'NEXUS_TEST_ANTHROPIC_KEY',
    });
    expect(anthropic.available).toBe(true);
    const r3 = await anthropic.complete('sys', 'usr');
    expect(r3?.text).toBe('{"ok":"anthropic"}');
    expect(r3?.tokensUsed).toBe(30);
  });

  it('upgrades tsconfig moduleResolution "node" -> "NodeNext" safely and flags CJS mismatch as REVIEW', () => {
    const esmTs = JSON.stringify({ compilerOptions: { module: 'NodeNext', moduleResolution: 'node' } }, null, 2);
    const sitesSafe = analyseTsconfigNodeNext({ path: 'tsconfig.json', text: esmTs });
    expect(sitesSafe).toHaveLength(1);
    expect(sitesSafe[0]?.confidence).toBe('SAFE');
    expect(sitesSafe[0]?.edits[0]?.text).toBe('NodeNext');

    const cjsTs = JSON.stringify({ compilerOptions: { module: 'commonjs', moduleResolution: 'node' } }, null, 2);
    const sitesReview = analyseTsconfigNodeNext({ path: 'tsconfig.json', text: cjsTs });
    expect(sitesReview).toHaveLength(1);
    expect(sitesReview[0]?.confidence).toBe('REVIEW');
    expect(sitesReview[0]?.reason).toBe('tsconfig-module-mismatch');
  });

  it('detects legacy .eslintrc* configs, generates ESLint v9 flat config starter, and resolves opt-in config recipes', () => {
    const sites = analyseEslintFlatConfig({ path: '.eslintrc.json', text: '{"env":{"node":true},"rules":{"no-console":"warn"}}\n' });
    expect(sites).toHaveLength(1);
    expect(sites[0]?.confidence).toBe('REVIEW');
    expect(sites[0]?.reason).toBe('eslint-v8-legacy-config');

    const starter = generateEslintFlatConfigStarter('{"env":{"node":true},"rules":{"no-console":"warn"}}');
    expect(starter).toContain("import js from '@eslint/js';");
    expect(starter).toContain('"no-console": "warn"');

    const resolved = resolveRecipes(['nexus.cfg.tsconfig-nodenext', 'nexus.cfg.eslint-flat-config']);
    expect(resolved.config.map((r) => r.id)).toEqual(['nexus.cfg.tsconfig-nodenext', 'nexus.cfg.eslint-flat-config']);
    expect(optInRecipeMetas().some((m) => m.id === 'nexus.cfg.tsconfig-nodenext')).toBe(true);
  });

  it('renders CSP-locked, HTML-escaped VS Code Webview diff panel HTML', () => {
    const html = renderPreviewDiffHtml(
      {
        fromMajor: 18,
        toMajor: 24,
        totalEdits: 1,
        filesThatWillChange: [
          {
            file: 'src/app.ts',
            risk: 'low',
            editCount: 1,
            diffs: [
              {
                line: 4,
                recipe: 'nexus.util-is-array',
                before: 'util.isArray(<script>alert(1)</script>)',
                after: 'Array.isArray(<script>alert(1)</script>)',
              },
            ],
          },
        ],
      },
      '/tmp/demo-service',
    );
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Array.isArray');
  });

  it('exposes preview, audit-security, cicd, and ai-diagnose CLI subcommands', () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cli-test', version: '1.0.0' }), 'utf8');
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n', 'utf8');

    const cliBin = path.resolve(process.cwd(), 'dist/cli/index.js');

    const cicdOut = execFileSync(process.execPath, [cliBin, 'cicd', 'github-actions', '--to', '24'], { encoding: 'utf8' });
    expect(cicdOut).toContain('NEXUS Node.js Migration Check');
    expect(cicdOut).toContain("node-version: '24'");

    const previewOut = execFileSync(process.execPath, [cliBin, 'preview', dir, '--from', '18', '--to', '24'], { encoding: 'utf8' });
    const previewJson = JSON.parse(previewOut) as { totalEdits: number };
    expect(previewJson.totalEdits).toBeGreaterThanOrEqual(1);

    const secOut = execFileSync(process.execPath, [cliBin, 'audit-security', dir], { encoding: 'utf8' });
    const secJson = JSON.parse(secOut) as { securityPolicyWeakened: boolean };
    expect(secJson.securityPolicyWeakened).toBe(false);

    const aiOut = execFileSync(process.execPath, [cliBin, 'ai-diagnose', dir], { encoding: 'utf8' });
    const aiJson = JSON.parse(aiOut) as { agentsExecuted: string[] };
    expect(aiJson.agentsExecuted).toHaveLength(8);
  });
});
