import { describe, expect, it } from 'vitest';
import { planReview } from '../src/review/planner.js';
import { parseGitReviewScope } from '../src/review/git-scope.js';

describe('Nexus review planner', () => {
  it('selects relevant specialists for source, payment, dependencies and deployment', () => {
    const plan = planReview(['src/payments/transfer.ts', 'package-lock.json', 'deploy/Dockerfile']);
    expect(plan.agents).toEqual(['correctness', 'security', 'migration', 'banking', 'dependencies', 'infrastructure']);
    expect(plan.reviewableCount).toBe(3);
    expect(plan.skippedCount).toBe(0);
    expect(plan.canWriteFiles).toBe(false);
    expect(plan.requiresHumanApproval).toBe(true);
  });
  it('normalizes Windows separators and deduplicates exact paths', () => {
    expect(planReview(['src\\events\\consumer.ts', 'src/events/consumer.ts']).reviewableCount).toBe(1);
    expect(planReview(['src\\events\\consumer.ts']).agents).toContain('events');
  });
  it('selects the test specialist for test changes', () => {
    expect(planReview(['test/payment.test.ts']).agents).toContain('tests');
  });
  it('NEGATIVE: never schedules secret files, traversal, absolute paths or generated content', () => {
    const plan = planReview(['.env.production', 'keys/sign.pem', '../outside.ts', '/root/file.ts', 'C:\\private\\a.ts', 'node_modules/pkg/x.js', 'dist/a.js']);
    expect(plan.agents).toEqual([]);
    expect(plan.reviewableCount).toBe(0);
    expect(plan.skippedCount).toBe(7);
    expect(plan.status).toBe('incomplete');
    expect(JSON.stringify(plan)).not.toContain('outside.ts');
  });
  it('NEGATIVE: empty or unsupported scope is never a completed review', () => {
    expect(planReview([]).status).toBe('nothing-to-review');
    expect(planReview(['README.md']).status).toBe('incomplete');
    expect(planReview(['src/a.ts', '.env']).status).toBe('incomplete');
  });
});

describe('PR raw tree metadata boundary', () => {
  const oid = 'a'.repeat(40);
  const regular = `:100644 100644 ${oid} ${oid} M`;
  it('counts excluded type changes and ambiguous names without forwarding them to specialist planning', () => {
    const raw = `${regular}\0src/a.ts\0:100644 120000 ${oid} ${oid} T\0link.ts\0${regular}\0bad\\name.ts\0`;
    expect(parseGitReviewScope(raw)).toEqual({ paths: ['src/a.ts'], counts: { total: 3, added: 0, modified: 2, deleted: 0, typeChanged: 1, excludedModes: 1, ambiguousPaths: 1 } });
  });
  it('NEGATIVE: truncated, malformed, duplicated or rename-scored metadata is refused', () => {
    for (const raw of [`${regular}\0src/a.ts`, `garbage\0src/a.ts\0`, `${regular}\0src/a.ts\0${regular}\0src/a.ts\0`, `:100644 100644 ${oid} ${oid} R100\0a.ts\0b.ts\0`]) {
      expect(() => parseGitReviewScope(raw)).toThrow(/Git review metadata/);
    }
  });
});
