'use strict';

const vscode = require('vscode');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { resolveCliPath, resolveNodeBin, runNexus } = require('./lib/cli-runner.js');

function readFixHistoryLocal(rootDir) {
  const file = path.join(rootDir, '.nexus-review', 'fix-history.json');
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeFixHistoryLocal(rootDir, entries) {
  const dir = path.join(rootDir, '.nexus-review');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'fix-history.json'), JSON.stringify({ schema: 1, entries }, null, 2) + '\n', 'utf8');
}

function parseFixLocationLocal(location) {
  const first = String(location || '').split(',')[0]?.trim() || '';
  const match = first.match(/^(.*):(\d+)$/);
  if (!match) return { file: first, line: 1 };
  return { file: match[1] || first, line: Math.max(1, Number(match[2]) || 1) };
}

function sliceLinesWithNumbersLocal(content, line, radius = 4) {
  const lines = String(content || '').split(/\r?\n/);
  if (lines.length === 0) return '';
  const start = Math.max(0, line - 1 - radius);
  const end = Math.min(lines.length, line + radius);
  return lines.slice(start, end).map((t, i) => `${start + i + 1}: ${t}`).join('\n');
}

function captureSnippetLocal(rootDir, relFile, line, radius = 4) {
  if (!relFile || relFile === 'unknown') return '';
  const abs = path.isAbsolute(relFile) ? relFile : path.resolve(rootDir, relFile);
  if (!existsSync(abs)) return '';
  try {
    return sliceLinesWithNumbersLocal(readFileSync(abs, 'utf8'), line, radius);
  } catch {
    return '';
  }
}

function runGitLocal(rootDir, args) {
  try {
    const r = spawnSync(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 2500,
        shell: false,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
      },
    );
    return r.status === 0 ? (r.stdout || '').trim() : '';
  } catch {
    return '';
  }
}

function captureGitDiffLocal(rootDir, files) {
  const clean = (files || [])
    .map((f) => (path.isAbsolute(f) ? path.relative(rootDir, f) : f).replace(/\\/g, '/'))
    .filter((f) => Boolean(f) && f !== 'unknown' && !f.startsWith('..'));
  const pathArgs = clean.length > 0 ? ['--', ...clean] : [];
  const diffPatch = runGitLocal(rootDir, ['diff', '-U3', ...pathArgs]);
  const statOut = runGitLocal(rootDir, ['diff', '--stat', ...pathArgs]);
  const diffStat = statOut ? statOut.split(/\r?\n/).pop().trim() : '';
  const nameOut = runGitLocal(rootDir, ['diff', '--name-only', ...pathArgs]);
  const changedFiles = nameOut ? nameOut.split(/\r?\n/).filter(Boolean) : clean;
  return { diffPatch, diffStat, changedFiles };
}

function readScanBaselineLocal(rootDir) {
  const file = path.join(rootDir, '.nexus-review', 'last-scan.json');
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed.findings) ? parsed.findings : [];
  } catch {
    return [];
  }
}

function saveScanBaselineLocal(rootDir, findings) {
  const dir = path.join(rootDir, '.nexus-review');
  mkdirSync(dir, { recursive: true });
  const payload = {
    schema: 1,
    timestamp: new Date().toISOString(),
    findings: (findings || []).map((f) => ({
      ruleId: f.ruleId,
      file: f.file,
      line: f.line,
      ...(f.message ? { message: f.message } : {}),
    })),
  };
  writeFileSync(path.join(dir, 'last-scan.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

function detectExternalFixesLocal(rootDir, currentFindings) {
  const baseline = readScanBaselineLocal(rootDir);
  if (baseline.length === 0) return readFixHistoryLocal(rootDir);
  const entries = readFixHistoryLocal(rootDir);
  const gitChangedRaw = runGitLocal(rootDir, ['diff', '--name-only']);
  const gitChanged = new Set(gitChangedRaw ? gitChangedRaw.split(/\r?\n/).filter(Boolean) : []);
  if (gitChanged.size === 0) return entries;
  let added = false;
  for (const prev of baseline) {
    const stillExists = (currentFindings || []).some(
      (f) => f.ruleId === prev.ruleId && f.file === prev.file && Math.abs((f.line || 0) - (prev.line || 0)) <= 5,
    );
    if (stillExists || !gitChanged.has(prev.file)) continue;
    const alreadyTracked = entries.some(
      (e) => e.ruleId === prev.ruleId && parseFixLocationLocal(e.location).file === prev.file,
    );
    if (alreadyTracked) continue;
    const headOut = runGitLocal(rootDir, ['show', `HEAD:${String(prev.file).replace(/\\/g, '/')}`]);
    const beforeSnippet = headOut ? sliceLinesWithNumbersLocal(headOut, prev.line || 1) : '';
    const afterSnippet = captureSnippetLocal(rootDir, prev.file, prev.line || 1);
    const gitInfo = captureGitDiffLocal(rootDir, [prev.file]);
    entries.push({
      id: `FIX-${String(entries.length + 1).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      ruleId: prev.ruleId,
      location: `${prev.file}:${prev.line || 1}`,
      issue: prev.message || `Compatibility finding ${prev.ruleId} at ${prev.file}:${prev.line || 1}`,
      actor: 'ai-agent',
      beforeSnippet,
      afterSnippet,
      diffPatch: gitInfo.diffPatch,
      diffStat: gitInfo.diffStat,
      filesChanged: gitInfo.changedFiles,
      resolutionStatus: 'resolved',
      status: 'applied',
      feedback: [],
    });
    added = true;
  }
  if (added) writeFixHistoryLocal(rootDir, entries);
  return entries;
}

function syncFixHistoryLocal(rootDir, findingsByFileMap) {
  const entries = readFixHistoryLocal(rootDir);
  if (entries.length === 0) return entries;
  const allFindings = [];
  if (findingsByFileMap && typeof findingsByFileMap.values === 'function') {
    for (const list of findingsByFileMap.values()) {
      if (Array.isArray(list)) allFindings.push(...list);
    }
  }
  let dirty = false;
  for (const entry of entries) {
    const { file, line } = parseFixLocationLocal(entry.location);
    const targetFiles = Array.isArray(entry.filesChanged) && entry.filesChanged.length > 0 ? entry.filesChanged : (file ? [file] : []);
    const liveAfter = captureSnippetLocal(rootDir, file, line);
    const gitInfo = captureGitDiffLocal(rootDir, targetFiles);
    if (liveAfter && liveAfter !== entry.afterSnippet) {
      entry.afterSnippet = liveAfter;
      dirty = true;
    }
    if (!entry.beforeSnippet && file) {
      const headOut = runGitLocal(rootDir, ['show', `HEAD:${file.replace(/\\/g, '/')}`]);
      if (headOut) {
        entry.beforeSnippet = sliceLinesWithNumbersLocal(headOut, line);
        dirty = true;
      }
    }
    if (gitInfo.diffPatch && gitInfo.diffPatch !== entry.diffPatch) {
      entry.diffPatch = gitInfo.diffPatch;
      dirty = true;
    }
    if (gitInfo.diffStat && gitInfo.diffStat !== entry.diffStat) {
      entry.diffStat = gitInfo.diffStat;
      dirty = true;
    }
    if (gitInfo.changedFiles.length > 0 && (!entry.filesChanged || entry.filesChanged.length === 0)) {
      entry.filesChanged = gitInfo.changedFiles;
      dirty = true;
    }
    const hasCodeChange = Boolean(entry.diffPatch || (entry.beforeSnippet && entry.afterSnippet && entry.beforeSnippet !== entry.afterSnippet));
    const stillPresent = allFindings.some((f) => f.ruleId === entry.ruleId && f.file === file && Math.abs((f.line || 0) - line) <= 5);
    const nextRes = !hasCodeChange ? (stillPresent ? 'pending' : 'resolved') : (stillPresent ? 'still-detected' : 'resolved');
    if (entry.resolutionStatus !== nextRes) {
      entry.resolutionStatus = nextRes;
      dirty = true;
    }
    if (hasCodeChange && entry.status === 'pending') {
      entry.status = 'applied';
      dirty = true;
    }
  }
  if (dirty) writeFixHistoryLocal(rootDir, entries);
  return entries;
}

function recordWorkspaceFix(rootDir, entry) {
  const entries = readFixHistoryLocal(rootDir);
  const { file, line } = parseFixLocationLocal(entry.location);
  const beforeSnippet = entry.beforeSnippet || captureSnippetLocal(rootDir, file, line);
  entries.push({
    id: `FIX-${String(entries.length + 1).padStart(3, '0')}`,
    timestamp: new Date().toISOString(),
    feedback: [],
    beforeSnippet,
    ...entry,
  });
  writeFixHistoryLocal(rootDir, entries);
  return entries;
}

const SAFE_RECIPES = [
  'nexus.util-is-array',
  'nexus.util-is-typeof',
  'nexus.util-is-buffer',
  'nexus.util-is-types',
  'nexus.buffer-ctor-literal',
  'nexus.fs-access-constants',
  'nexus.util-extend',
  'nexus.slowbuffer',
  'nexus.fs-truncate-fd',
  'nexus.dirent-path',
  'nexus.import-assertions-to-attributes',
  'nexus.express-5',
  'nexus.fastify-5',
  'nexus.jest-upgrade',
  'nexus.nestjs-upgrade',
  'nexus.koa-next-upgrade',
  'nexus.process-assert',
  'nexus.url-parse',
  'nexus.add-new-to-node-classes',
  'nexus.crypto-hash-ctor',
  'nexus.rsa-pss-options',
  'nexus.process-mainmodule',
  'nexus.sys-to-util',
  'nexus.create-require-from-path',
  'nexus.dns-lookup-numeric-family',
];

const AUTO_FIX_RULES = new Set([
  'NX-R003', 'NX-R004', 'NX-R005', 'NX-R006', 'NX-R007', 'NX-R009', 'NX-R010', 'NX-R012',
  'NX-R016', 'NX-R017', 'NX-R018', 'NX-R019', 'NX-R021', 'NX-R030',
  'NX-R031', 'NX-R032', 'NX-R034', 'NX-R058', 'NX-R060',
]);

const RULE_TITLES = {
  'NX-R001': 'crypto.createCipher',
  'NX-R002': 'tls.createSecurePair',
  'NX-R003': 'url.parse / url.resolve',
  'NX-R004': 'SlowBuffer',
  'NX-R005': 'fs.F_OK / R_OK',
  'NX-R006': 'process.assert',
  'NX-R007': 'util._extend',
  'NX-R008': 'util.log',
  'NX-R009': 'util.isArray',
  'NX-R010': 'import assert',
  'NX-R012': 'new Buffer()',
  'NX-R014': 'fs.rmdir(recursive)',
  'NX-R016': 'util.is* helper',
  'NX-R017': 'Dirent.path',
  'NX-R028': 'punycode module',
  'NX-R030': 'new fs.Stats / Hash',
  'NX-R035': 'OpenSSL 3 legacy alg',
  'NX-R045': '--openssl-legacy-provider',
  'NX-R047': 'Alpine musl image',
  'NX-R058': 'process.version check',
  'NX-R060': 'fs.exists / Buffer#slice',
  'NX-R062': 'module.parent',
  'NX-R064': 'CJS require/__dirname',
};

function ruleLabel(ruleId) {
  return RULE_TITLES[ruleId] || ruleId;
}

function isAutoFixable(finding) {
  return AUTO_FIX_RULES.has(finding.ruleId) && finding.confidence === 'SAFE';
}

function discoverServices(workspaceRoot) {
  if (!workspaceRoot) return [];
  const found = [];
  if (existsSync(path.join(workspaceRoot, 'package.json'))) {
    found.push(workspaceRoot);
  }
  for (const sub of ['pilot', 'services', 'packages']) {
    const dir = path.join(workspaceRoot, sub);
    if (!existsSync(dir)) continue;
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const p = path.join(dir, entry.name);
        if (existsSync(path.join(p, 'package.json'))) found.push(p);
      }
    } catch { /* ignore */ }
  }
  return found;
}

function resolveDefaultRoot(workspaceRoot) {
  if (!workspaceRoot) return null;
  if (existsSync(path.join(workspaceRoot, 'package.json'))) return workspaceRoot;
  const pilot = path.join(workspaceRoot, 'pilot', 'ledger-batch-node16');
  if (existsSync(path.join(pilot, 'package.json'))) return pilot;
  const all = discoverServices(workspaceRoot);
  return all[0] || workspaceRoot;
}

function getTargetMajor() {
  const val = vscode.workspace.getConfiguration('nexus').get('targetMajor');
  return val === '20' || val === '22' || val === '24' || val === '26' ? val : '24';
}

function isInsideDir(rootDir, filePath) {
  const absRoot = path.resolve(rootDir);
  const absFile = path.resolve(filePath);
  if (process.platform === 'win32') {
    return absFile.toLowerCase().startsWith(absRoot.toLowerCase() + path.sep);
  }
  return absFile.startsWith(absRoot + path.sep);
}

function detectSourceMajor(rootDir) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const eng = pkg?.engines?.node;
      const m = typeof eng === 'string' && /(\d{1,2})/.exec(eng);
      if (m) return m[1];
    }
    for (const f of ['.nvmrc', '.node-version']) {
      const p = path.join(rootDir, f);
      if (existsSync(p)) {
        const m = /(\d{1,2})/.exec(readFileSync(p, 'utf8'));
        if (m) return m[1];
      }
    }
  } catch { /* ignore */ }
  return '18';
}

function resolveEntryFile(rootDir) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (typeof pkg?.main === 'string') {
        const candidate = path.join(rootDir, pkg.main);
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch { /* ignore */ }
  for (const rel of ['src/index.js', 'src/index.ts', 'index.js', 'src/server.js']) {
    const candidate = path.join(rootDir, rel);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function classifyFile(file) {
  const norm = file.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (norm.startsWith('.github/') || norm.startsWith('deploy/') || /\.(ya?ml|json)$/.test(base) || base === 'dockerfile' || base === 'jenkinsfile') {
    return 'Config & Infra';
  }
  if (norm.startsWith('test/') || norm.startsWith('tests/') || /\.(test|spec)\.[cm]?[jt]sx?$/.test(norm)) {
    return 'Tests';
  }
  return 'Application Code';
}

class NexusTreeProvider {
  constructor() {
    this._onDidChange = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChange.event;
    this.report = null;
    this.diagnosticsReport = null;
    this.rootDir = null;
    this.errorMsg = null;
    this.testGenDone = false;
  }

  setReport(rootDir, report) {
    if (this.rootDir !== rootDir) this.diagnosticsReport = null;
    this.rootDir = rootDir;
    this.report = report;
    this.errorMsg = null;
    this._onDidChange.fire(undefined);
  }

  setDiagnosticsReport(diagReport) {
    this.diagnosticsReport = diagReport;
    this._onDidChange.fire(undefined);
  }

  setError(msg) {
    this.errorMsg = msg;
    this._onDidChange.fire(undefined);
  }

  markTestGenDone() {
    this.testGenDone = true;
    this._onDidChange.fire(undefined);
  }

  getTreeItem(el) {
    return el;
  }

  getChildren(el) {
    if (this.errorMsg && !el) {
      const errItem = new vscode.TreeItem(`Error: ${this.errorMsg}`);
      errItem.iconPath = new vscode.ThemeIcon('error');
      errItem.command = { command: 'nexus.detect', title: 'Retry Scan & Detect' };
      return [errItem];
    }
    if (!this.report) {
      const empty = new vscode.TreeItem('Scanning workspace...');
      empty.command = { command: 'nexus.detect', title: 'Scan & Detect' };
      return [empty];
    }

    if (!el) {
      const svcName = path.basename(this.rootDir);
      const svcNode = new vscode.TreeItem(`Service: ${svcName}`, vscode.TreeItemCollapsibleState.None);
      svcNode.description = 'click to switch';
      svcNode.iconPath = new vscode.ThemeIcon('folder-active');
      svcNode.command = { command: 'nexus.selectService', title: 'Switch Service' };

      const pct = (this.report.coverage.ratio * 100).toFixed(1);
      const autoCount = this.report.findings.filter(isAutoFixable).length;
      const summary = new vscode.TreeItem(
        `${this.report.verdict}: ${this.report.findings.length} findings (${autoCount} auto-fix)`,
        vscode.TreeItemCollapsibleState.None
      );
      summary.description = `${pct}% cov`;
      summary.iconPath = new vscode.ThemeIcon(this.report.verdict === 'CLEAN' ? 'pass' : 'warning');

      const workflow = new vscode.TreeItem('Migration Workflow', vscode.TreeItemCollapsibleState.Collapsed);
      workflow.contextValue = 'workflow';
      workflow.iconPath = new vscode.ThemeIcon('checklist');

      const groups = ['Application Code', 'Config & Infra', 'Tests']
        .map((g) => {
          const items = this.report.findings.filter((f) => classifyFile(f.file) === g);
          if (items.length === 0) return null;
          const node = new vscode.TreeItem(`${g} (${items.length})`, vscode.TreeItemCollapsibleState.Expanded);
          node.contextValue = 'group';
          node._groupFindings = items;
          return node;
        })
        .filter(Boolean);

      const diagGroup = this.diagnosticsReport
        ? (() => {
            const d = new vscode.TreeItem(
              `Diagnostics & Risk (${this.diagnosticsReport.risk.level})`,
              vscode.TreeItemCollapsibleState.Expanded
            );
            d.contextValue = 'diagGroup';
            d.description = `score ${this.diagnosticsReport.risk.score}`;
            d.iconPath = new vscode.ThemeIcon('shield');
            return d;
          })()
        : null;

      return [svcNode, summary, workflow, ...(diagGroup ? [diagGroup] : []), ...groups];
    }

    if (el.contextValue === 'diagGroup' && this.diagnosticsReport) {
      const r = this.diagnosticsReport;
      const rows = [
        { label: `Risk: ${r.risk.level}`, desc: `score ${r.risk.score} (${r.fromMajor}->${r.toMajor})`, icon: 'shield' },
        { label: `Frameworks: ${r.frameworksDetected.length > 0 ? r.frameworksDetected.join(', ') : 'none'}`, desc: `${r.selectedRecipes.length} recipes`, icon: 'layers' },
        { label: `Dependencies: ${r.dependencyRecommendations} updates`, desc: `${r.conflicts.length} conflicts`, icon: 'package' },
        { label: `Approval Gates: ${r.approvalGates.length}`, desc: r.approvalGates.join(', ') || 'none', icon: 'verified' },
      ];
      return rows.map((row) => {
        const t = new vscode.TreeItem(row.label, vscode.TreeItemCollapsibleState.None);
        t.description = row.desc;
        t.iconPath = new vscode.ThemeIcon(row.icon);
        return t;
      });
    }

    if (el.contextValue === 'workflow') {
      const diagDesc = this.diagnosticsReport
        ? `${this.diagnosticsReport.risk.level} (${this.diagnosticsReport.risk.score})`
        : 'compat + deps';
      const targetMajor = getTargetMajor();
      const steps = [
        { label: '1. Scan & Detect', desc: `${this.report.findings.length} findings`, cmd: 'nexus.detect', icon: 'search' },
        { label: '2. Diagnose & Risk', desc: diagDesc, cmd: 'nexus.diagnose', icon: 'shield' },
        { label: '3. Build Upgrade Plan', desc: `target Node ${targetMajor}`, cmd: 'nexus.plan', icon: 'list-ordered' },
        { label: '4. Preview Dry-Run', desc: 'non-mutating diff', cmd: 'nexus.previewDryRun', icon: 'eye' },
        { label: '5. Generate Char. Tests', desc: this.testGenDone ? 'generated' : 'click to run', cmd: 'nexus.testGen', icon: 'beaker' },
        { label: '6. Apply SAFE Rewrites', desc: `${this.report.findings.filter(isAutoFixable).length} auto-fix`, cmd: 'nexus.applySafe', icon: 'wand' },
        { label: `7. Run Tests on Node ${targetMajor}`, desc: 'verify suite', cmd: 'nexus.runTestsNode24', icon: 'play' },
        { label: '8. Verify Runtime', desc: 'startup + RSS', cmd: 'nexus.runtimeVerify', icon: 'debug-start' },
        { label: '9. Open HTML Report', desc: 'full-report.html', cmd: 'nexus.openReport', icon: 'file-code' },
        { label: '10. Rollback Manifest', desc: 'restore snapshot', cmd: 'nexus.rollback', icon: 'discard' },
        (() => {
          const fixes = this.rootDir ? readFixHistoryLocal(this.rootDir) : [];
          const resolved = fixes.filter((f) => f.resolutionStatus === 'resolved').length;
          return {
            label: '11. Review Fixes & Agent Chat',
            desc: fixes.length > 0 ? `${fixes.length} tracked · ${resolved} resolved` : 'before/after + chat',
            cmd: 'nexus.reviewFixes',
            icon: 'comment-discussion',
          };
        })(),
      ];
      return steps.map((s) => {
        const t = new vscode.TreeItem(s.label, vscode.TreeItemCollapsibleState.None);
        t.description = s.desc;
        t.iconPath = new vscode.ThemeIcon(s.icon);
        t.command = { command: s.cmd, title: s.label };
        return t;
      });
    }

    if (el.contextValue === 'group') {
      const byFile = new Map();
      for (const f of el._groupFindings) {
        const list = byFile.get(f.file) || [];
        list.push(f);
        byFile.set(f.file, list);
      }
      return [...byFile.keys()].sort().map((file) => {
        const items = byFile.get(file);
        const mustFix = items.filter((i) => i.severity === 'must-fix').length;
        const node = new vscode.TreeItem(`${file} (${items.length})`, vscode.TreeItemCollapsibleState.Collapsed);
        node.contextValue = 'file';
        node._fileFindings = items;
        if (mustFix > 0) node.description = `${mustFix} must-fix`;
        node.iconPath = vscode.ThemeIcon.File;
        return node;
      });
    }

    if (el.contextValue === 'file') {
      return el._fileFindings
        .slice()
        .sort((a, b) => a.line - b.line)
        .map((f) => {
          const auto = isAutoFixable(f);
          const tag = auto ? '⚡ Auto-Fix' : '⚠ Manual';
          const item = new vscode.TreeItem(
            `L${f.line} · ${ruleLabel(f.ruleId)} · ${tag}`,
            vscode.TreeItemCollapsibleState.None
          );
          item.description = `${f.ruleId} · ${f.severity}`;
          item.tooltip = new vscode.MarkdownString(`**${f.ruleId} (${f.severity} · ${f.confidence})**\n\n${f.message}`);
          item.iconPath = new vscode.ThemeIcon(
            f.severity === 'must-fix' ? 'error' : auto ? 'wrench' : 'info'
          );
          item.command = {
            command: 'nexus.jumpToLine',
            title: 'Open File',
            arguments: [path.join(this.rootDir, f.file), f.line],
          };
          return item;
        });
    }

    return [];
  }
}

function activate(context) {
  const log = vscode.window.createOutputChannel('NEXUS Migration');
  const provider = new NexusTreeProvider();
  const diagnostics = vscode.languages.createDiagnosticCollection('nexus');
  const findingsByFile = new Map();
  let activeReviewPanel = null;
  let activeRoot = resolveDefaultRoot(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);

  context.subscriptions.push(log, diagnostics);
  context.subscriptions.push(vscode.window.registerTreeDataProvider('nexus.findingsView', provider));

  const getRoot = () => activeRoot || resolveDefaultRoot(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);

  const runWithProgress = async (title, fn) => {
    if (typeof vscode.window.withProgress === 'function') {
      return vscode.window.withProgress(
        { location: vscode.ProgressLocation?.Notification ?? 15, title, cancellable: true },
        (_progress, token) => fn(token),
      );
    }
    return fn(undefined);
  };

  const refreshDetect = async () => {
    const root = getRoot();
    if (!root) {
      provider.setError('Open a Node.js project folder first.');
      return vscode.window.showWarningMessage('Open a Node.js project folder first.');
    }
    try {
      const report = await vscode.window.withProgress(
        { location: { viewId: 'nexus.findingsView' }, title: `Scanning ${path.basename(root)}...` },
        () => runNexus(root, ['detect', root], log)
      );
      provider.setReport(root, report);

      diagnostics.clear();
      findingsByFile.clear();
      const byUri = new Map();
      for (const f of report.findings) {
        const abs = path.join(root, f.file);
        const uri = vscode.Uri.file(abs);
        const key = uri.toString();
        const list = byUri.get(key) || { uri, items: [] };
        const rawList = findingsByFile.get(key) || [];
        rawList.push(f);
        findingsByFile.set(key, rawList);

        const lineIdx = Math.max(0, f.line - 1);
        const sev = f.severity === 'must-fix'
          ? vscode.DiagnosticSeverity.Error
          : f.severity === 'recommended'
            ? vscode.DiagnosticSeverity.Information
            : vscode.DiagnosticSeverity.Warning;
        const autoTag = isAutoFixable(f) ? 'Auto-Fixable' : 'Manual';
        const diag = new vscode.Diagnostic(
          new vscode.Range(lineIdx, 0, lineIdx, 120),
          `[${f.ruleId} · ${autoTag}] ${f.message}`,
          sev
        );
        diag.source = 'NEXUS';
        diag.code = f.ruleId;
        list.items.push(diag);
        byUri.set(key, list);
      }
      for (const { uri, items } of byUri.values()) diagnostics.set(uri, items);
      detectExternalFixesLocal(root, report.findings);
      const syncedFixes = syncFixHistoryLocal(root, findingsByFile);
      saveScanBaselineLocal(root, report.findings);
      if (activeReviewPanel) {
        activeReviewPanel.webview.html = renderFixReviewHtml(syncedFixes, root);
      }
    } catch (e) {
      log.appendLine(`Error: ${e.message}`);
      provider.setError(e.message);
      vscode.window.showErrorMessage(`NEXUS detect failed: ${e.message}`);
    }
  };

  // Hover KB cards
  context.subscriptions.push(
    vscode.languages.registerHoverProvider({ scheme: 'file' }, {
      provideHover(document, position) {
        const items = (findingsByFile.get(document.uri.toString()) || [])
          .filter((f) => f.line - 1 === position.line);
        if (items.length === 0) return null;
        const md = new vscode.MarkdownString();
        md.isTrusted = true;
        for (const f of items) {
          const auto = isAutoFixable(f) ? '⚡ Auto-Fixable' : '⚠ Manual Decision';
          md.appendMarkdown(`### NEXUS · ${f.ruleId} (${ruleLabel(f.ruleId)})\n`);
          md.appendMarkdown(`**Severity:** \`${f.severity}\` · **Confidence:** \`${f.confidence}\` · **Status:** ${auto}\n\n`);
          md.appendMarkdown(`${f.message}\n\n---\n`);
        }
        return new vscode.Hover(md);
      },
    })
  );

  // Cmd+. Quick Fixes routed through the NEXUS safety engine (never bypass confidence tiers with regex)
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, {
      provideCodeActions(document, range) {
        const items = (findingsByFile.get(document.uri.toString()) || [])
          .filter((f) => f.line - 1 >= range.start.line && f.line - 1 <= range.end.line);
        if (items.length === 0) return [];
        const actions = [];

        for (const f of items) {
          if (isAutoFixable(f)) {
            const runAct = new vscode.CodeAction(`NEXUS Auto: Apply SAFE Rewrites (${f.ruleId})`, vscode.CodeActionKind.QuickFix);
            runAct.command = { command: 'nexus.applySafe', title: 'Apply SAFE Rewrites' };
            runAct.isPreferred = true;
            actions.push(runAct);
          } else {
            const proposeAct = new vscode.CodeAction(`NEXUS Propose: Review & Preview ${f.ruleId} (${f.confidence})`, vscode.CodeActionKind.QuickFix);
            proposeAct.command = { command: 'nexus.previewDryRun', title: 'Preview NEXUS Rewrite' };
            actions.push(proposeAct);
          }
          const agentAct = new vscode.CodeAction(`NEXUS Agent: Ask AI to fix ${f.ruleId} (${ruleLabel(f.ruleId)})`, vscode.CodeActionKind.QuickFix);
          agentAct.command = {
            command: 'nexus.askAgent',
            title: 'Ask AI Agent to Fix',
            arguments: [f, document.uri.fsPath],
          };
          actions.push(agentAct);
        }
        return actions;
      },
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('nexus.detect', refreshDetect),
    vscode.commands.registerCommand('nexus.selectService', async () => {
      const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const services = discoverServices(wsRoot);
      if (services.length === 0) return vscode.window.showWarningMessage('No Node.js services (package.json) found in workspace.');
      const picked = await vscode.window.showQuickPick(
        services.map((s) => ({ label: path.basename(s), description: s, target: s })),
        { placeHolder: 'Select target Node.js service for NEXUS' }
      );
      if (!picked) return;
      activeRoot = picked.target;
      await refreshDetect();
    }),
    vscode.commands.registerCommand('nexus.jumpToLine', async (filePath, line) => {
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
        const ed = await vscode.window.showTextDocument(doc);
        const pos = new vscode.Position(Math.max(0, (Number(line) || 1) - 1), 0);
        ed.selection = new vscode.Selection(pos, pos);
        ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      } catch (e) {
        log.appendLine(`Jump error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS could not open ${filePath}: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.testGen', async () => {
      const root = getRoot();
      if (!root) return;
      const outDir = path.join(os.tmpdir(), `nexus-testgen-${path.basename(root)}`);
      try {
        const res = await runNexus(root, ['test-gen', root, '--out', outDir], log);
        provider.markTestGenDone();
        vscode.window.showInformationMessage(`NEXUS generated ${res.routesDiscovered} API tests + ${res.exportsDiscovered} export checks in ${outDir}`);
      } catch (e) {
        log.appendLine(`test-gen error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS test-gen failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.previewDryRun', async () => {
      const root = getRoot();
      if (!root) return;
      const args = ['run', root, '--type-aware'];
      for (const r of SAFE_RECIPES) args.push('--recipe', r);
      try {
        const res = await runNexus(root, args, log);
        if (typeof vscode.window.createWebviewPanel === 'function') {
          let previewReport = null;
          try {
            previewReport = await runNexus(root, ['preview', root, '--from', detectSourceMajor(root), '--to', String(getTargetMajor())], log);
          } catch {
            previewReport = {
              fromMajor: Number(detectSourceMajor(root)) || 18,
              toMajor: Number(getTargetMajor()) || 24,
              totalEdits: res.totalEdits ?? 0,
              filesThatWillChange: (res.changed || []).map((f) => ({ file: f.file || f, editsCount: f.edits || 1, changes: [] })),
            };
          }
          const panel = vscode.window.createWebviewPanel(
            'nexusPreviewDiff',
            `NEXUS Preview Diff (${path.basename(root)})`,
            vscode.ViewColumn?.One ?? 1,
            { enableScripts: false, retainContextWhenHidden: false },
          );
          panel.webview.html = renderPreviewDiffHtml(previewReport, root);
        }
        vscode.window.showInformationMessage(
          `NEXUS Dry-Run Preview: ${res.totalEdits} SAFE edit(s) across ${res.changed.length} file(s) (no files modified).`,
        );
        return res;
      } catch (e) {
        log.appendLine(`Preview error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS preview failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.plan', async () => {
      const root = getRoot();
      if (!root) return;
      try {
        const res = await runNexus(root, ['plan', '--project', root], log);
        const detail = res.reason ? ` — ${res.reason}` : ` | Rungs: ${(res.rungs || []).length}`;
        vscode.window.showInformationMessage(
          `NEXUS Plan (${res.status}): Node ${res.current ?? '?'} -> ${res.target}${detail}`,
        );
        return res;
      } catch (e) {
        log.appendLine(`Plan error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS plan failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.rollback', async (manifestPathArg) => {
      const root = getRoot();
      if (!root) return;
      let manifestPath = manifestPathArg;
      if (!manifestPath) {
        const entDir = path.join(root, '.nexus-enterprise');
        const discovered = existsSync(entDir)
          ? readdirSync(entDir).filter((f) => f.startsWith('rollback-') && f.endsWith('.json')).sort().reverse()
          : [];
        if (discovered.length > 0 && typeof vscode.window.showQuickPick === 'function') {
          const pick = await vscode.window.showQuickPick(
            discovered.map((f) => ({ label: f, description: path.join(entDir, f), fullPath: path.join(entDir, f) })),
            { placeHolder: 'Select NEXUS rollback manifest' },
          );
          if (pick) manifestPath = pick.fullPath;
        } else if (typeof vscode.window.showInputBox === 'function') {
          manifestPath = await vscode.window.showInputBox({
            prompt: 'Enter path to NEXUS rollback manifest JSON file',
            placeHolder: path.join(root, '.nexus-enterprise', 'rollback-mig-....json'),
          });
        }
      }
      if (!manifestPath) return;
      try {
        const res = await runNexus(root, ['rollback', '--manifest', manifestPath, '--project', root, '--json'], log);
        if (Array.isArray(res.errors) && res.errors.length > 0) {
          vscode.window.showErrorMessage(
            `NEXUS Rollback completed with ${res.errors.length} error(s): ${res.errors[0].file || ''} ${res.errors[0].message || ''}`.trim(),
          );
        } else {
          vscode.window.showInformationMessage(
            `NEXUS Rollback: restored ${res.restored.length} file(s), skipped ${res.skippedDeveloperModified.length} developer-modified file(s).`,
          );
        }
        await refreshDetect();
        return res;
      } catch (e) {
        log.appendLine(`Rollback error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS rollback failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.applySafe', async () => {
      const root = getRoot();
      if (!root) return;
      const dryArgs = ['run', root, '--type-aware'];
      for (const r of SAFE_RECIPES) dryArgs.push('--recipe', r);
      const writeArgs = ['run', root, '--type-aware', '--write', '--force'];
      for (const r of SAFE_RECIPES) writeArgs.push('--recipe', r);
      try {
        const previewRes = await runNexus(root, dryArgs, log);
        const candidateFiles = Array.from(
          new Set(
            [...(previewRes.changed || []), ...(previewRes.sites || [])]
              .map((c) => String(c?.file || c || ''))
              .filter(Boolean),
          ),
        );
        const beforeSnapshots = new Map();
        for (const rel of candidateFiles) {
          const abs = path.isAbsolute(rel) ? rel : path.resolve(root, rel);
          if (existsSync(abs)) beforeSnapshots.set(rel, readFileSync(abs));
        }

        const res = await runNexus(root, writeArgs, log);
        const changedFiles = (res.changed || []).map((c) => String(c.file || c));

        // Persist a compatible rollback manifest for Step 10 (nexus.rollback)
        if (beforeSnapshots.size > 0) {
          const migId = `vscode-${Date.now()}`;
          const entDir = path.join(root, '.nexus-enterprise');
          const snapDir = path.join(entDir, 'snapshots', migId);
          mkdirSync(snapDir, { recursive: true });
          const manifestFiles = [];
          let idx = 0;
          for (const [rel, beforeBuf] of beforeSnapshots.entries()) {
            const abs = path.isAbsolute(rel) ? rel : path.resolve(root, rel);
            if (!existsSync(abs)) continue;
            const afterBuf = readFileSync(abs);
            const snapFile = `${idx++}.bak`;
            writeFileSync(path.join(snapDir, snapFile), beforeBuf);
            manifestFiles.push({
              rel: (path.isAbsolute(rel) ? path.relative(root, rel) : rel).replace(/\\/g, '/'),
              beforeSha256: createHash('sha256').update(beforeBuf).digest('hex'),
              afterSha256: createHash('sha256').update(afterBuf).digest('hex'),
              snapshotFile: snapFile,
            });
          }
          if (manifestFiles.length > 0) {
            writeFileSync(
              path.join(entDir, `rollback-${migId}.json`),
              JSON.stringify(
                { schema: 1, kind: 'nexus-rollback-manifest/1', migrationId: migId, projectDir: root, createdAt: new Date().toISOString(), files: manifestFiles },
                null,
                2,
              ) + '\n',
              'utf8',
            );
          }
        }

        const gitInfo = captureGitDiffLocal(root, changedFiles);
        recordWorkspaceFix(root, {
          ruleId: 'SAFE-RECIPES',
          location: changedFiles.join(', ') || root,
          issue: 'Deterministic SAFE Node.js compatibility rewrites',
          actor: 'nexus-auto',
          summary: `Applied ${res.totalEdits} SAFE edit(s) across ${changedFiles.length} file(s).`,
          filesChanged: gitInfo.changedFiles.length ? gitInfo.changedFiles : changedFiles,
          diffPatch: gitInfo.diffPatch,
          diffStat: gitInfo.diffStat,
          status: 'applied',
        });
        vscode.window.showInformationMessage(`NEXUS applied ${res.totalEdits} SAFE edits across ${res.changed.length} files.`);
        await refreshDetect();
      } catch (e) {
        log.appendLine(`Apply error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS apply failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.runTestsNode24', async () => {
      const root = getRoot();
      if (!root) return;
      const targetMajor = getTargetMajor();
      const nodeBinDir = path.dirname(resolveNodeBin(root));
      const term = vscode.window.createTerminal({
        name: `NEXUS Node ${targetMajor} Tests (${path.basename(root)})`,
        cwd: root,
        env: { PATH: `${nodeBinDir}${path.delimiter}${process.env.PATH || ''}` },
      });
      term.show();
      term.sendText('node -v && npm test');
    }),
    vscode.commands.registerCommand('nexus.openReport', async () => {
      const root = getRoot();
      if (!root) return;
      const fromMajor = detectSourceMajor(root);
      const targetMajor = getTargetMajor();
      const outDir = path.join(os.tmpdir(), 'nexus-vscode-report', path.basename(root));
      try {
        const res = await runNexus(root, ['report', root, '--from', fromMajor, '--to', targetMajor, '--out', outDir, '--format', 'full-html'], log);
        await vscode.env.openExternal(vscode.Uri.file(res.file));
      } catch (e) {
        log.appendLine(`Report error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS report failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.diagnose', async () => {
      const root = getRoot();
      if (!root) return;
      const fromMajor = detectSourceMajor(root);
      const targetMajor = getTargetMajor();
      try {
        const res = await runNexus(root, ['diagnose', root, '--from', fromMajor, '--to', targetMajor, '--json'], log);
        provider.setDiagnosticsReport(res);
        vscode.window.showInformationMessage(
          `NEXUS Diagnostics (${fromMajor}->${targetMajor}) — Risk: ${res.risk.level} (score ${res.risk.score}) | Recipes: ${res.selectedRecipes.length} | Conflicts: ${res.conflicts.length}`,
        );
      } catch (e) {
        log.appendLine(`Diagnose error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS diagnose failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.recommend', async () => {
      const root = getRoot();
      if (!root) return;
      const fromMajor = detectSourceMajor(root);
      const targetMajor = getTargetMajor();
      try {
        const res = await runWithProgress(`NEXUS Recommendations (${fromMajor} -> ${targetMajor})`, (token) =>
          runNexus(root, ['recommend', root, '--from', fromMajor, '--to', targetMajor, '--json'], log, token),
        );
        const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(res, null, 2), language: 'json' });
        await vscode.window.showTextDocument(doc);
        return res;
      } catch (e) {
        log.appendLine(`Recommend error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS recommend failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.validate', async () => {
      const root = getRoot();
      if (!root) return;
      const targetMajor = getTargetMajor();
      try {
        const res = await runWithProgress(`NEXUS Validate (Node ${targetMajor})`, (token) =>
          runNexus(root, ['validate', root, '--node', resolveNodeBin(root)], log, token),
        );
        const ok = res?.overallPassed !== false && res?.passed !== false;
        vscode.window.showInformationMessage(`NEXUS Validate (Node ${targetMajor}): ${ok ? 'PASSED' : 'FAILED'}`);
        return res;
      } catch (e) {
        log.appendLine(`Validate error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS validate failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.enterpriseAnalyze', async () => {
      const root = getRoot();
      if (!root) return;
      const fromMajor = detectSourceMajor(root);
      const targetMajor = getTargetMajor();
      try {
        const [recRes, invRes] = await runWithProgress('NEXUS Enterprise Inventory & Recommendations', (token) =>
          Promise.all([
            runNexus(root, ['recommend', root, '--from', fromMajor, '--to', targetMajor, '--json'], log, token),
            runNexus(root, ['inventory', root], log, token).catch(() => null),
          ]),
        );
        const payload = { schema: 1, recommendations: recRes, inventory: invRes };
        const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(payload, null, 2), language: 'json' });
        await vscode.window.showTextDocument(doc);
        return payload;
      } catch (e) {
        log.appendLine(`Enterprise analyze error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS enterprise analyze failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.runtimeVerify', async () => {
      const root = getRoot();
      if (!root) return;
      const entryFile = resolveEntryFile(root);
      if (!entryFile) {
        return vscode.window.showWarningMessage('No entry file found (package.json main or src/index.js) for runtime-verify.');
      }
      try {
        const res = await runNexus(root, ['runtime-verify', entryFile, '--node', resolveNodeBin(root), '--json'], log);
        const msg = `NEXUS Runtime Verify — ${String(res.status).toUpperCase()} (${res.metrics.startupMs}ms, ${res.metrics.rssMb}MB RSS)`;
        if (res.status === 'passed') vscode.window.showInformationMessage(msg);
        else vscode.window.showErrorMessage(msg);
      } catch (e) {
        log.appendLine(`Runtime verify error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS runtime-verify failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.coverage', async () => {
      const root = getRoot();
      if (!root) return;
      try {
        const res = await runNexus(root, ['coverage', '--from', '18', '--to', String(getTargetMajor()), '--json'], log);
        const autoCount = Array.isArray(res.automatedRecipes) ? res.automatedRecipes.length : 0;
        const manualCount = Array.isArray(res.manualOrPartialEcosystem) ? res.manualOrPartialEcosystem.length : 0;
        vscode.window.showInformationMessage(
          `NEXUS Coverage (18 -> ${getTargetMajor()}): ${autoCount} automated recipes, ${manualCount} manual/partial ecosystem items.`,
        );
      } catch (e) {
        log.appendLine(`Coverage error: ${e.message}`);
        vscode.window.showErrorMessage(`NEXUS coverage failed: ${e.message}`);
      }
    }),
    vscode.commands.registerCommand('nexus.askAgent', async (finding, filePath) => {
      const root = getRoot();
      if (!root) return;
      let resolvedFinding = finding;
      let resolvedPath = filePath;
      if (!resolvedFinding && vscode.window.activeTextEditor) {
        const ed = vscode.window.activeTextEditor;
        resolvedPath = ed.document.uri.fsPath;
        const lineNum = ed.selection.active.line + 1;
        const list = findingsByFile.get(ed.document.uri.toString()) || [];
        resolvedFinding = list.find((f) => f.line === lineNum) || list[0];
      }
      const targetFile = resolvedFinding?.file || (resolvedPath ? path.relative(root, resolvedPath) : 'unknown');
      const line = resolvedFinding?.line || (vscode.window.activeTextEditor ? vscode.window.activeTextEditor.selection.active.line + 1 : 1);
      const ruleId = resolvedFinding?.ruleId || 'NEXUS';
      const msg = resolvedFinding?.message || 'Review Node.js 24 compatibility at this site.';
      const targetMajor = getTargetMajor();
      const prompt = [
        `Fix NEXUS finding ${ruleId} (${ruleLabel(ruleId)}) at ${targetFile}:${line} in ${path.basename(root)} for Node.js ${targetMajor}.`,
        `Guidance: ${msg}`,
        `Rules: preserve business logic and formatting, make the minimal safe edit, and run npm test on Node ${targetMajor} to verify.`,
      ].join('\n');

      const beforeSnippet = captureSnippetLocal(root, targetFile, line);
      recordWorkspaceFix(root, {
        ruleId,
        location: `${targetFile}:${line}`,
        issue: msg,
        actor: 'ai-agent',
        beforeSnippet,
        filesChanged: targetFile !== 'unknown' ? [targetFile] : [],
        resolutionStatus: 'pending',
        status: 'pending',
      });

      await dispatchPromptToAgent(root, prompt, targetFile, line);
    }),
    vscode.commands.registerCommand('nexus.reviewFixes', async () => {
      const root = getRoot();
      if (!root) return;
      if (activeReviewPanel) {
        activeReviewPanel.reveal(vscode.ViewColumn?.One ?? 1);
        activeReviewPanel.webview.html = renderFixReviewHtml(syncFixHistoryLocal(root, findingsByFile), root);
        return;
      }
      const panel = vscode.window.createWebviewPanel(
        'nexusFixReview',
        `NEXUS Fix Review & Re-Check (${path.basename(root)})`,
        vscode.ViewColumn?.One ?? 1,
        { enableScripts: true, retainContextWhenHidden: true },
      );
      activeReviewPanel = panel;
      panel.onDidDispose(() => {
        if (activeReviewPanel === panel) activeReviewPanel = null;
      });
      const refreshPanel = async () => {
        let synced = syncFixHistoryLocal(root, findingsByFile);
        if (synced.length === 0 && runGitLocal(root, ['diff', '--name-only'])) {
          try {
            const outDir = path.join(os.tmpdir(), 'nexus-vscode-report', path.basename(root));
            const rep = await runNexus(root, ['report', root, '--from', detectSourceMajor(root), '--to', String(getTargetMajor()), '--out', outDir, '--format', 'json'], log);
            if (Array.isArray(rep?.fixesApplied) && rep.fixesApplied.length > 0) {
              writeFixHistoryLocal(root, rep.fixesApplied);
              synced = rep.fixesApplied;
            } else {
              const reportJsonPath = rep?.file || path.join(outDir, 'report.json');
              if (existsSync(reportJsonPath)) {
                const parsed = JSON.parse(readFileSync(reportJsonPath, 'utf8'));
                if (Array.isArray(parsed?.fixesApplied) && parsed.fixesApplied.length > 0) {
                  writeFixHistoryLocal(root, parsed.fixesApplied);
                  synced = parsed.fixesApplied;
                }
              }
            }
          } catch { /* ignore */ }
        }
        panel.webview.html = renderFixReviewHtml(synced, root);
      };
      void refreshPanel();
      panel.webview.onDidReceiveMessage(async (msg) => {
        if (msg?.type === 'refresh') {
          await refreshDetect();
          refreshPanel();
          return;
        }
        if (msg?.type === 'verify' && msg.fixId) {
          const synced = syncFixHistoryLocal(root, findingsByFile);
          const fx = synced.find((e) => e.id === msg.fixId);
          if (!fx) return;
          fx.status = 'verified';
          writeFixHistoryLocal(root, synced);
          refreshPanel();
          return;
        }
        if (msg?.type === 'recheck' && msg.fixId && String(msg.message || '').trim()) {
          const synced = syncFixHistoryLocal(root, findingsByFile);
          const fx = synced.find((e) => e.id === msg.fixId);
          if (!fx) return;
          const fbText = String(msg.message).trim();
          fx.feedback = Array.isArray(fx.feedback) ? fx.feedback : [];
          fx.feedback.push({ ts: new Date().toISOString(), message: fbText });
          fx.status = 'recheck-requested';
          writeFixHistoryLocal(root, synced);

          const targetMajor = getTargetMajor();
          const followUpPrompt = [
            `Re-check NEXUS fix ${fx.ruleId} at ${fx.location} in ${path.basename(root)} for Node.js ${targetMajor}.`,
            `Original issue: ${fx.issue}`,
            fx.beforeSnippet ? `Before:\n${fx.beforeSnippet}` : '',
            fx.diffPatch ? `Current diff:\n${fx.diffPatch}` : (fx.afterSnippet ? `After:\n${fx.afterSnippet}` : ''),
            `Reviewer feedback (not satisfied): ${fbText}`,
            `Please inspect the current code, address the reviewer's feedback, and re-run npm test on Node ${targetMajor} to verify.`,
          ].filter(Boolean).join('\n\n');
          await dispatchPromptToAgent(root, followUpPrompt, fx.location, 1);
          await refreshDetect();
          refreshPanel();
        }
      });
    })
  );

  async function dispatchPromptToAgent(root, prompt, targetFile, line) {
    if (vscode.env?.clipboard) {
      await vscode.env.clipboard.writeText(prompt);
    }
    const aiTarget = vscode.workspace.getConfiguration('nexus').get('aiTarget') || 'both';
    if (aiTarget === 'chat' || aiTarget === 'both') {
      try {
        await vscode.commands.executeCommand('workbench.action.chat.open', { query: prompt });
      } catch {
        // Chat command may not exist in all hosts; prompt is on clipboard.
      }
    }
    if ((aiTarget === 'claude-cli' || aiTarget === 'both') && typeof vscode.window.createTerminal === 'function') {
      const promptFile = path.join(os.tmpdir(), `nexus-agent-prompt-${Date.now()}.txt`);
      writeFileSync(promptFile, prompt, 'utf8');
      const term = vscode.window.createTerminal({ name: `NEXUS + Claude (${path.basename(root)})`, cwd: root });
      term.show();
      const cmdText = process.platform === 'win32'
        ? `type "${promptFile}" | claude -p -`
        : `claude -p - < '${promptFile.replace(/'/g, "'\\''")}'`;
      term.sendText(cmdText);
    }
    vscode.window.showInformationMessage(`NEXUS Agent prompt ready (${aiTarget}) for ${targetFile}:${line}`);
  }

  // Real-time auto-refresh when any file inside the active service is saved
  let saveTimer = null;
  if (typeof vscode.workspace.onDidSaveTextDocument === 'function') {
    context.subscriptions.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        const root = getRoot();
        if (!root || !doc?.uri?.fsPath) return;
        if (!isInsideDir(root, doc.uri.fsPath)) return;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { void refreshDetect(); }, 400);
      })
    );
  }

  if (vscode.workspace.isTrusted !== false) {
    void refreshDetect();
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPreviewDiffHtml(report, root) {
  const files = Array.isArray(report?.filesThatWillChange) ? report.filesThatWillChange : [];
  const computedEdits = files.reduce((sum, f) => sum + (typeof f.editsCount === 'number' ? f.editsCount : (Array.isArray(f.changes) ? f.changes.length : (Array.isArray(f.diffs) ? f.diffs.length : 0))), 0);
  const totalEdits = typeof report?.totalEdits === 'number' ? report.totalEdits : computedEdits;
  const fromMajor = report?.fromMajor ?? '?';
  const toMajor = report?.toMajor ?? '?';
  const defaultRisk = report?.risk?.level || report?.risk?.riskLevel || 'low';
  const fileCards = files.length === 0
    ? '<p class="empty">No changes needed for this target Node.js version.</p>'
    : files.map((file) => {
        const diffs = Array.isArray(file.changes) ? file.changes : (Array.isArray(file.diffs) ? file.diffs : []);
        const editCount = file.editsCount ?? file.editCount ?? diffs.length;
        const fileRisk = file.risk || diffs[0]?.risk || defaultRisk;
        const diffHtml = diffs.map((d) => `
          <div class="diff-block">
            <div class="diff-meta">Line ${escapeHtml(d.startLine ?? d.line ?? '?')} &middot; <code>${escapeHtml(d.recipe)}</code></div>
            <div class="diff-grid">
              <pre class="before"><code>- ${escapeHtml(d.beforeSnippet ?? d.before ?? '')}</code></pre>
              <pre class="after"><code>+ ${escapeHtml(d.afterSnippet ?? d.after ?? '')}</code></pre>
            </div>
          </div>`).join('\n');
        return `
          <section class="file-card">
            <header>
              <strong>${escapeHtml(file.file)}</strong>
              <span class="badge risk-${escapeHtml(fileRisk)}">${escapeHtml(fileRisk)} &middot; ${escapeHtml(editCount)} edit(s)</span>
            </header>
            ${diffHtml}
          </section>`;
      }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
  <title>NEXUS Dry-Run Preview</title>
  <style>
    body { font-family: var(--vscode-font-family, sans-serif); padding: 16px; color: var(--vscode-editor-foreground, #eee); background: var(--vscode-editor-background, #1e1e1e); }
    h1 { font-size: 16px; margin: 0 0 6px; }
    .summary { opacity: 0.85; margin-bottom: 16px; font-size: 13px; }
    .file-card { border: 1px solid var(--vscode-panel-border, #333); border-radius: 6px; margin-bottom: 14px; overflow: hidden; }
    .file-card header { display: flex; justify-content: space-between; padding: 8px 12px; background: var(--vscode-sideBar-background, #252526); }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #333; }
    .diff-block { padding: 8px 12px; border-top: 1px solid var(--vscode-panel-border, #333); }
    .diff-meta { font-size: 11px; opacity: 0.8; margin-bottom: 6px; }
    .diff-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    pre { margin: 0; padding: 8px; border-radius: 4px; overflow-x: auto; font-size: 12px; }
    pre.before { background: rgba(255, 80, 80, 0.14); }
    pre.after { background: rgba(80, 200, 120, 0.14); }
  </style>
</head>
<body>
  <h1>NEXUS Dry-Run Preview (${escapeHtml(path.basename(root || ''))})</h1>
  <div class="summary">Node ${escapeHtml(fromMajor)} &rarr; ${escapeHtml(toMajor)} &middot; ${escapeHtml(totalEdits)} edit(s) across ${escapeHtml(files.length)} file(s) (no files modified)</div>
  ${fileCards}
</body>
</html>`;
}

function deactivate() {}

function formatDiffPatchHtmlLocal(patch) {
  if (!patch) return '';
  return String(patch).split(/\r?\n/).map((line) => {
    const cls = line.startsWith('+') && !line.startsWith('+++') ? 'diff-add'
      : line.startsWith('-') && !line.startsWith('---') ? 'diff-del'
      : line.startsWith('@@') ? 'diff-hunk' : 'diff-ctx';
    return `<div class="${cls}">${escapeHtml(line)}</div>`;
  }).join('');
}

function renderFixReviewHtml(entries, root) {
  const list = Array.isArray(entries) ? entries : [];
  const resolvedCount = list.filter((e) => (e.resolutionStatus || e.status) === 'resolved').length;
  const stillCount = list.filter((e) => (e.resolutionStatus || e.status) === 'still-detected').length;
  const pendingCount = list.filter((e) => (e.resolutionStatus || e.status || 'pending') === 'pending').length;
  const verifiedCount = list.filter((e) => e.status === 'verified').length;

  const cards = list.length === 0
    ? '<p class="summary">No fixes recorded yet. Run <strong>Apply SAFE</strong> or <strong>Ask AI Agent</strong> to track fixes here.</p>'
    : list.map((e) => {
        const resState = e.resolutionStatus || e.status || 'pending';
        const isVerified = e.status === 'verified';
        const fbHtml = (e.feedback || []).map((f) =>
          `<div class="fb-item"><strong>Reviewer:</strong> ${escapeHtml(f.message)} <span class="meta">(${escapeHtml(f.ts)})</span></div>`
        ).join('');
        const beforeAfterHtml = (e.beforeSnippet || e.afterSnippet)
          ? `<div class="diff-grid" style="margin-top:8px;">
              <div class="code-box"><div class="code-hdr before-hdr">Before</div><pre>${escapeHtml(e.beforeSnippet || '(not captured)')}</pre></div>
              <div class="code-box"><div class="code-hdr after-hdr">After (Live)</div><pre>${escapeHtml(e.afterSnippet || '(awaiting edit)')}</pre></div>
            </div>`
          : '';
        const patchHtml = e.diffPatch
          ? `<details open style="margin-top:8px;"><summary class="meta" style="cursor:pointer;">Live Git Diff ${e.diffStat ? '(' + escapeHtml(e.diffStat) + ')' : ''}</summary><div class="patch-box">${formatDiffPatchHtmlLocal(e.diffPatch)}</div></details>`
          : '';
        return `
          <section class="file-card" data-status="${escapeHtml(resState)}" style="padding:12px;">
            <header style="margin-bottom:8px;">
              <div>
                <strong>${escapeHtml(e.ruleId)} &middot; ${escapeHtml(e.location)}</strong>
                ${e.timestamp ? `<span class="meta" style="margin-left:8px;">${escapeHtml(e.timestamp)}</span>` : ''}
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                ${isVerified ? '<span class="badge status-resolved">VERIFIED</span>' : ''}
                <span class="badge status-${escapeHtml(resState)}">${escapeHtml(e.actor === 'ai-agent' ? 'AI Agent / Claude' : 'NEXUS Auto')} &middot; ${escapeHtml(String(resState).toUpperCase())}</span>
              </div>
            </header>
            <div><strong>Issue:</strong> ${escapeHtml(e.issue)}</div>
            ${e.summary ? `<div style="margin-top:6px;padding:8px 10px;border-radius:6px;background:rgba(74,222,128,0.08);border-left:3px solid #4ade80;"><strong>What AI Agent Did:</strong> ${escapeHtml(e.summary)}</div>` : ''}
            ${Array.isArray(e.filesChanged) && e.filesChanged.length ? `<div class="meta" style="margin-top:4px;">Files: ${escapeHtml(e.filesChanged.join(', '))} ${e.diffStat ? '&middot; ' + escapeHtml(e.diffStat) : ''}</div>` : ''}
            ${beforeAfterHtml}
            ${patchHtml}
            ${fbHtml ? `<div class="fb-list">${fbHtml}</div>` : ''}
            <div class="chat-row">
              <textarea id="msg-${escapeHtml(e.id)}" rows="2" placeholder="Not satisfied? Write feedback to send back to the AI agent & re-check... (Ctrl/Cmd+Enter)"></textarea>
              <button type="button" data-fix-id="${escapeHtml(e.id)}">Send to Agent &amp; Re-Check</button>
              ${!isVerified ? `<button type="button" class="verify-btn" data-verify-id="${escapeHtml(e.id)}">Approve &amp; Mark Verified</button>` : ''}
            </div>
          </section>`;
      }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
  <title>NEXUS Fix Review</title>
  <style>
    body { font-family: var(--vscode-font-family, sans-serif); padding: 16px; color: var(--vscode-editor-foreground, #eee); background: var(--vscode-editor-background, #1e1e1e); }
    .top-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(5, minmax(90px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .kpi { border: 1px solid var(--vscode-panel-border, #333); border-radius: 6px; padding: 8px 10px; background: var(--vscode-sideBar-background, #252526); }
    .kpi .lbl { font-size: 10px; text-transform: uppercase; opacity: 0.75; }
    .kpi .val { font-size: 18px; font-weight: 700; margin-top: 2px; }
    .filter-bar { display: flex; gap: 6px; margin-bottom: 12px; }
    .filter-btn { padding: 4px 10px; border-radius: 999px; border: 1px solid #444; background: transparent; color: inherit; font-size: 11px; cursor: pointer; }
    .filter-btn.active { border-color: #38bdf8; background: rgba(56, 189, 248, 0.18); color: #38bdf8; }
    .file-card { border: 1px solid var(--vscode-panel-border, #333); border-radius: 8px; margin-bottom: 14px; background: var(--vscode-sideBar-background, #252526); }
    .file-card header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #333; font-weight: 600; }
    .status-resolved { background: rgba(74, 222, 128, 0.18); color: #4ade80; }
    .status-still-detected { background: rgba(248, 113, 113, 0.18); color: #f87171; }
    .status-pending { background: rgba(251, 191, 36, 0.18); color: #fbbf24; }
    .meta { font-size: 11px; opacity: 0.8; }
    .diff-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .code-box { border: 1px solid #333; border-radius: 6px; padding: 8px; background: #141414; overflow-x: auto; }
    .code-hdr { font-size: 11px; font-weight: 600; margin-bottom: 4px; }
    .before-hdr { color: #f87171; }
    .after-hdr { color: #4ade80; }
    .code-box pre { margin: 0; font-size: 12px; white-space: pre-wrap; }
    .patch-box { margin-top: 6px; padding: 8px; border-radius: 6px; background: #141414; font-family: monospace; font-size: 11.5px; overflow-x: auto; }
    .diff-add { color: #4ade80; background: rgba(74, 222, 128, 0.08); }
    .diff-del { color: #f87171; background: rgba(248, 113, 113, 0.08); }
    .diff-hunk { color: #38bdf8; }
    .diff-ctx { opacity: 0.75; }
    .fb-list { margin-top: 8px; padding: 8px; border-radius: 6px; background: rgba(56, 189, 248, 0.08); font-size: 12px; }
    .chat-row { display: flex; gap: 8px; margin-top: 10px; align-items: flex-end; flex-wrap: wrap; }
    textarea { flex: 1; min-width: 240px; padding: 6px 8px; border-radius: 6px; background: var(--vscode-input-background, #1e1e1e); color: inherit; border: 1px solid #444; }
    button { padding: 8px 12px; border-radius: 6px; border: 1px solid #38bdf8; background: #0284c7; color: #fff; cursor: pointer; font-weight: 600; }
    button.secondary { background: transparent; color: #38bdf8; }
    button.verify-btn { border-color: #4ade80; background: rgba(74, 222, 128, 0.16); color: #4ade80; }
  </style>
</head>
<body>
  <div class="top-bar">
    <h1 style="margin:0;font-size:16px;">NEXUS Fix Review &amp; Agent Re-Check (${escapeHtml(path.basename(root || ''))})</h1>
    <button type="button" id="refreshBtn" class="secondary">Refresh Live Diff &amp; Re-Scan</button>
  </div>
  <div class="kpi-grid">
    <div class="kpi"><div class="lbl">Total Fixes</div><div class="val">${list.length}</div></div>
    <div class="kpi"><div class="lbl">Resolved</div><div class="val" style="color:#4ade80;">${resolvedCount}</div></div>
    <div class="kpi"><div class="lbl">Still Detected</div><div class="val" style="color:#f87171;">${stillCount}</div></div>
    <div class="kpi"><div class="lbl">Pending</div><div class="val" style="color:#fbbf24;">${pendingCount}</div></div>
    <div class="kpi"><div class="lbl">Verified</div><div class="val" style="color:#38bdf8;">${verifiedCount}</div></div>
  </div>
  <div class="filter-bar">
    <button type="button" class="filter-btn active" data-filter="all">All (${list.length})</button>
    <button type="button" class="filter-btn" data-filter="resolved">Resolved (${resolvedCount})</button>
    <button type="button" class="filter-btn" data-filter="still-detected">Still Detected (${stillCount})</button>
    <button type="button" class="filter-btn" data-filter="pending">Pending (${pendingCount})</button>
  </div>
  ${cards}
  <script>
    const vscode = acquireVsCodeApi();
    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
    document.querySelectorAll('.filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.getAttribute('data-filter');
        document.querySelectorAll('.file-card[data-status]').forEach((card) => {
          card.style.display = (target === 'all' || card.getAttribute('data-status') === target) ? '' : 'none';
        });
      });
    });
    document.querySelectorAll('button[data-fix-id]').forEach((btn) => {
      const fixId = btn.getAttribute('data-fix-id');
      const ta = document.getElementById('msg-' + fixId);
      const send = () => {
        const message = ta ? ta.value.trim() : '';
        if (!message) return;
        vscode.postMessage({ type: 'recheck', fixId, message });
      };
      btn.addEventListener('click', send);
      if (ta) ta.addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') send(); });
    });
    document.querySelectorAll('button[data-verify-id]').forEach((btn) => {
      btn.addEventListener('click', () => vscode.postMessage({ type: 'verify', fixId: btn.getAttribute('data-verify-id') }));
    });
  </script>
</body>
</html>`;
}

module.exports = { activate, deactivate, resolveCliPath, resolveNodeBin, renderPreviewDiffHtml, renderFixReviewHtml, syncFixHistoryLocal };
