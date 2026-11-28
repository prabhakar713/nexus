import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site, type TextEdit } from '../../core/edit.js';
import { declarationsOf, staticString } from '../../core/binding.js';
import { isGlobalIdentifier, hasEsmSyntax, importInsertion, review } from './common.js';
import { norm, resolveExpression } from '../bind.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.process-assert (T37, DEP0100, removed in Node 23): process.assert(x, msg) -> assert(x, msg), with an import of node:assert added when the file has none.
 * Proposed only when the message argument is present (the thrown message is then the same text). Without a message the default message differs: REVIEW, no proposal.
 * Always REVIEW (nothing is written by `nexus run`); `nexus suggest --accept` applies the proposal. A file that declares its own `assert` gets no proposal.
 */
function isProcess(obj: Node): boolean {
  if (isGlobalIdentifier(obj, 'process')) return true;
  const r = resolveExpression(obj);
  return r.kind === 'module' && r.ref.module === 'process' && r.ref.imported === null;
}

const NOTE = 'process.assert was removed in Node 23. The proposal calls node:assert with the same value and message; an import is added when the file has none. Check that nothing relied on the removed process.assert.';

/** The local name of an existing default import or require of node:assert, 'none' when there is no declaration of `assert`, or 'taken' when the name is used by something else. */
function assertBinding(sf: SourceFile): { kind: 'existing' } | { kind: 'none' } | { kind: 'taken' } {
  const decls = new Set<Node>();
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== 'assert') continue;
    for (const d of declarationsOf(id)) decls.add(d);
  }
  if (decls.size === 0) return { kind: 'none' };
  if (decls.size > 1) return { kind: 'taken' };
  const d = [...decls][0]!;
  if (Node.isImportClause(d)) {
    const imp = d.getParent();
    if (Node.isImportDeclaration(imp) && norm(imp.getModuleSpecifierValue()) === 'assert' && imp.getDefaultImport()?.getText() === 'assert') return { kind: 'existing' };
  }
  if (Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode()) && d.getParent()?.getParent()?.getParent() === sf) {
    const init = d.getInitializer();
    if (init && Node.isCallExpression(init) && init.getExpression().getText() === 'require' && init.getArguments().length === 1) {
      const s = staticString(init.getArguments()[0]);
      if (s !== null && norm(s) === 'assert') return { kind: 'existing' };
    }
  }
  return { kind: 'taken' };
}

export function analyseProcessAssert(sf: SourceFile, ctx?: SuggestContext): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  const relFile = sf.getFilePath().replace(/^\/+/, '');
  if (!text.includes('assert')) return b.sites;
  let binding: ReturnType<typeof assertBinding> | undefined;
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'assert' || callee.hasQuestionDotToken()) return;
    if (!isProcess(callee.getExpression())) return;
    const args = n.getArguments();
    if (args.length === 1 && !Node.isSpreadElement(args[0]!)) { review(b, 'no-message-default-differs', n); return; }
    if (args.length !== 2 || args.some((a) => Node.isSpreadElement(a))) { review(b, 'arguments-not-supported', n); return; }
    binding ??= assertBinding(sf);
    if (binding.kind === 'taken') { review(b, 'name-collision', n); return; }
    const edits: TextEdit[] = [];
    if (binding.kind === 'none') {
      const esm = hasEsmSyntax(sf) || ctx?.moduleSystem?.(relFile) === 'esm';
      const prefixed = sf.getImportDeclarations().some((d) => d.getModuleSpecifierValue().startsWith('node:')) || /require\(\s*['"]node:/.test(text);
      const spec = prefixed ? 'node:assert' : 'assert';
      edits.push(importInsertion(sf, esm ? `import assert from '${spec}';` : `const assert = require('${spec}');`, esm ? 'esm' : 'cjs'));
    }
    edits.push({ start: callee.getStart(), end: callee.getEnd(), text: 'assert' });
    review(b, 'removed-api-with-message', n, { edits, note: NOTE });
  });
  return b.sites;
}
