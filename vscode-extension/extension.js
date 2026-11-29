'use strict';

const vscode = require('vscode');
const { spawn, spawnSync } = require('node:child_process');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
  'NX-R014', 'NX-R016', 'NX-R017', 'NX-R018', 'NX-R019', 'NX-R021', 'NX-R022', 'NX-R030',
  'NX-R031', 'NX-R032', 'NX-R034', 'NX-R058', 'NX-R060',
]);

const RULE_TITLES = {
  'NX-R001': 'crypto.createCipher',
  'NX-R002': 'tls.createSecurePair',
  'NX-R003': 'url.parse / url.resolve',
  'NX-R004': 'SlowBuffer',
  'NX-R006': 'process.assert',
  'NX-R007': 'util._extend',
  'NX-R008': 'util.log',
  'NX-R009': 'util.isArray',
  'NX-R010': 'import assert',
  'NX-R012': 'new Buffer()',
  'NX-R014': 'fs.rmdir(recursive)',
  'NX-R016': 'util.is* helper',
  'NX-R017': 'Dirent.path',
  'NX-R022': 'fs.F_OK / R_OK',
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

function findOnPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function resolveCliPath(rootDir) {
  // 1. Explicit VS Code User/Workspace setting
  const cfg = vscode.workspace.getConfiguration('nexus').get('cliPath');
  if (cfg && existsSync(cfg)) return { kind: 'js', path: cfg };

  // 2. Environment variable override
  if (process.env.NEXUS_CLI_PATH && existsSync(process.env.NEXUS_CLI_PATH)) {
    return { kind: 'js', path: process.env.NEXUS_CLI_PATH };
  }

  // 3. Local workspace / node_modules candidates first, then bundled inside extension (.vsix standalone)
  const roots = [rootDir, ...(vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath)].filter(Boolean);
  const candidates = [];
  for (const r of roots) {
    candidates.push(
      path.join(r, 'dist', 'cli', 'index.js'),
      path.join(r, 'nexus', 'dist', 'cli', 'index.js'),
      path.join(r, 'node_modules', 'enbd-nexus', 'dist', 'cli', 'index.js'),
      path.join(r, 'node_modules', 'nexus', 'dist', 'cli', 'index.js'),
      path.resolve(r, '..', 'nexus', 'dist', 'cli', 'index.js'),
      path.resolve(r, '..', '..', 'nexus', 'dist', 'cli', 'index.js'),
    );
  }
  candidates.push(
    path.resolve(__dirname, '..', 'dist', 'cli', 'index.js'),
    path.resolve(__dirname, 'dist', 'cli', 'index.js'),
    path.resolve(__dirname, 'bundled', 'dist', 'cli', 'index.js'),
  );
  for (const c of candidates) {
    if (existsSync(c)) return { kind: 'js', path: c };
  }

  // 4. Local or global `nexus` / `enbd-nexus` binary on PATH
  const binNames = process.platform === 'win32'
    ? ['nexus.cmd', 'nexus.exe', 'nexus', 'enbd-nexus.cmd', 'enbd-nexus.exe', 'enbd-nexus']
    : ['nexus', 'enbd-nexus'];
  for (const r of roots) {
    for (const name of binNames) {
      const localBin = path.join(r, 'node_modules', '.bin', name);
      if (existsSync(localBin)) return { kind: 'bin', path: localBin };
    }
  }
  const globalBin = findOnPath(binNames) || ['/opt/homebrew/bin/nexus', '/usr/local/bin/nexus'].find((p) => existsSync(p));
  if (globalBin) return { kind: 'bin', path: globalBin };

  return null;
}

function probeNodeMajor(bin) {
  try {
    const r = spawnSync(bin, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 3000 });
    if (r.error || r.status !== 0) return null;
    const major = Number(String(r.stdout || '').trim().split('.')[0]);
    return Number.isFinite(major) ? major : null;
  } catch {
    return null;
  }
}

function parseNodeDirVersion(name) {
  const m = /^node-v?(\d+)\.(\d+)\.(\d+)/.exec(name);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function resolveNodeBin(rootDir) {
  const cfg = vscode.workspace.getConfiguration('nexus').get('nodePath');
  if (cfg && cfg !== 'node' && existsSync(cfg)) return cfg;
  if (process.env.NEXUS_NODE_PATH && existsSync(process.env.NEXUS_NODE_PATH)) return process.env.NEXUS_NODE_PATH;

  const candidates = [];
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
  const onPath = findOnPath([nodeName]);
  if (onPath) candidates.push(onPath);

  const safeRoot = rootDir || __dirname;
  const toolRoots = [
    path.resolve(safeRoot, '..', '..', '.tools'),
    path.resolve(safeRoot, '..', '.tools'),
    path.resolve(safeRoot, '.tools'),
    path.resolve(__dirname, '..', '..', '.tools'),
  ];
  for (const toolsDir of toolRoots) {
    if (!existsSync(toolsDir)) continue;
    try {
      const entries = readdirSync(toolsDir)
        .filter((e) => e.startsWith('node-'))
        .sort((a, b) => {
          const archMatchA = a.includes(process.arch) ? 1 : 0;
          const archMatchB = b.includes(process.arch) ? 1 : 0;
          if (archMatchA !== archMatchB) return archMatchB - archMatchA;
          const va = parseNodeDirVersion(a);
          const vb = parseNodeDirVersion(b);
          return vb[0] - va[0] || vb[1] - va[1] || vb[2] - va[2];
        });
      for (const entry of entries) {
        const bin = process.platform === 'win32'
          ? path.join(toolsDir, entry, 'node.exe')
          : path.join(toolsDir, entry, 'bin', 'node');
        if (existsSync(bin)) candidates.push(bin);
      }
    } catch {
      // Ignore unreadable .tools directory.
    }
  }
  for (const c of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    if (existsSync(c)) candidates.push(c);
  }

  let fallbackRunnable = null;
  for (const bin of [...new Set(candidates)]) {
    const major = probeNodeMajor(bin);
    if (major === null) continue; // skips wrong-arch (-86 / EBADARCH) or broken binaries
    if (major >= 20) return bin;
    if (!fallbackRunnable) fallbackRunnable = bin;
  }
  return fallbackRunnable || cfg || 'node';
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
  return val === '20' || val === '22' || val === '24' ? val : '24';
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

function runNexus(rootDir, args, log) {
  const cli = resolveCliPath(rootDir);
  if (!cli) {
    return Promise.reject(new Error('NEXUS CLI not found. Set nexus.cliPath in VS Code Settings, set NEXUS_CLI_PATH, or install nexus globally.'));
  }
  const cmd = cli.kind === 'bin' ? cli.path : resolveNodeBin(rootDir);
  const cmdArgs = cli.kind === 'bin' ? args : [cli.path, ...args];
  if (log) log.appendLine(`Running: ${cmd} ${cmdArgs.join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { shell: cli.kind === 'bin' && process.platform === 'win32' });
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8');
      if (log && stderr) log.appendLine(`stderr: ${stderr}`);
      if (code !== 0 && code !== 1 && code !== 2) {
        reject(new Error(stderr || `NEXUS exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(stderr || stdout || `NEXUS exited with code ${code} and returned non-JSON output`));
      }
    });
  });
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
  let activeRoot = resolveDefaultRoot(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);

  context.subscriptions.push(log, diagnostics);
  context.subscriptions.push(vscode.window.registerTreeDataProvider('nexus.findingsView', provider));

  const getRoot = () => activeRoot || resolveDefaultRoot(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);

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

  // Cmd+. Quick Fixes (Auto + AI Agent handoff)
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, {
      provideCodeActions(document, range) {
        const items = (findingsByFile.get(document.uri.toString()) || [])
          .filter((f) => f.line - 1 >= range.start.line && f.line - 1 <= range.end.line);
        if (items.length === 0) return [];
        const actions = [];
        const lineText = document.lineAt(range.start.line).text;

        for (const f of items) {
          if (f.ruleId === 'NX-R012') {
            const m = /new\s+Buffer\(([^)]+)\)/.exec(lineText);
            if (m) {
              const arg = m[1].trim();
              const isNum = /^\d+$/.test(arg);
              const replacement = isNum ? `Buffer.alloc(${arg})` : `Buffer.from(${arg})`;
              const act = new vscode.CodeAction(`NEXUS Auto: Replace with ${replacement}`, vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              act.isPreferred = true;
              actions.push(act);
            }
          }
          if (f.ruleId === 'NX-R016') {
            const m = /util\.isError\(([^)]+)\)/.exec(lineText);
            if (m) {
              const replacement = `(${m[1].trim()} instanceof Error)`;
              const act = new vscode.CodeAction(`NEXUS Auto: Replace with ${replacement}`, vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              actions.push(act);
            }
          }
          if (f.ruleId === 'NX-R014') {
            const m = /fs\.(rmdirSync|rmdir)\(([^)]+)\)/.exec(lineText);
            if (m) {
              const targetFn = m[1] === 'rmdirSync' ? 'fs.rmSync' : 'fs.rm';
              const replacement = `${targetFn}(${m[2].replace(/recursive\s*:\s*true/, 'recursive: true, force: true')})`;
              const act = new vscode.CodeAction(`NEXUS Auto: Replace with ${targetFn} ({ recursive: true, force: true })`, vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              actions.push(act);
            }
          }
          if (f.ruleId === 'NX-R060') {
            const m = /fs\.exists\(([^,]+),\s*([^)]+)\)/.exec(lineText);
            if (m) {
              const replacement = `fs.access(${m[1].trim()}, (err) => (${m[2].trim()})(!err))`;
              const act = new vscode.CodeAction('NEXUS Auto: Replace fs.exists with fs.access', vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              actions.push(act);
            }
          }
          if (f.ruleId === 'NX-R019') {
            const m = /(\w+)\.bytesRead\b/.exec(lineText);
            if (m) {
              const replacement = `${m[1]}.bytesWritten`;
              const act = new vscode.CodeAction(`NEXUS Auto: Replace with ${replacement}`, vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              actions.push(act);
            }
          }
          if (f.ruleId === 'NX-R062') {
            const neg = /!module\.parent\b/.exec(lineText);
            const pos = !neg && /\bmodule\.parent\b/.exec(lineText);
            const m = neg || pos;
            if (m) {
              const replacement = neg ? 'require.main === module' : 'require.main !== module';
              const act = new vscode.CodeAction(`NEXUS Auto: Replace with ${replacement}`, vscode.CodeActionKind.QuickFix);
              act.edit = new vscode.WorkspaceEdit();
              act.edit.replace(document.uri, new vscode.Range(range.start.line, m.index, range.start.line, m.index + m[0].length), replacement);
              act.isPreferred = true;
              actions.push(act);
            }
          }
          if (isAutoFixable(f) && actions.length === 0) {
            const runAct = new vscode.CodeAction(`NEXUS Auto: Apply SAFE Rewrites (${f.ruleId})`, vscode.CodeActionKind.QuickFix);
            runAct.command = { command: 'nexus.applySafe', title: 'Apply SAFE Rewrites' };
            actions.push(runAct);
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
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
      const ed = await vscode.window.showTextDocument(doc);
      const pos = new vscode.Position(Math.max(0, line - 1), 0);
      ed.selection = new vscode.Selection(pos, pos);
      ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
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
            previewReport = await runNexus(root, ['preview', root, '--to', String(getTargetMajor())], log);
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
        vscode.window.showInformationMessage(
          `NEXUS Plan (${res.status}): Node ${res.current ?? '?'} -> ${res.target} | Rungs: ${(res.rungs || []).length}`,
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
      if (!manifestPath && typeof vscode.window.showInputBox === 'function') {
        manifestPath = await vscode.window.showInputBox({
          prompt: 'Enter path to NEXUS rollback manifest JSON file',
          placeHolder: path.join(root, '.nexus-enterprise', 'rollback-mig-....json'),
        });
      }
      if (!manifestPath) return;
      try {
        const res = await runNexus(root, ['rollback', '--manifest', manifestPath, '--json'], log);
        vscode.window.showInformationMessage(
          `NEXUS Rollback: restored ${res.restored.length} file(s), skipped ${res.skippedDeveloperModified.length} developer-modified file(s).`,
        );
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
      const args = ['run', root, '--type-aware', '--write'];
      for (const r of SAFE_RECIPES) args.push('--recipe', r);
      try {
        const res = await runNexus(root, args, log);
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
      const outDir = path.join(os.tmpdir(), 'nexus-vscode-report');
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
        const oneLinePrompt = prompt.replace(/[\r\n\0]+/g, ' ').trim();
        const quotedPrompt = process.platform === 'win32'
          ? `"${oneLinePrompt.replace(/"/g, '\\"')}"`
          : `'${oneLinePrompt.replace(/'/g, "'\\''")}'`;
        const term = vscode.window.createTerminal({ name: `NEXUS + Claude (${path.basename(root)})`, cwd: root });
        term.show();
        term.sendText(`claude ${quotedPrompt}`);
      }
      vscode.window.showInformationMessage(`NEXUS Agent prompt ready (${aiTarget}) for ${targetFile}:${line}`);
    })
  );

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

  void refreshDetect();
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

module.exports = { activate, deactivate, resolveCliPath, resolveNodeBin, renderPreviewDiffHtml };
