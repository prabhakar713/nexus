import { describe, it, expect } from 'vitest';
import { Node, SyntaxKind } from 'ts-morph';
import { newAnalysisProject } from '../src/core/project.js';
import { and, capture, not, or, pattern } from '../src/declarative/pattern.js';
import { findFocusedTests } from '../src/detect/focused-tests.js';

describe('Phase 7: rewrite-templating pattern engine & rewrite-testing-frameworks guard', () => {
  it('T75: matches structural AST patterns with capture constraints and repeated-capture equality', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/p.ts',
      [
        'const a = util.isArray(items);',
        'const b = util.isArray("lit");',
        'const c = same(x, x);',
        'const d = same(x, y);',
      ].join('\n'),
      { overwrite: true },
    );

    const argId = capture('arg', and(
      (n) => Node.isIdentifier(n),
      not((n) => n.getText() === 'forbidden'),
    ));
    const utilPat = pattern`util.isArray(${argId})`;

    const calls = sf.getDescendantsOfKind(SyntaxKind.CallExpression);
    const m0 = utilPat.match(calls[0]!);
    expect(m0).not.toBeNull();
    expect(m0!.arg!.getText()).toBe('items');
    expect(utilPat.render(m0!, 'Array.isArray(${arg})')).toBe('Array.isArray(items)');

    // String literal fails Node.isIdentifier constraint
    expect(utilPat.match(calls[1]!)).toBeNull();

    // Repeated capture must bind identical text
    const v = capture('v', or((n) => Node.isIdentifier(n), (n) => Node.isNumericLiteral(n)));
    const samePat = pattern`same(${v}, ${v})`;
    expect(samePat.match(calls[2]!)).not.toBeNull();
    expect(samePat.match(calls[3]!)).toBeNull();
  });

  it('T76: detects focused tests (.only, fdescribe, fit) and leaves normal tests alone', () => {
    const project = newAnalysisProject();
    const sf = project.createSourceFile(
      '/src/suite.test.ts',
      [
        'describe.only("a", () => {});',
        'it.only("b", () => {});',
        'test.only("c", () => {});',
        'fdescribe("d", () => {});',
        'fit("e", () => {});',
        'it("normal", () => {});',
        'obj.only("unrelated");',
      ].join('\n'),
      { overwrite: true },
    );

    const hits = findFocusedTests(sf);
    expect(hits).toHaveLength(5);
    expect(hits.every((h) => h.confidence === 'REVIEW' && h.reason === 'focused-test-only')).toBe(true);
  });
});
