import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appendFixFeedback, buildRecheckPrompt, fixHistoryPath, readFixHistory, recordFixHistory, saveScanBaseline, scanBaselinePath, projectFixHistory, type FixHistoryEntry } from '../src/core/fix-history.js';
import { buildReport } from '../src/commands/report.js';
import { startNexusServer } from '../src/api/server.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { renderFullHtml } from '../src/core/html-report.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'nx-fix-metadata-'));
  dirs.push(root);
  writeFileSync(path.join(root, 'package.json'), '{"name":"fixture","version":"1.0.0"}');
  writeFileSync(path.join(root, 'index.js'), 'const SYNTHETIC_PRIVATE_CONTEXT = true;\n');
  return root;
}
const marker = 'SYNTHETIC_PRIVATE_CONTEXT';
function entry(): FixHistoryEntry {
  return { id: 'FIX-001', timestamp: '2027-01-01T00:00:00.000Z', ruleId: 'NX-R028', location: 'index.js:1', issue: marker, actor: 'ai-agent', summary: marker, beforeSnippet: marker, afterSnippet: marker, diffPatch: marker, diffStat: marker, filesChanged: ['index.js'], status: 'pending', feedback: [{ ts: '2027-01-01T00:00:00.000Z', message: marker }] };
}
describe('fix metadata privacy boundary', () => {
  it('stores and returns allowlisted finding metadata, not source or free-form input', () => {
    const root = fixture();
    const result = recordFixHistory(root, entry());
    expect(result[0]).toMatchObject({ id: 'FIX-001', ruleId: 'NX-R028', location: 'index.js:1' });
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(readFileSync(fixHistoryPath(root), 'utf8')).not.toContain(marker);
    expect(appendFixFeedback(root, 'FIX-001', marker)?.status).toBe('recheck-requested');
    expect(JSON.stringify(readFixHistory(root))).not.toContain(marker);
    expect(buildRecheckPrompt(entry(), marker)).not.toContain(marker);
  });
  it('does not reuse legacy history or baseline files', () => {
    const root = fixture();
    mkdirSync(path.join(root, '.nexus-review'));
    const old = path.join(root, '.nexus-review', 'fix-history.json');
    writeFileSync(old, JSON.stringify({ schema: 1, entries: [entry()] }));
    expect(readFixHistory(root)).toEqual([]);
    expect(fixHistoryPath(root)).not.toBe(old);
    saveScanBaseline(root, [{ ruleId: 'NX-R028', file: 'index.js', line: 1, message: marker }]);
    expect(readFileSync(scanBaselinePath(root), 'utf8')).not.toContain(marker);
  });
  it('rejects unsafe paths and malformed identities rather than echoing them', () => {
    const entries = ['../outside.js:1', '/tmp/outside.js:1', 'src/.env.production:1', 'src/credentials/secret.js:2', 'src/unknown.js:0', 'src/unknown.js:1, other.js:2'].map(location => ({ ...entry(), location }));
    expect(projectFixHistory(entries)).toEqual([]);
    const safe = projectFixHistory([{ ...entry(), filesChanged: ['index.js', '../outside.js', '.env'] }]);
    expect(safe[0]?.filesChanged).toEqual(['index.js']);
    expect(buildRecheckPrompt({ ...entry(), location: '../outside.js:1' }, marker)).toBe('Recheck unavailable: invalid finding metadata.');
  });

  it('uses identical projection from compiled CommonJS host and core', () => {
    const require = createRequire(import.meta.url);
    const host = require(path.resolve('dist/review-host/review-metadata.js'));
    expect(host.projectFixHistory([entry()])).toEqual(projectFixHistory([entry()]));
    expect(host.buildRecheckPrompt(entry(), marker)).toBe(buildRecheckPrompt(entry(), marker));
    expect(host.fixHistoryPath('/fixture')).toBe(fixHistoryPath('/fixture'));
    expect(projectFixHistory([{ ...entry(), ruleId: 'SAFE-RECIPES' }])).toEqual([]);
    expect(projectFixHistory([{ ...entry(), ruleId: 'SAFE-RECIPES', actor: 'nexus-auto', resolutionStatus: 'resolved' }])[0]?.resolutionStatus).toBe('pending');
  });

  it('CLI review refresh returns projected metadata without persisting refreshed state', () => {
    const root = fixture();
    recordFixHistory(root, entry());
    const store = fixHistoryPath(root);
    const before = readFileSync(store, 'utf8');
    const invoke = () => spawnSync(process.execPath, [path.resolve('dist/cli/index.js'), 'review-history', root], { encoding: 'utf8' });
    const result = invoke();
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain(marker);
    expect(JSON.parse(result.stdout)).toMatchObject({ schema: 1, status: 'analyzed', entries: [{ id: 'FIX-001' }] });
    expect(readFileSync(store, 'utf8')).toBe(before);
    writeFileSync(path.join(root, 'index.js'), 'const mod = require(process.argv[2]);\n');
    const partial = invoke();
    expect(partial.status).toBe(0);
    expect(JSON.parse(partial.stdout)).toMatchObject({ status: 'inconclusive', entries: [{ id: 'FIX-001', resolutionStatus: 'pending' }] });
    expect(readFileSync(store, 'utf8')).toBe(before);
  });

  it('report refresh is read-only even when history and baseline exist', async () => {
    const root = fixture();
    recordFixHistory(root, entry());
    saveScanBaseline(root, [{ ruleId: 'NX-R028', file: 'index.js', line: 1 }]);
    const before = [fixHistoryPath(root), scanBaselinePath(root)].map(p => readFileSync(p, 'utf8'));
    const report = await buildReport(root, 18, 24);
    expect(report.fixesApplied?.[0]?.resolutionStatus).toBe('pending');
    expect(report.reviewStatus).toBe('analyzed');
    expect([fixHistoryPath(root), scanBaselinePath(root)].map(p => readFileSync(p, 'utf8'))).toEqual(before);
  });

  it('NEGATIVE: a missing file is not a verified fix even with historical change evidence', async () => {
    const root = fixture();
    recordFixHistory(root, { ...entry(), location: 'missing.js:1', changeObserved: true, resolutionStatus: 'resolved' });
    const report = await buildReport(root, 18, 24);
    expect(report.detect.complete).toBe(true);
    expect(report.fixesApplied?.[0]?.resolutionStatus).toBe('pending');
  });

  it('NEGATIVE: incomplete scan cannot claim current resolution even for a previously resolved entry', async () => {
    const root = fixture();
    recordFixHistory(root, { ...entry(), resolutionStatus: 'resolved', status: 'verified' });
    const before = readFileSync(fixHistoryPath(root), 'utf8');
    writeFileSync(path.join(root, 'index.js'), 'const mod = require(process.argv[2]);\n');
    const report = await buildReport(root, 18, 24);
    expect(report.detect.complete).toBe(false);
    expect(report.reviewStatus).toBe('inconclusive');
    expect(report.fixesApplied?.[0]?.resolutionStatus).toBe('pending');
    expect(readFileSync(fixHistoryPath(root), 'utf8')).toBe(before);
    expect(renderFullHtml(report)).toContain('Current review coverage is inconclusive');
  });

  it('HTTP review and prompt generation remain read-only for auditor access', async () => {
    const root = fixture();
    recordFixHistory(root, { ...entry(), resolutionStatus: 'resolved' });
    const before = readFileSync(fixHistoryPath(root), 'utf8');
    writeFileSync(path.join(root, 'index.js'), 'const mod = require(process.argv[2]);\n');
    const secret = 'synthetic-local-review-test';
    const handle = await startNexusServer({ port: 0, authSecret: secret, allowedRoots: [root] });
    try {
      const headers = { Authorization: 'Bearer ' + issueAuthToken('test-auditor', 'auditor', secret, 120), 'Content-Type': 'application/json' };
      const get = await fetch(handle.url + '/api/fixes?root=' + encodeURIComponent(root), { headers });
      expect(get.status).toBe(200);
      expect(await get.json()).toMatchObject({ status: 'inconclusive', entries: [{ resolutionStatus: 'pending' }] });
      const post = await fetch(handle.url + '/api/fixes/recheck', { method: 'POST', headers, body: JSON.stringify({ root, fixId: 'FIX-001', message: marker }) });
      expect(post.status).toBe(200);
      const response = await post.text();
      expect(response).not.toContain(marker);
      expect(JSON.parse(response).persisted).toBe(false);
      expect(readFileSync(fixHistoryPath(root), 'utf8')).toBe(before);
    } finally { await handle.close(); }
  });

  it('filters untrusted entries even when supplied directly to HTML rendering', async () => {
    const root = fixture();
    const report = await buildReport(root, 18, 24);
    const html = renderFullHtml({ ...report, fixesApplied: [entry()] });
    expect(html).toContain('NX-R028');
    expect(html).not.toContain(marker);
    expect(html).not.toContain('fx.diffPatch');
  });
});
