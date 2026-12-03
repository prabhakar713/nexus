'use strict';

const vscode = require('vscode');
const { spawn, spawnSync } = require('node:child_process');
const { existsSync, readdirSync } = require('node:fs');
const path = require('node:path');

const EXT_DIR = path.resolve(__dirname, '..');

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

function workspaceTrusted() {
  return vscode.workspace.isTrusted !== false;
}

function resolveCliPath(_rootDir) {
  if (workspaceTrusted()) {
    const cfg = vscode.workspace.getConfiguration('nexus').get('cliPath');
    if (cfg && existsSync(cfg)) return { kind: 'js', path: cfg };
  }

  if (process.env.NEXUS_CLI_PATH && existsSync(process.env.NEXUS_CLI_PATH)) {
    return { kind: 'js', path: process.env.NEXUS_CLI_PATH };
  }

  const bundledCandidates = [
    path.resolve(EXT_DIR, '..', 'dist', 'cli', 'index.js'),
    path.resolve(EXT_DIR, 'bundled', 'dist', 'cli', 'index.js'),
    path.resolve(EXT_DIR, 'dist', 'cli', 'index.js'),
  ];
  for (const c of bundledCandidates) {
    if (existsSync(c)) return { kind: 'js', path: c };
  }

  const binNames = process.platform === 'win32'
    ? ['nexus.cmd', 'nexus.exe', 'nexus', 'enbd-nexus.cmd', 'enbd-nexus.exe', 'enbd-nexus']
    : ['nexus', 'enbd-nexus'];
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
  if (workspaceTrusted()) {
    const cfg = vscode.workspace.getConfiguration('nexus').get('nodePath');
    if (cfg && cfg !== 'node' && existsSync(cfg)) return cfg;
  }
  if (process.env.NEXUS_NODE_PATH && existsSync(process.env.NEXUS_NODE_PATH)) return process.env.NEXUS_NODE_PATH;

  const candidates = [];
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
  const onPath = findOnPath([nodeName]);
  if (onPath) candidates.push(onPath);

  const safeRoot = rootDir || EXT_DIR;
  const toolRoots = workspaceTrusted()
    ? [
        path.resolve(safeRoot, '..', '..', '.tools'),
        path.resolve(safeRoot, '..', '.tools'),
        path.resolve(safeRoot, '.tools'),
        path.resolve(EXT_DIR, '..', '..', '.tools'),
      ]
    : [path.resolve(EXT_DIR, '..', '..', '.tools')];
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
    if (major === null) continue;
    if (major >= 20) return bin;
    if (!fallbackRunnable) fallbackRunnable = bin;
  }
  return fallbackRunnable || cfg || 'node';
}

function runNexus(rootDir, args, log, token) {
  const cli = resolveCliPath(rootDir);
  if (!cli) {
    return Promise.reject(new Error('NEXUS CLI not found. Set nexus.cliPath in VS Code Settings, set NEXUS_CLI_PATH, or install nexus globally.'));
  }
  if (token && token.isCancellationRequested) {
    return Promise.reject(new Error('NEXUS command cancelled.'));
  }
  const isWinCmd = cli.kind === 'bin' && process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli.path);
  const cmd = isWinCmd ? (process.env.COMSPEC || 'cmd.exe') : (cli.kind === 'bin' ? cli.path : resolveNodeBin(rootDir));
  const cmdArgs = isWinCmd ? ['/d', '/s', '/c', cli.path, ...args] : (cli.kind === 'bin' ? args : [cli.path, ...args]);
  if (log) log.appendLine(`Running: ${cmd} ${cmdArgs.join(' ')}`);
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(cmd, cmdArgs, { shell: false });
    const cancelSub = token && typeof token.onCancellationRequested === 'function'
      ? token.onCancellationRequested(() => {
          if (settled) return;
          settled = true;
          try { child.kill('SIGTERM'); } catch { /* ignore */ }
          reject(new Error('NEXUS command cancelled.'));
        })
      : null;
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (c) => outChunks.push(c));
    child.stderr.on('data', (c) => errChunks.push(c));
    child.on('error', (err) => {
      if (cancelSub && typeof cancelSub.dispose === 'function') cancelSub.dispose();
      if (!settled) { settled = true; reject(err); }
    });
    child.on('close', (code) => {
      if (cancelSub && typeof cancelSub.dispose === 'function') cancelSub.dispose();
      if (settled) return;
      settled = true;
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

module.exports = { resolveCliPath, resolveNodeBin, runNexus };
