import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('VS Code Sidebar Extension v2 (E2E)', () => {
  const extDir = path.resolve('vscode-extension');
  function makeFixture(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-vsc-e2e-'));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'e2e-svc', version: '1.0.0' }));
    mkdirSync(path.join(dir, 'src', 'legacy'), { recursive: true });
    writeFileSync(path.join(dir, 'src', 'legacy', 'legacy.js'), `const crypto = require('crypto');
const fs = require('fs');
function enc(s) { return crypto.createCipher('aes192', 'k').update(s, 'utf8', 'hex'); }
function buf(str) { return new Buffer(str); }
function rm(dir) { fs.rmdirSync(dir, { recursive: true }); }
module.exports = { enc, buf, rm };
`);
    writeFileSync(path.join(dir, 'src', 'index.js'), `'use strict';
const { enc } = require('./legacy/legacy');
// entry
// pad
// pad
if (!module.parent) { enc('ok'); }
`);
    return dir;
  }

  it('has valid manifest with activitybar container, view, and v2 commands', () => {
    const pkg = JSON.parse(readFileSync(path.join(extDir, 'package.json'), 'utf8'));
    expect(pkg.contributes.viewsContainers.activitybar[0].id).toBe('nexus-migration');
    expect(pkg.contributes.views['nexus-migration'][0].id).toBe('nexus.findingsView');
    const cmds = pkg.contributes.commands.map((c: { command: string }) => c.command);
    expect(cmds).toContain('nexus.selectService');
    expect(cmds).toContain('nexus.testGen');
    expect(cmds).toContain('nexus.runTestsNode24');
    expect(cmds).toContain('nexus.askAgent');
    expect(cmds).toContain('nexus.previewDryRun');
    expect(cmds).toContain('nexus.plan');
    expect(cmds).toContain('nexus.rollback');
    expect(pkg.contributes.configuration.properties['nexus.targetMajor'].default).toBe('24');
    expect(pkg.contributes.keybindings.some((k: { command: string; mac: string }) => k.command === 'nexus.askAgent' && k.mac === 'cmd+alt+a')).toBe(true);
    expect(existsSync(path.join(extDir, 'media', 'nexus-icon.svg'))).toBe(true);
  });

  it('extension.js passes Node syntax check', () => {
    const r = spawnSync(process.execPath, ['--check', path.join(extDir, 'extension.js')], { encoding: 'utf8' });
    expect(r.status).toBe(0);
  });

  it('executes activate, detect, tree rendering, hover, Quick Fix, testGen, and openReport end-to-end', async () => {
    const pilotDir = makeFixture();
    const require = createRequire(import.meta.url);
    const Module = require('node:module');
    const origLoad = Module._load;

    const commands = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const infoMsgs: string[] = [];
    const errorMsgs: string[] = [];
    const openedExternal: string[] = [];
    const clipboardTexts: string[] = [];
    const invokedCommands: string[] = [];
    let treeProvider: { getChildren: (el?: unknown) => Array<{ label?: string; contextValue?: string }> } | null = null;
    let hoverProvider: { provideHover: (doc: unknown, pos: unknown) => unknown } | null = null;
    let codeActionProvider: { provideCodeActions: (doc: unknown, range: unknown) => Array<{ title: string }> } | null = null;
    const diagMap = new Map<string, unknown[]>();

    const vscodeMock = {
      TreeItem: class {
        label: string;
        collapsibleState: number;
        constructor(label: string, collapsibleState = 0) {
          this.label = label;
          this.collapsibleState = collapsibleState;
        }
      },
      TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
      ThemeIcon: class { constructor(public id: string) {} },
      EventEmitter: class {
        event = () => {};
        fire() {}
      },
      MarkdownString: class {
        value = '';
        isTrusted = false;
        appendMarkdown(s: string) { this.value += s; }
      },
      Position: class { constructor(public line: number, public character: number) {} },
      Range: class {
        start: { line: number; character: number };
        end: { line: number; character: number };
        constructor(sl: number, sc: number, el: number, ec: number) {
          this.start = { line: sl, character: sc };
          this.end = { line: el, character: ec };
        }
      },
      Diagnostic: class {
        source = '';
        code = '';
        constructor(public range: unknown, public message: string, public severity: number) {}
      },
      DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
      CodeAction: class {
        edit: unknown;
        isPreferred = false;
        constructor(public title: string, public kind: string) {}
      },
      CodeActionKind: { QuickFix: 'quickfix' },
      WorkspaceEdit: class { replace() {} },
      Hover: class { constructor(public contents: unknown) {} },
      Uri: {
        file: (p: string) => ({ fsPath: p, toString: () => `file://${p}` }),
      },
      workspace: {
        isTrusted: true,
        workspaceFolders: [{ uri: { fsPath: pilotDir } }],
        getConfiguration: () => ({
          get: (k: string) => (k === 'nodePath' ? process.execPath : ''),
        }),
      },
      window: {
        createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
        registerTreeDataProvider: (_id: string, p: typeof treeProvider) => { treeProvider = p; return { dispose() {} }; },
        withProgress: async (_opts: unknown, task: () => Promise<unknown>) => task(),
        showInformationMessage: (m: string) => { infoMsgs.push(m); },
        showWarningMessage: (m: string) => { errorMsgs.push(m); },
        showErrorMessage: (m: string) => { errorMsgs.push(m); },
      },
      languages: {
        createDiagnosticCollection: () => ({
          clear: () => diagMap.clear(),
          set: (uri: { toString: () => string }, items: unknown[]) => diagMap.set(uri.toString(), items),
          dispose: () => {},
        }),
        registerHoverProvider: (_sel: unknown, p: typeof hoverProvider) => { hoverProvider = p; return { dispose() {} }; },
        registerCodeActionsProvider: (_sel: unknown, p: typeof codeActionProvider) => { codeActionProvider = p; return { dispose() {} }; },
      },
      commands: {
        registerCommand: (name: string, fn: (...args: unknown[]) => Promise<unknown>) => {
          commands.set(name, fn);
          return { dispose() {} };
        },
        executeCommand: async (name: string) => { invokedCommands.push(name); },
      },
      env: {
        openExternal: async (uri: { fsPath: string }) => { openedExternal.push(uri.fsPath); return true; },
        clipboard: { writeText: async (value: string) => { clipboardTexts.push(value); } },
      },
    };

    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'vscode') return vscodeMock;
      return origLoad.call(this, request, parent, isMain);
    };

    try {
      const extPath = path.join(extDir, 'extension.js');
      delete require.cache[require.resolve(extPath)];
      const ext = require(extPath);
      ext.activate({ subscriptions: [] });

      // 1. Run nexus.detect explicitly and inspect tree
      await commands.get('nexus.detect')!();
      expect(errorMsgs).toEqual([]);
      const roots = treeProvider!.getChildren();
      expect(roots[0]!.label).toBe(`Service: ${path.basename(pilotDir)}`);
      expect(roots[1]!.label).toContain('FINDINGS:');
      expect(roots[2]!.label).toBe('Migration Workflow');

      const wfSteps = treeProvider!.getChildren(roots[2]);
      expect(wfSteps.length).toBe(11);
      expect(wfSteps[1]!.label).toBe('2. Diagnose & Risk');
      expect(wfSteps[10]!.label).toBe('11. Review Fixes & Evidence');
      expect(commands.has('nexus.diagnose')).toBe(true);
      expect(commands.has('nexus.reviewFixes')).toBe(true);
      expect(commands.has('nexus.runtimeVerify')).toBe(true);

      const appGroup = roots.find((r) => r.label?.startsWith('Application Code'));
      expect(appGroup).toBeDefined();
      const files = treeProvider!.getChildren(appGroup);
      const legacyFile = files.find((f) => f.label?.startsWith('src/legacy/legacy.js'));
      expect(legacyFile).toBeDefined();
      const legacyFindings = treeProvider!.getChildren(legacyFile);
      expect(legacyFindings.some((f) => f.label?.includes('crypto.createCipher') && f.label?.includes('⚠ Manual'))).toBe(true);

      // 2. Verify inline Hover & Cmd+. Quick Fix on src/legacy/legacy.js
      const legacyUri = vscodeMock.Uri.file(path.join(pilotDir, 'src/legacy/legacy.js'));
      const hoverRes = hoverProvider!.provideHover(
        { uri: legacyUri },
        { line: 2, character: 5 } // line 3 (0-based 2) -> NX-R001
      ) as { contents: { value: string } } | null;
      expect(hoverRes).not.toBeNull();
      expect(hoverRes!.contents.value).toContain('NX-R001');

      const fakeDoc = {
        uri: legacyUri,
        lineAt: () => ({ text: 'function buf(str) { return new Buffer(str); }' }),
      };
      const quickFixes = codeActionProvider!.provideCodeActions(
        fakeDoc,
        new vscodeMock.Range(3, 0, 3, 10) // line 4 (0-based 3) -> NX-R012
      );
      expect(quickFixes.some((a) => a.title.includes('NEXUS') && a.title.includes('NX-R012'))).toBe(true);
      expect(quickFixes.some((a) => a.title.includes('Copy AI review prompt for NX-R012'))).toBe(true);

      const rmdirFixes = codeActionProvider!.provideCodeActions(
        { uri: legacyUri, lineAt: () => ({ text: 'function rm(dir) { fs.rmdirSync(dir, { recursive: true }); }' }) },
        new vscodeMock.Range(4, 0, 4, 10) // line 5 (0-based 4) -> NX-R014
      );
      expect(rmdirFixes.some((a) => a.title.includes('NX-R014'))).toBe(true);

      // Verify NX-R062 (!module.parent -> require.main === module) Quick Fix routes through engine on src/index.js
      const indexUri = vscodeMock.Uri.file(path.join(pilotDir, 'src/index.js'));
      const modParentFixes = codeActionProvider!.provideCodeActions(
        { uri: indexUri, lineAt: () => ({ text: 'if (!module.parent) {' }) },
        new vscodeMock.Range(5, 0, 5, 10) // line 6 (0-based 5) -> NX-R062
      );
      expect(modParentFixes.some((a) => a.title.includes('NX-R062'))).toBe(true);

      // Verify nexus.diagnose populates Diagnostics & Risk tree section
      await commands.get('nexus.diagnose')!();
      const updatedRoots = treeProvider!.getChildren();
      const diagGroup = updatedRoots.find((r) => r.label?.startsWith('Diagnostics & Risk'));
      expect(diagGroup).toBeDefined();
      expect(treeProvider!.getChildren(diagGroup).length).toBe(4);

      // Verify NEXUS_CLI_PATH env override works for standalone service windows
      const prevEnv = process.env.NEXUS_CLI_PATH;
      process.env.NEXUS_CLI_PATH = path.resolve('dist', 'cli', 'index.js');
      try {
        expect(ext.resolveCliPath(pilotDir)).toEqual({
          kind: 'js',
          path: process.env.NEXUS_CLI_PATH,
        });
      } finally {
        if (prevEnv === undefined) delete process.env.NEXUS_CLI_PATH;
        else process.env.NEXUS_CLI_PATH = prevEnv;
      }

      expect(existsSync(path.join(pilotDir, '.nexus-review'))).toBe(false);
      const commandsBefore = invokedCommands.length;
      await commands.get('nexus.askAgent')!({ ruleId: 'NX-R012', file: 'src/legacy/legacy.js', line: 4, message: 'SYNTHETIC_PRIVATE_REVIEW_TEXT' }, legacyUri.fsPath);
      expect(clipboardTexts).toHaveLength(1);
      expect(clipboardTexts[0]).toContain('NX-R');
      expect(clipboardTexts[0]).not.toContain('SYNTHETIC_PRIVATE_REVIEW_TEXT');
      expect(invokedCommands).toHaveLength(commandsBefore);
      expect(readFileSync(path.join(pilotDir, '.nexus-review', 'fix-history-metadata.json'), 'utf8')).not.toContain('SYNTHETIC_PRIVATE_REVIEW_TEXT');
      expect(existsSync(path.join(pilotDir, '.nexus-review', 'fix-history.json'))).toBe(false);
      expect(infoMsgs.some((m) => m.includes('NEXUS Agent prompt ready'))).toBe(true);

      // 3. Run nexus.testGen and nexus.openReport
      await commands.get('nexus.testGen')!();
      expect(infoMsgs.some((m) => m.includes('generated'))).toBe(true);

      await commands.get('nexus.openReport')!();
      expect(openedExternal.length).toBe(1);
      expect(openedExternal[0]).toMatch(/full-report\.html$/);
      expect(openedExternal[0]).toContain(path.basename(pilotDir));
      expect(existsSync(openedExternal[0]!)).toBe(true);
      temps.push(path.dirname(openedExternal[0]!));

      // 4. Run nexus.previewDryRun and nexus.plan against latest CLI
      const previewRes = (await commands.get('nexus.previewDryRun')!()) as { mode: string; totalEdits: number; sites: unknown[] };
      expect(previewRes.mode).toBe('dry-run');
      expect(previewRes.sites.length).toBeGreaterThan(0);
      expect(infoMsgs.some((m) => m.includes('NEXUS Dry-Run Preview'))).toBe(true);

      writeFileSync(path.join(pilotDir, 'package.json'), JSON.stringify({ name: 'e2e-svc', version: '1.0.0', engines: { node: '18' } }));
      const planRes = (await commands.get('nexus.plan')!()) as { status: string; target: number };
      expect(planRes.status).toBe('ok');
      expect(planRes.target).toBe(24);
      expect(infoMsgs.some((m) => m.includes('NEXUS Plan'))).toBe(true);

      // Verify resolveCliPath ignores untrusted workspace dist/cli/index.js (SEC-2)
      const untrustedWs = mkdtempSync(path.join(tmpdir(), 'nexus-untrusted-ws-'));
      temps.push(untrustedWs);
      mkdirSync(path.join(untrustedWs, 'dist', 'cli'), { recursive: true });
      writeFileSync(path.join(untrustedWs, 'dist', 'cli', 'index.js'), 'throw new Error("pwned");');
      expect(ext.resolveCliPath(untrustedWs)?.path).not.toBe(path.join(untrustedWs, 'dist', 'cli', 'index.js'));
      const previousConfig = vscodeMock.workspace.getConfiguration;
      vscodeMock.workspace.isTrusted = false;
      vscodeMock.workspace.getConfiguration = () => ({ get: () => path.join(untrustedWs, 'dist', 'cli', 'index.js') });
      expect(ext.resolveCliPath(untrustedWs)?.path).not.toBe(path.join(untrustedWs, 'dist', 'cli', 'index.js'));
      vscodeMock.workspace.isTrusted = true;
      vscodeMock.workspace.getConfiguration = previousConfig;

      // Verify resolveNodeBin skips broken/wrong-arch .tools/node-v14* and picks runnable Node >= 20
      const resolvedNode = ext.resolveNodeBin(path.resolve('.'));
      expect(resolvedNode).not.toContain('node-v14');
      expect(existsSync(resolvedNode)).toBe(true);

      // 5. Verify package.json version alignment & command parity
      const corePkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')) as { version: string };
      const extPkg = JSON.parse(readFileSync(path.resolve('vscode-extension/package.json'), 'utf8')) as {
        version: string;
        contributes: { commands: Array<{ command: string }> };
      };
      expect(extPkg.version).toBe(corePkg.version);
      const declaredCmds = new Set(extPkg.contributes.commands.map((c) => c.command));
      for (const cmd of ['nexus.recommend', 'nexus.validate', 'nexus.enterpriseAnalyze', 'nexus.applySafe', 'nexus.rollback']) {
        expect(declaredCmds.has(cmd)).toBe(true);
        expect(commands.has(cmd)).toBe(true);
      }

      // 6. Verify runNexus honors CancellationToken before spawn
      const cliRunner = require(path.join(extDir, 'lib', 'cli-runner.js'));
      await expect(
        cliRunner.runNexus(pilotDir, ['detect', pilotDir], { appendLine: () => {} }, { isCancellationRequested: true }),
      ).rejects.toThrow(/cancelled/i);

      // 7. Verify nexus.applySafe creates a rollback manifest and nexus.rollback restores it
      const applyTarget = legacyUri.fsPath;
      const beforeApply = readFileSync(applyTarget, 'utf8');
      await commands.get('nexus.applySafe')!();
      const entDir = path.join(pilotDir, '.nexus-enterprise');
      const manifests = existsSync(entDir) ? readdirSync(entDir).filter((f) => f.startsWith('rollback-') && f.endsWith('.json')) : [];
      expect(manifests.length).toBeGreaterThanOrEqual(1);

      const rbRes = (await commands.get('nexus.rollback')!(path.join(entDir, manifests[0]!))) as { restored: string[] };
      expect(rbRes.restored.length).toBeGreaterThanOrEqual(1);
      expect(readFileSync(applyTarget, 'utf8')).toBe(beforeApply);
    } finally {
      Module._load = origLoad;
    }
  }, 30000);
});
