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
  it('keeps change metadata and resolution status without raw code in buildReport & HTML report', async () => {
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

    // Record fix before edit without source capture.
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
    expect(beforeSync[0]?.beforeSnippet).toBeUndefined();
    expect(beforeSync[0]?.resolutionStatus).toBe('pending');

    // Simulate Claude / AI agent editing the file dynamically
    writeFileSync(legacyFile, "const punycode = require('punycode/');\nmodule.exports = (d) => punycode.toASCII(d);\n");

    const updated = appendFixFeedback(dir, 'FIX-001', 'Verify uppercase IDNs pass npm test');
    expect(updated?.status).toBe('recheck-requested');
    expect(readFixHistory(dir)[0]?.feedback[0]?.message).toContain('not retained');
    const verified = verifyFixEntry(dir, 'FIX-001');
    expect(verified?.status).toBe('verified');

    const report = await buildReport(dir, 16, 24);
    expect(report.fixesApplied).toHaveLength(1);
    const synced = report.fixesApplied![0]!;
    expect(synced.beforeSnippet).toBeUndefined();
    expect(synced.afterSnippet).toBeUndefined();
    expect(synced.diffPatch).toBeUndefined();
    expect(synced.resolutionStatus).toBe('resolved');

    const prompt = buildRecheckPrompt(synced, 'Verify uppercase IDNs');
    expect(prompt).toContain('NX-R028');
    expect(prompt).not.toContain('Current diff:');
    expect(prompt).not.toContain('Verify uppercase IDNs');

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
    expect(html).not.toContain('fx.beforeSnippet');
    expect(html).not.toContain('fx.afterSnippet');
    expect(html).not.toContain('fx.diffPatch');
    expect(html).toContain('Request Metadata Recheck');
    expect(html).not.toContain('/api/fixes/recheck');
    expect(html).toContain('await navigator.clipboard.writeText(prompt)');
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
    expect(discovered[0]?.beforeSnippet).toBeUndefined();
    expect(discovered[0]?.afterSnippet).toBeUndefined();
    expect(discovered[0]?.diffPatch).toBeUndefined();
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
    expect(report.fixesApplied?.[0]?.changeObserved).toBe(true);
    expect(report.fixesApplied?.[0]?.beforeSnippet).toBeUndefined();
    expect(report.fixesApplied?.[0]?.afterSnippet).toBeUndefined();
    const html = renderFullHtml(report);
    expect(html).toContain('Fixes Applied &amp; AI Agent Activity (1)');
    expect(html).toContain('Observed change:');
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

  it('VS Code extension uses the same metadata boundary and rejects raw fix context', () => {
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
            timestamp: '2026-12-02T00:00:00Z',
            ruleId: 'NX-R028',
            location: 'src/legacy/legacy.js:6',
            issue: 'SYNTHETIC_EXTENSION_PRIVATE_CONTEXT',
            actor: 'ai-agent',
            beforeSnippet: "6: const punycode = require('punycode');",
            afterSnippet: "6: const punycode = require('punycode/');",
            diffPatch: "-const punycode = require('punycode');\n+const punycode = require('punycode/');",
            diffStat: '1 file changed, 1 insertion(+), 1 deletion(-)',
            changeObserved: true,
            filesChanged: ['src/legacy/legacy.js'],
            resolutionStatus: 'resolved',
            status: 'applied',
            feedback: [{ ts: '2026-12-02T00:00:00Z', message: 'Check edge cases' }],
          },
        ],
        '/tmp/ledger-batch-node16',
      );
      expect(html).toContain('NEXUS Fix Review &amp; Agent Re-Check');
      expect(html).toContain('Refresh &amp; Re-Scan');
      expect(html).toContain('Total Fixes');
      expect(html).toContain('data-status="pending"');
      expect(html).not.toContain('data-status="resolved"');
      expect(html).toContain('Mark Manually Reviewed');
      expect(html).not.toContain("require('punycode')");
      expect(html).not.toContain("require('punycode/')");
      expect(html).not.toContain('Live Git Diff');
      expect(html).toContain('Request Metadata Recheck');
      expect(html).not.toContain('Check edge cases');
      expect(html).not.toContain('SYNTHETIC_EXTENSION_PRIVATE_CONTEXT');
      const webviewScript = html.match(/<script>([\s\S]*?)<\/script>/);
      expect(webviewScript?.[1]).toBeTruthy();
      expect(() => new Function(webviewScript![1]!)).not.toThrow();
    } finally {
      Module._load = origLoad;
    }
  });
});
