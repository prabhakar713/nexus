/**
 * Zero-dependency TypeScript/JavaScript code hygiene check for Phase 2.
 * Fails on `@ts-ignore` / `@ts-nocheck` or new `as any` casts exceeding the baseline budget.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SRC_DIR = path.resolve(process.cwd(), 'src');
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry.endsWith('.ts')) files.push(full);
  }
}

walk(SRC_DIR);

const violations = [];
let asAnyCount = 0;

for (const file of files) {
  const rel = path.relative(process.cwd(), file);
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/@ts-(ignore|nocheck)\b/.test(line)) {
      violations.push(`${rel}:${i + 1}: forbidden @ts-ignore / @ts-nocheck`);
    }
    const matches = line.match(/\bas\s+any\b/g);
    if (matches) asAnyCount += matches.length;
  }
}

const MAX_AS_ANY_BUDGET = 25;
if (asAnyCount > MAX_AS_ANY_BUDGET) {
  violations.push(`as-any budget exceeded: ${asAnyCount} > ${MAX_AS_ANY_BUDGET}`);
}

if (violations.length > 0) {
  console.error('LINT HYGIENE FAILED:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}

console.log(`LINT HYGIENE PASSED (${files.length} files checked, as-any=${asAnyCount}/${MAX_AS_ANY_BUDGET}).`);
