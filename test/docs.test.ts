import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// TASKS.md and ENTERPRISE-IMPROVEMENTS.md legitimately name files that do not exist yet.
const FUTURE = new Set(['docs/TASKS.md', 'docs/ENTERPRISE-IMPROVEMENTS.md']);
const docs = ['AGENTS.md', 'README.md', ...readdirSync(path.join(root, 'docs')).map((f) => 'docs/' + f), ...readdirSync(path.join(root, '.cursor/rules')).map((f) => '.cursor/rules/' + f)]
  .filter((f) => !FUTURE.has(f) && statSync(path.join(root, f)).isFile());

describe('documentation stays honest', () => {
  for (const doc of docs) {
    it(`${doc}: every referenced repository path exists`, () => {
      const text = readFileSync(path.join(root, doc), 'utf8');
      const missing: string[] = [];
      for (const m of text.matchAll(/`((?:src|docs|data|scripts|test|fixtures)\/[A-Za-z0-9_./-]+)`/g)) {
        const p = m[1].replace(/[.,;:]+$/, '');
        if (/[<*]/.test(p) || p.endsWith('/')) continue;
        if (!existsSync(path.join(root, p))) missing.push(p);
      }
      expect(missing, `${doc} mentions files that do not exist`).toEqual([]);
    });
  }
});
