#!/usr/bin/env node
/**
 * Copies built dist/ and data/ into vscode-extension/bundled/ so the extension
 * works standalone in any VS Code window without needing a sibling nexus/ checkout.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const corePkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const extPkg = JSON.parse(readFileSync(path.join(root, 'vscode-extension', 'package.json'), 'utf8'));
if (corePkg.version !== extPkg.version) {
  console.error(`Version mismatch: nexus=${corePkg.version}, vscode-extension=${extPkg.version}`);
  process.exit(1);
}
const distDir = path.join(root, 'dist');
const dataDir = path.join(root, 'data');
const outDir = path.join(root, 'vscode-extension', 'bundled');

if (!existsSync(path.join(distDir, 'cli', 'index.js'))) {
  console.error('Missing dist/cli/index.js — run `npm run build` first.');
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(distDir, path.join(outDir, 'dist'), { recursive: true });
cpSync(dataDir, path.join(outDir, 'data'), { recursive: true });
console.log(`Bundled NEXUS CLI + data into ${outDir}`);
