/**
 * Zero-dependency documentation verification script:
 * 1. Verifies required onboarding & root docs exist.
 * 2. Verifies internal relative Markdown links resolve on disk.
 * 3. Verifies documented `npm run <script>` names exist in package.json.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scripts = new Set(Object.keys(pkg.scripts ?? {}));

const requiredFiles = [
  'README.md',
  'CLAUDE.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  '.env.example',
  'docs/index.md',
  'docs/getting-started/quick-start.md',
  'docs/getting-started/installation.md',
  'docs/getting-started/first-migration.md',
  'docs/architecture/overview.md',
  'docs/architecture/repository-structure.md',
  'docs/guides/cli.md',
  'docs/guides/configuration.md',
  'docs/guides/troubleshooting.md',
  'docs/development/setup.md',
  'docs/development/testing.md',
  'docs/development/contributing.md',
  'docs/audit/DOCUMENTATION_INVENTORY.md',
  'docs/audit/DOCUMENTATION_GAP_ANALYSIS.md',
  'docs/audit/DOCUMENTATION_AUDIT_REPORT.md',
];

const errors = [];
for (const rel of requiredFiles) {
  if (!existsSync(path.join(ROOT, rel))) {
    errors.push(`Missing required documentation file: ${rel}`);
  }
}

const mdFiles = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
];

function walkDocs(dirRel) {
  const abs = path.join(ROOT, dirRel);
  if (!existsSync(abs)) return;
  for (const entry of readdirSync(abs)) {
    const rel = path.join(dirRel, entry);
    const full = path.join(ROOT, rel);
    if (statSync(full).isDirectory()) {
      walkDocs(rel);
    } else if (entry.endsWith('.md')) {
      mdFiles.push(rel);
    }
  }
}

for (const sub of ['docs/getting-started', 'docs/architecture', 'docs/guides', 'docs/development', 'docs/audit', 'docs/extension', 'docs/integration']) {
  walkDocs(sub);
}
mdFiles.push('docs/index.md');

const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
const npmRunRe = /\bnpm run ([a-zA-Z0-9:_-]+)/g;

for (const relFile of mdFiles) {
  const absFile = path.join(ROOT, relFile);
  if (!existsSync(absFile)) continue;
  const content = readFileSync(absFile, 'utf8');

  let m;
  while ((m = linkRe.exec(content)) !== null) {
    const rawTarget = m[1].trim();
    if (
      !rawTarget ||
      rawTarget.startsWith('http://') ||
      rawTarget.startsWith('https://') ||
      rawTarget.startsWith('#') ||
      rawTarget.startsWith('mailto:')
    ) {
      continue;
    }
    const cleanTarget = rawTarget.split('#')[0].split('?')[0];
    if (!cleanTarget) continue;
    const resolved = path.resolve(path.dirname(absFile), cleanTarget);
    if (!existsSync(resolved)) {
      errors.push(`${relFile}: broken link -> ${rawTarget}`);
    }
  }

  let s;
  while ((s = npmRunRe.exec(content)) !== null) {
    const scriptName = s[1];
    if (!scripts.has(scriptName)) {
      errors.push(`${relFile}: references unknown npm script "npm run ${scriptName}"`);
    }
  }
}

if (errors.length > 0) {
  console.error('DOCS VERIFICATION FAILED:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

// Verify all 24 editable Mermaid diagrams in docs/architecture/diagrams/
const diagDir = path.join(ROOT, 'docs/architecture/diagrams');
if (existsSync(diagDir)) {
  const validHeaders = /^(flowchart|graph|sequenceDiagram|stateDiagram-v2|stateDiagram|classDiagram|erDiagram)\b/;
  const mmdFiles = readdirSync(diagDir).filter((f) => f.endsWith('.mmd')).sort();
  if (mmdFiles.length < 24) {
    errors.push(`Expected at least 24 Mermaid diagrams in docs/architecture/diagrams/, found ${mmdFiles.length}`);
  }
  for (const mmd of mmdFiles) {
    const firstLine = readFileSync(path.join(diagDir, mmd), 'utf8').trim().split(/\r?\n/)[0] ?? '';
    if (!validHeaders.test(firstLine)) {
      errors.push(`docs/architecture/diagrams/${mmd}: invalid Mermaid header "${firstLine}"`);
    }
  }
  if (errors.length > 0) {
    console.error('DOCS VERIFICATION FAILED:\n' + errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
}

console.log(`DOCS VERIFICATION PASSED (${mdFiles.length} Markdown files checked, 0 broken links).`);
