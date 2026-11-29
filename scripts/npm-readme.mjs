/**
 * Strip raw ```mermaid blocks when packing/publishing for npmjs.com (which does not render Mermaid),
 * replacing them with clean ASCII flow diagrams, then restore README.md on postpack.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const readmePath = path.join(root, 'README.md');
const backupPath = path.join(root, '.README.npm.bak');
const mode = process.argv[2];

const FLOW_1_ASCII = [
  '```text',
  '[Developer / CI: VS Code · CLI · MCP]',
  '   │',
  '   ▼',
  '[scan, inventory & detect] ──▶ [diagnose & plan (KB + deps + risk)] ──▶ [test-gen / baseline]',
  '                                                                                  │',
  '   ┌──────────────────────────────────────────────────────────────────────────────┘',
  '   ▼',
  '[run --type-aware (dry-run -> SAFE writes)] ──▶ [runtime-verify & validate (rollback on failure)] ──▶ [HTML/JSON/MD reports outside repo]',
  '```',
].join('\n');

const FLOW_2_ASCII = [
  '```text',
  '[Node 14] ──▶ [Node 16] ──▶ [Node 18] ──▶ [Node 20] ──▶ [Node 22] ──▶ [Node 24 LTS]',
  '```',
].join('\n');

if (mode === 'prepare') {
  const original = readFileSync(readmePath, 'utf8');
  writeFileSync(backupPath, original, 'utf8');
  let idx = 0;
  const updated = original.replace(/```mermaid[\s\S]*?```/g, () => {
    idx++;
    return idx === 1 ? FLOW_1_ASCII : FLOW_2_ASCII;
  });
  writeFileSync(readmePath, updated, 'utf8');
} else if (mode === 'restore') {
  if (existsSync(backupPath)) {
    writeFileSync(readmePath, readFileSync(backupPath, 'utf8'), 'utf8');
    rmSync(backupPath, { force: true });
  }
}
