import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  executeValidatedFixWorkflow,
  generateKafkaPartitionerProposal,
  generateTsconfigNodeNextProposal,
} from '../src/healing/fix-workflow.js';
import { attemptSafeRepair } from '../src/healing/auto-repair.js';
import { runFix } from '../src/commands/fix.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 4 Stage 3: Automated Fix Generation & 10-Step Validation Workflow', () => {
  it('enforces approval gate, validates passing fixes, and auto-rolls back failing fixes', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p4-fixwf-')));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p4-fixwf', version: '1.0.0' }));
    const fileRel = 'src/kafka.js';
    const original = "const { Partitioners } = require('kafkajs');\nconst p = Partitioners.LegacyPartitioner;\n";
    writeFileSync(path.join(dir, fileRel), original);

    const proposal = generateKafkaPartitionerProposal(fileRel, original);
    expect(proposal).not.toBeNull();
    expect(proposal!.automationClass).toBe('automatic-with-approval');

    // 1. Unapproved write is blocked
    const unapproved = await executeValidatedFixWorkflow(dir, proposal!, { approved: false });
    expect(unapproved.status).toBe('approval-required');
    expect(readFileSync(path.join(dir, fileRel), 'utf8')).toBe(original);

    // 2. Approved write that fails verification auto-rolls back to original
    const rolledBack = await executeValidatedFixWorkflow(dir, proposal!, {
      approved: true,
      verifyResolved: async () => ({ resolved: false, newIssues: 1, detail: 'Simulated regression' }),
    });
    expect(rolledBack.status).toBe('rolled-back');
    expect(rolledBack.validationPassed).toBe(false);
    expect(readFileSync(path.join(dir, fileRel), 'utf8')).toBe(original);

    // 3. Approved write that passes verification succeeds
    const passed = await executeValidatedFixWorkflow(dir, proposal!, {
      approved: true,
      verifyResolved: async () => ({ resolved: true, newIssues: 0 }),
    });
    expect(passed.status).toBe('validated');
    expect(passed.validationPassed).toBe(true);
    expect(readFileSync(path.join(dir, fileRel), 'utf8')).toContain('DefaultPartitioner');
  });

  it('preserves shebang and use-strict headers in attemptSafeRepair and skips shadowed Buffer in runFix', async () => {
    const src = "#!/usr/bin/env node\n'use strict';\nprocess.assert(1 === 1);\n";
    const repaired = attemptSafeRepair('cli.js', src, 'process-assert-no-binding');
    expect(repaired.repaired).toBe(true);
    expect(repaired.text.startsWith('#!/usr/bin/env node\n\'use strict\';\nconst assert = require(\'node:assert\');')).toBe(true);

    const tsProp = generateTsconfigNodeNextProposal('tsconfig.json', JSON.stringify({ compilerOptions: { moduleResolution: 'node' } }));
    expect(tsProp).not.toBeNull();
    expect(tsProp!.proposedCode).toContain('"NodeNext"');

    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p4-shadow-')));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'shadow-test', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'src', 'custom.js'),
      "class Buffer { constructor(x) { this.x = x; } }\nconst b = new Buffer('abc');\n",
    );
    const fixRes = await runFix(dir);
    expect(fixRes.candidates.some((c) => c.kind === 'buffer-ctor')).toBe(false);
  });
});
