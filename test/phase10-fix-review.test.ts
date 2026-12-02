import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  appendFixFeedback,
  buildRecheckPrompt,
  detectExternalFixes,
  readFixHistory,
  recordFixHistory,
  saveScanBaseline,
  syncFixHistoryWithWorkspace,
  verifyFixEntry,
} from '../src/core/fix-history.js';
import { buildReport } from '../src/commands/report.js';
import { renderFullHtml } from '../src/core/html-report.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 10 Dynamic Before/After Fix Review & Agent Re-Check Chat', () => {
  it('captures dynamic Before & After snippets, live git diff, and resolution status in buildReport & HTML report', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p10-dynamic-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src', 'legacy'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ledger-batch-node16', version: '1.0.0' }));
    const legacyFile = path.join(dir, 'src', 'legacy', 'legacy.js');
    writeFileSync(legacyFile, "const punycode = require('punycode');\nmodule.exports = (d) => punycode.toASCII(d);\n");

    execFileSync('git', ['init'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'nexus@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'NEXUS'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

    // Record fix before edit — Before snippet is captured dynamically from disk
    recordFixHistory(dir, {
      id: 'FIX-001',
      timestamp: new Date().toISOString(),
      ruleId: 'NX-R028',
      location: 'src/legacy/legacy.js:1',
      issue: 'The built-in punycode module (DEP0040) is deprecated.',
      actor: 'ai-agent',
      filesChanged: ['src/legacy/legacy.js'],
      status: 'pending',
      feedback: [],
    });

    const beforeSync = syncFixHistoryWithWorkspace(dir, [
      { ruleId: 'NX-R028', file: 'src/legacy/legacy.js', line: 1 },
    ]);
    expect(beforeSync[0]?.beforeSnippet).toContain("require('punycode')");
    expect(beforeSync[0]?.resolutionStatus).toBe('pending');

    // Simulate Claude / AI agent editing the file dynamically
    writeFileSync(legacyFile, "const punycode = require('punycode/');\nmodule.exports = (d) => punycode.toASCII(d);\n");

    const updated = appendFixFeedback(dir, 'FIX-001', 'Verify uppercase IDNs pass npm test');
    expect(updated?.status).toBe('recheck-requested');
    expect(readFixHistory(dir)[0]?.feedback[0]?.message).toBe('Verify uppercase IDNs pass npm test');
    const verified = verifyFixEntry(dir, 'FIX-001');
    expect(verified?.status).toBe('verified');

    const report = await buildReport(dir, 16, 24);
    expect(report.fixesApplied).toHaveLength(1);
    const synced = report.fixesApplied![0]!;
    expect(synced.beforeSnippet).toContain("require('punycode')");
    expect(synced.afterSnippet).toContain("require('punycode/')");
    expect(synced.diffPatch).toContain("-const punycode = require('punycode');");
    expect(synced.diffPatch).toContain("+const punycode = require('punycode/');");
    expect(synced.resolutionStatus).toBe('resolved');

    const prompt = buildRecheckPrompt(synced, 'Verify uppercase IDNs');
    expect(prompt).toContain('Before:');
    expect(prompt).toContain('Current diff:');
    expect(prompt).toContain('Verify uppercase IDNs');

    const html = renderFullHtml(report);
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain('Severity Distribution');
    expect(html).toContain('Confidence Breakdown');
    expect(html).toContain('Download Audit JSON');
    expect(html).toContain('Print / Save PDF');
    expect(html).toContain('Copy AI Fix Prompt');
    expect(html).toContain('Audited Suppressions');
    expect(html).toContain('Fixes Applied &amp; AI Agent Activity (1)');
    expect(html).toContain('NX-R028');
    expect(html).toContain('Before');
    expect(html).toContain('After (Live)');
    expect(html).toContain('Live Git Diff');
    expect(html).toContain('Send to Agent &amp; Re-Check');
    expect(html).toContain('/api/fixes/recheck');
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch?.[1]).toBeTruthy();
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();
  });

  it('auto-discovers external AI fixes by comparing scan baseline and live git diff', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p10-ext-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'svc', version: '1.0.0' }));
    const target = path.join(dir, 'src', 'app.js');
    writeFileSync(target, "const b = new Buffer('abc');\n");

    execFileSync('git', ['init'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'nexus@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'NEXUS'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

    saveScanBaseline(dir, [{ ruleId: 'NX-R012', file: 'src/app.js', line: 1, message: 'new Buffer deprecated' }]);
    writeFileSync(target, "const b = Buffer.from('abc');\n");

    const discovered = detectExternalFixes(dir, []);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]?.ruleId).toBe('NX-R012');
    expect(discovered[0]?.beforeSnippet).toContain("new Buffer('abc')");
    expect(discovered[0]?.afterSnippet).toContain("Buffer.from('abc')");
    expect(discovered[0]?.diffPatch).toContain("+const b = Buffer.from('abc');");
    expect(discovered[0]?.resolutionStatus).toBe('resolved');
  });

  it('auto-discovers uncommitted git HEAD vs working-tree fixes in buildReport without prior .nexus-review', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p10-head-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'head-diff-svc', version: '1.0.0' }));
    const legacy = path.join(dir, 'src', 'legacy.js');
    writeFileSync(legacy, "const punycode = require('punycode');\nmodule.exports = punycode;\n");

    execFileSync('git', ['init'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'nexus@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'NEXUS'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

    writeFileSync(legacy, "const punycode = require('punycode/');\nmodule.exports = punycode;\n");
    const report = await buildReport(dir, 16, 24);
    expect(report.fixesApplied?.length).toBe(1);
    expect(report.fixesApplied?.[0]?.ruleId).toBe('NX-R028');
    expect(report.fixesApplied?.[0]?.summary).toContain('NX-R028');
    expect(report.fixesApplied?.[0]?.beforeSnippet).toContain("require('punycode')");
    expect(report.fixesApplied?.[0]?.afterSnippet).toContain("require('punycode/')");
    const html = renderFullHtml(report);
    expect(html).toContain('Fixes Applied &amp; AI Agent Activity (1)');
    expect(html).toContain('What AI Agent Did:');
  });

  it('does not falsely mark shifted findings as resolved when lines are inserted above them', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p10-shift-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shift-svc', version: '1.0.0' }));
    const legacy = path.join(dir, 'src', 'legacy.js');
    writeFileSync(legacy, "const punycode = require('punycode');\nfunction buf(x) { return new Buffer(x); }\n");

    execFileSync('git', ['init'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'nexus@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'NEXUS'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

    const padding = Array.from({ length: 15 }, (_, i) => `const pad${i} = ${i};`).join('\n');
    writeFileSync(legacy, `const punycode = require('punycode/');\n${padding}\nfunction buf(x) { return new Buffer(x); }\n`);

    const report = await buildReport(dir, 16, 24);
    expect(report.fixesApplied?.map((f) => f.ruleId)).toEqual(['NX-R028']);
  });

  it('VS Code extension manifest & renderFixReviewHtml expose dynamic Before/After diff and agent re-check chat box', () => {
    const pkg = JSON.parse(readFileSync(path.resolve('vscode-extension', 'package.json'), 'utf8'));
    const cmds = pkg.contributes.commands.map((c: { command: string }) => c.command);
    expect(cmds).toContain('nexus.reviewFixes');

    const require = createRequire(import.meta.url);
    const Module = require('node:module');
    const origLoad = Module._load;
    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'vscode') return { workspace: { getConfiguration: () => ({ get: () => '' }) } };
      return origLoad.call(this, request, parent, isMain);
    };
    try {
      const ext = require(path.resolve('vscode-extension', 'extension.js'));
      const html = ext.renderFixReviewHtml(
        [
          {
            id: 'FIX-001',
            ruleId: 'NX-R028',
            location: 'src/legacy/legacy.js:6',
            issue: 'DEP0040 punycode',
            actor: 'ai-agent',
            beforeSnippet: "6: const punycode = require('punycode');",
            afterSnippet: "6: const punycode = require('punycode/');",
            diffPatch: "-const punycode = require('punycode');\n+const punycode = require('punycode/');",
            diffStat: '1 file changed, 1 insertion(+), 1 deletion(-)',
            resolutionStatus: 'resolved',
            status: 'applied',
            feedback: [{ ts: '2026-12-02T00:00:00Z', message: 'Check edge cases' }],
          },
        ],
        '/tmp/ledger-batch-node16',
      );
      expect(html).toContain('NEXUS Fix Review &amp; Agent Re-Check');
      expect(html).toContain('Refresh Live Diff &amp; Re-Scan');
      expect(html).toContain('Total Fixes');
      expect(html).toContain('Approve &amp; Mark Verified');
      expect(html).toContain('Before');
      expect(html).toContain('After (Live)');
      expect(html).toContain('Live Git Diff');
      expect(html).toContain('Send to Agent &amp; Re-Check');
      expect(html).toContain('Check edge cases');
      const webviewScript = html.match(/<script>([\s\S]*?)<\/script>/);
      expect(webviewScript?.[1]).toBeTruthy();
      expect(() => new Function(webviewScript![1]!)).not.toThrow();
    } finally {
      Module._load = origLoad;
    }
  });
});
