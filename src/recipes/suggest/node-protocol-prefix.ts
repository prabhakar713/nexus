import { Node, SyntaxKind, type SourceFile, type StringLiteral, type NoSubstitutionTemplateLiteral } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { declarationsOf, staticString } from '../../core/binding.js';
import { meetsFloor } from '../../core/recipe.js';
import { BUILTIN_MODULES, review } from './common.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.node-protocol-prefix (T37, opt-in only): require('fs') / import ... from 'fs' -> the node:fs specifier.
 * Pure style, never automatic (REJECTED R16): module-mocking tools keyed by the bare name may stop matching. Offered ONLY when the operator opted in
 * (nexus.config.yaml style.nodeProtocol: true, passed as ctx.styleNodeProtocol), the effective Node is at least 16, the project shows none of
 * jest below 27, webpack below 5, proxyquire, mock-require, rewire, mock-fs (ctx.mockingTools), and the file does not pass the bare name to a mocking call
 * (jest.mock('fs') and the like). Without the opt-in nothing is reported at all. node:-prefixed specifiers are skipped; only exact built-in names qualify.
 */
const NOTE = 'Style only: the node: prefix is optional on Node 16 and later and has no Node 24 benefit. Accept only if nothing in this project mocks, intercepts or bundles built-ins by their bare name.';
const FLOOR = '16.0.0';

type Lit = StringLiteral | NoSubstitutionTemplateLiteral;

/** Specifier literals that load a module: require('x'), import x from 'x', export ... from 'x', import x = require('x'), import('x'). */
function moduleSpecifiers(sf: SourceFile): Lit[] {
  const out: Lit[] = [];
  const add = (n: Node | undefined): void => { if (n && (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n))) out.push(n); };
  for (const d of sf.getImportDeclarations()) add(d.getModuleSpecifier());
  for (const d of sf.getExportDeclarations()) add(d.getModuleSpecifier());
  sf.forEachDescendant((n) => {
    if (Node.isImportEqualsDeclaration(n)) {
      const r = n.getModuleReference();
      if (Node.isExternalModuleReference(r)) add(r.getExpression());
    } else if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      const isRequire = Node.isIdentifier(callee) && callee.getText() === 'require' && declarationsOf(callee).length === 0;
      if (isRequire || callee.getKind() === SyntaxKind.ImportKeyword) { if (n.getArguments().length === 1) add(n.getArguments()[0]); }
    }
  });
  return out;
}

/** Bare names passed to a call that is not a module load (jest.mock('fs'), proxyquire stubs, mock('fs')): the file talks about the bare name on purpose. */
function mockedBareNames(sf: SourceFile): Set<string> {
  const out = new Set<string>();
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (callee.getKind() === SyntaxKind.ImportKeyword) return;
    if (Node.isIdentifier(callee) && callee.getText() === 'require') return;
    for (const a of n.getArguments()) {
      const s = staticString(a);
      if (s !== null && BUILTIN_MODULES.has(s)) out.add(s);
    }
  });
  return out;
}

export function analyseNodeProtocolPrefix(sf: SourceFile, ctx?: SuggestContext): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (ctx?.styleNodeProtocol !== true) return b.sites; // opt-in only
  const specs = moduleSpecifiers(sf).filter((l) => BUILTIN_MODULES.has(staticString(l) ?? ''));
  if (specs.length === 0) return b.sites;
  const floorOk = meetsFloor(ctx.effectiveNode, FLOOR);
  const tools = ctx.mockingTools ?? [];
  const mocked = mockedBareNames(sf);
  for (const lit of specs) {
    const name = staticString(lit)!;
    if (!floorOk) { review(b, 'output-floor-not-met', lit); continue; }
    if (tools.length > 0) { review(b, 'module-mocking-tool-present', lit); continue; }
    if (mocked.has(name)) { review(b, 'bare-name-mocked', lit); continue; }
    review(b, 'opt-in-style', lit, { edits: [{ start: lit.getStart() + 1, end: lit.getStart() + 1, text: 'node:' }], note: NOTE });
  }
  return b.sites;
}
