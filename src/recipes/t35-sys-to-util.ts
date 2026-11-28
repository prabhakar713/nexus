import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { resolveExpression } from './bind.js';

/**
 * T35 nexus.sys-to-util: require('sys') / require('node:sys') / import ... from 'sys' -> 'util' (DEP0025, runtime deprecation since Node 1.0; node:sys is still a core module on 24).
 * EXECUTED in the catalogue (Node 16, 22, 24) and re-executed here on 24.22.3: require('sys') === require('util') and require('node:sys') === require('util'), so the module object is identical.
 * A core module always wins over a package of the same name, so the specifier exactly "sys" or "node:sys" can only ever be the core module.
 *
 * SAFE: the string literal "sys" or "node:sys" as the module specifier of an import declaration, `export ... from`, `import x = require()`, a dynamic import('sys'), or a
 * require('sys') whose `require` is the CommonJS global (or a createRequire result). Only the three letters sys are replaced by util; quotes and the node: prefix stay.
 * REVIEW (reported, not rewritten): every such site in a file that holds ANY other string literal equal to "sys" or "node:sys" (jest.mock('sys'), proxyquire stubs,
 * require.resolve('sys'), declare module 'sys'): changing only the specifier would split the mock from the code under test. A require that is not proven to be Node's.
 * Not touched: './sys', 'sys/x', 'sys-info' and every other specifier.
 */
const isSysLiteral = (n: Node): n is Node & { getLiteralValue(): string } =>
  (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) && (n.getLiteralValue() === 'sys' || n.getLiteralValue() === 'node:sys');

export function analyseSysToUtil(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const all: Node[] = [];
  sf.forEachDescendant((n) => { if (isSysLiteral(n)) all.push(n); });
  if (all.length === 0) return b.sites;

  // Recognised specifier positions: literal node -> null (plain) or a REVIEW reason.
  const specs = new Map<Node, string | null>();
  for (const lit of all) {
    const p = lit.getParent();
    if (p && (Node.isImportDeclaration(p) || Node.isExportDeclaration(p)) && p.getModuleSpecifier() === lit) { specs.set(lit, null); continue; }
    if (p && Node.isExternalModuleReference(p)) { specs.set(lit, null); continue; }
    if (p && Node.isCallExpression(p) && p.getArguments()[0] === lit) {
      const callee = p.getExpression();
      if (callee.getKind() === SyntaxKind.ImportKeyword && p.getArguments().length === 1) { specs.set(lit, null); continue; }
      if (Node.isIdentifier(callee) && callee.getText() === 'require' && p.getArguments().length === 1) {
        const r = resolveExpression(p);
        specs.set(lit, r.kind === 'module' && r.ref.module === 'sys' && r.ref.confidence === 'SAFE' ? null : 'require-not-proven');
      }
    }
  }

  const elsewhere = all.some((l) => !specs.has(l));
  for (const lit of all) {
    if (!specs.has(lit)) continue; // not a specifier: it makes the whole file REVIEW below
    const why = specs.get(lit);
    if (why) { b.left('REVIEW', why, lit); continue; }
    if (elsewhere) { b.left('REVIEW', 'sys-literal-elsewhere', lit); continue; }
    const end = lit.getEnd() - 1; // before the closing quote
    b.safe('core-module-alias', [{ start: end - 'sys'.length, end, text: 'util' }]);
  }
  // the literals that are not specifiers (mocks, stubs, resolve calls) are reported once each as REVIEW so a reviewer sees them
  if (specs.size > 0 && elsewhere) for (const lit of all) if (!specs.has(lit)) b.left('REVIEW', 'sys-literal-not-a-specifier', lit);
  return b.sites;
}
