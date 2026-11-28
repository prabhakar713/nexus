// Builds release/nexus-portable: a folder that runs on any machine that has Node.js 22.12+ and NOTHING else
// (no npm registry, no git clone, no build step). Meant for locked-down VDIs.
// It contains the built program, the knowledge base, production dependencies and launchers.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'release', 'nexus-portable');
const fail = (m) => { console.error('make-portable FAILED: ' + m); process.exit(1); };

if (!existsSync(path.join(root, 'dist', 'cli', 'index.js'))) fail('dist/ not found. Run "npm run build" first.');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const item of ['dist', 'data', 'docs', 'ops']) cpSync(path.join(root, item), path.join(out, item), { recursive: true });
for (const f of ['package.json', 'package-lock.json', 'README.md', 'AGENTS.md', 'CLAUDE.md']) cpSync(path.join(root, f), path.join(out, f));

// Production dependencies only; no install scripts are run.
const r = spawnSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: out, stdio: 'inherit', shell: process.platform === 'win32' });
if (r.status !== 0) fail('npm ci --omit=dev failed');

// Portability guard: a native binary would make the bundle OS-specific.
const natives = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (e.name.endsWith('.node')) natives.push(path.relative(out, p));
  }
})(path.join(out, 'node_modules'));
if (natives.length) fail('native binaries found, bundle would not be portable: ' + natives.join(', '));

writeFileSync(path.join(out, 'nexus.cmd'), [
  '@echo off',
  'rem Runs NEXUS. If node is not on PATH, set NEXUS_NODE to the full path of node.exe first.',
  'if defined NEXUS_NODE (',
  '  "%NEXUS_NODE%" "%~dp0dist\\cli\\index.js" %*',
  ') else (',
  '  node "%~dp0dist\\cli\\index.js" %*',
  ')',
  'exit /b %ERRORLEVEL%', ''].join('\r\n'));
writeFileSync(path.join(out, 'nexus.sh'), [
  '#!/usr/bin/env sh',
  '# Runs NEXUS. If node is not on PATH, set NEXUS_NODE to the full path of the node binary.',
  'DIR="$(cd "$(dirname "$0")" && pwd)"',
  'exec "${NEXUS_NODE:-node}" "$DIR/dist/cli/index.js" "$@"', ''].join('\n'), { mode: 0o755 });
writeFileSync(path.join(out, 'README-PORTABLE.txt'), [
  'NEXUS portable bundle',
  '',
  'Needs: Node.js 22.12 or newer. Nothing else. No npm registry access, no build.',
  'Windows:  nexus.cmd doctor        (PowerShell: .\\nexus.cmd doctor)',
  'Linux/macOS:  ./nexus.sh doctor',
  'If node is not on PATH: set NEXUS_NODE to the full path of node.exe (or node) first.',
  'Start with "doctor", then read docs/VDI-GUIDE.md and docs/OPERATOR-GUIDE.md.',
  'ops/ holds the Claude Code kit (runbooks, prompts, hooks). The test fixtures it mentions (test/fixtures-services) are NOT in this bundle.',
  ''].join('\r\n'));
const { buildManifest } = await import(pathToFileURL(path.join(root, 'dist', 'selftest', 'manifest.js')).href);
const manifest = buildManifest(out);
writeFileSync(path.join(out, 'MANIFEST.sha256'), manifest.text);
console.log('Portable bundle ready: ' + path.relative(process.cwd(), out));
