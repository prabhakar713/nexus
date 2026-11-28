/** The migration target is assigned once. Other modules import it. Other targets stay unsupported. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyseLockfile, COMPAT_TARGET } from '../src/commands/deps.js';
import { TARGET_MAJOR } from '../src/core/target.js';
import { planMigration, SUPPORTED_SOURCE_MAJORS } from '../src/kb/index.js';
import { makeDir } from './helpers.js';

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : e.name.endsWith('.ts') ? [p] : [];
  });
}

/** A constant set to 24, or an object field `target: 24`. Comparisons such as `>= 24` and the path budget 240 are not this. */
const ASSIGNED = /(?:export\s+)?(?:const|let)\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*24\b/;
const FIELD = /\btarget\s*:\s*24\b/;

describe('one target major', () => {
  it('assigns 24 to a constant only in src/core/target.ts', () => {
    const root = path.resolve(import.meta.dirname, '../src');
    const hits: string[] = [];
    for (const file of tsFiles(root)) {
      if (file.endsWith(`${path.sep}core${path.sep}target.ts`)) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (ASSIGNED.test(line) || FIELD.test(line)) hits.push(`${path.relative(root, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
    expect(TARGET_MAJOR).toBe(24);
  });

  it('plan from 18 to 22 is not supported, and the note still names the one target', () => {
    const refused = planMigration(18, 22);
    expect(refused.upgrade.supported).toBe(false);
    expect(refused.upgrade.note).toBe(`Supported upgrades are from Node ${SUPPORTED_SOURCE_MAJORS.join(', ')} to Node ${TARGET_MAJOR}.`);
    expect(planMigration(18, TARGET_MAJOR).upgrade.supported).toBe(true);
  });

  it('deps for target 22 is not evaluated, with the same reason', () => {
    const dir = makeDir({ 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }) });
    const r = analyseLockfile(dir, 22);
    expect(r.compat.evaluated).toBe(false);
    expect(r.compat.reason).toBe(`the dependency database describes Node ${COMPAT_TARGET} only; the target is 22`);
    expect(COMPAT_TARGET).toBe(TARGET_MAJOR);
  });
});
