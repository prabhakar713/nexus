/**
 * Advanced AST Transformation Primitives (Phase 2).
 *
 * Pure ts-morph + SiteBuilder transformations that preserve comments, formatting,
 * and exact byte offsets outside edited spans. Never uses regexes for JS/TS semantics.
 */

import { builtinModules } from 'node:module';
import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, lineOfOffset, lineStarts, type Site, type TextEdit } from './edit.js';
import type { RecipeContext } from './recipe.js';

const BARE_BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('node:')));

function isBareBuiltin(spec: string): boolean {
  return BARE_BUILTINS.has(spec);
}

/**
 * Rewrite bare Node.js built-in module specifiers (`'fs'`, `'path'`, `'crypto'`, ...)
 * to `'node:fs'`, `'node:path'`, etc., preserving original quote style and surrounding comments.
 */
export function transformImportToNodeProtocol(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  for (const imp of sf.getImportDeclarations()) {
    const lit = imp.getModuleSpecifier();
    const spec = lit.getLiteralText();
    if (!isBareBuiltin(spec)) continue;
    const raw = lit.getText();
    const quote = raw.startsWith("'") ? "'" : '"';
    b.safe('node-protocol-import', [
      { start: lit.getStart(), end: lit.getEnd(), text: `${quote}node:${spec}${quote}` },
    ]);
  }

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require') continue;
    if (callee.getDefinitions().length > 0) continue; // shadowed require
    const args = call.getArguments();
    if (args.length !== 1 || !Node.isStringLiteral(args[0]!)) continue;
    const spec = args[0]!.getLiteralText();
    if (!isBareBuiltin(spec)) continue;
    const raw = args[0]!.getText();
    const quote = raw.startsWith("'") ? "'" : '"';
    b.safe('node-protocol-require', [
      { start: args[0]!.getStart(), end: args[0]!.getEnd(), text: `${quote}node:${spec}${quote}` },
    ]);
  }

  return b.sites;
}

/**
 * AST-driven CommonJS -> ESM transformation helper.
 *
 * SAFE only for top-level, non-shadowed static `require('literal')` declarations
 * (`const x = require('y')`, `const { a, b } = require('y')`), top-level `module.exports = expr`,
 * and top-level `exports.foo = expr`, provided `__dirname`, `__filename`, `require.resolve`,
 * and non-top-level `require()` are absent (otherwise flagged REVIEW).
 */
export function transformCjsToEsm(sf: SourceFile, _ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  // Flag CJS-only globals (__dirname, __filename) as REVIEW
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    const name = id.getText();
    if ((name === '__dirname' || name === '__filename') && id.getDefinitions().length === 0) {
      b.left('REVIEW', `cjs-global-${name}-requires-import-meta`, id);
    }
  }

  // Top-level variable statements: const x = require('mod') / const { a } = require('mod')
  for (const stmt of sf.getStatements()) {
    if (Node.isVariableStatement(stmt)) {
      const decls = stmt.getDeclarationList().getDeclarations();
      if (decls.length !== 1) continue;
      const decl = decls[0]!;
      const init = decl.getInitializer();
      if (!init || !Node.isCallExpression(init)) continue;
      const callee = init.getExpression();
      if (!Node.isIdentifier(callee) || callee.getText() !== 'require' || callee.getDefinitions().length > 0) continue;
      const args = init.getArguments();
      if (args.length !== 1 || !Node.isStringLiteral(args[0]!)) {
        b.left('REVIEW', 'cjs-dynamic-require', init);
        continue;
      }
      const modSpec = args[0]!.getText();
      const nameNode = decl.getNameNode();
      if (Node.isIdentifier(nameNode)) {
        b.safe('cjs-require-to-esm-default', [
          { start: stmt.getStart(), end: stmt.getEnd(), text: `import ${nameNode.getText()} from ${modSpec};` },
        ]);
      } else if (Node.isObjectBindingPattern(nameNode)) {
        const specifiers = nameNode.getElements().map((el) => {
          const prop = el.getPropertyNameNode();
          const name = el.getNameNode().getText();
          return prop ? `${prop.getText()} as ${name}` : name;
        });
        b.safe('cjs-require-to-esm-named', [
          { start: stmt.getStart(), end: stmt.getEnd(), text: `import { ${specifiers.join(', ')} } from ${modSpec};` },
        ]);
      } else {
        b.left('REVIEW', 'cjs-complex-require-binding', stmt);
      }
      continue;
    }

    if (Node.isExpressionStatement(stmt)) {
      const expr = stmt.getExpression();
      if (!Node.isBinaryExpression(expr) || expr.getOperatorToken().getText() !== '=') continue;
      const left = expr.getLeft();
      const right = expr.getRight();
      if (!Node.isPropertyAccessExpression(left)) continue;
      const obj = left.getExpression();
      const prop = left.getName();

      if (Node.isIdentifier(obj) && obj.getText() === 'module' && prop === 'exports') {
        b.safe('cjs-module-exports-to-esm-default', [
          { start: stmt.getStart(), end: stmt.getEnd(), text: `export default ${right.getText()};` },
        ]);
      } else if (Node.isIdentifier(obj) && obj.getText() === 'exports') {
        b.safe('cjs-exports-prop-to-esm-named', [
          { start: stmt.getStart(), end: stmt.getEnd(), text: `export const ${prop} = ${right.getText()};` },
        ]);
      }
    }
  }

  // Flag any nested/non-top-level require() calls as REVIEW
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require') continue;
    const isTopLevelVarInit =
      call.getParent()?.getKind() === SyntaxKind.VariableDeclaration &&
      call.getParent()?.getParent()?.getParent()?.getParent() === sf;
    if (!isTopLevelVarInit) {
      b.left('REVIEW', 'cjs-nested-require', call);
    }
  }

  return b.sites;
}

/**
 * Detect legacy Node callback patterns (`(err, data) => ...` passed to `fs.*` / `dns.*`)
 * and flag them as REVIEW for promise/async-await modernization.
 */
export function transformCallbackToPromisify(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const CALLBACK_FS_METHODS = new Set(['readFile', 'writeFile', 'readdir', 'stat', 'mkdir', 'unlink', 'rename']);

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;
    const obj = callee.getExpression();
    const method = callee.getName();
    if (!Node.isIdentifier(obj) || obj.getText() !== 'fs' || !CALLBACK_FS_METHODS.has(method)) continue;
    const args = call.getArguments();
    if (args.length < 2) continue;
    const last = args[args.length - 1]!;
    if (Node.isArrowFunction(last) || Node.isFunctionExpression(last)) {
      b.left('REVIEW', 'callback-to-fs-promises', call);
    }
  }

  return b.sites;
}

export interface EditSourceMapRange {
  beforeStartLine: number;
  beforeEndLine: number;
  afterStartLine: number;
  afterEndLine: number;
  deltaLines: number;
}

export interface EditSourceMapV3 {
  version: 3;
  file: string;
  sources: [string];
  names: string[];
  mappings: string;
  ranges: EditSourceMapRange[];
}

/**
 * Generate lightweight V3 source-map metadata for the exact edited spans in a file.
 */
export function generateEditSourceMap(
  file: string,
  before: string,
  after: string,
  edits: TextEdit[],
): EditSourceMapV3 {
  const beforeStarts = lineStarts(before);
  const afterStarts = lineStarts(after);
  const sorted = [...edits].sort((a, b) => a.start - b.start);

  let cumulativeDeltaChars = 0;
  let cumulativeDeltaLines = 0;
  const ranges: EditSourceMapRange[] = [];

  for (const e of sorted) {
    const beforeStartLine = lineOfOffset(beforeStarts, e.start);
    const beforeEndLine = lineOfOffset(beforeStarts, Math.max(e.start, e.end - 1));
    const afterStartOffset = e.start + cumulativeDeltaChars;
    const afterEndOffset = afterStartOffset + Math.max(0, e.text.length - 1);
    const afterStartLine = lineOfOffset(afterStarts, afterStartOffset);
    const afterEndLine = lineOfOffset(afterStarts, Math.max(afterStartOffset, afterEndOffset));

    const oldLines = beforeEndLine - beforeStartLine + 1;
    const newLines = afterEndLine - afterStartLine + 1;
    const deltaLines = newLines - oldLines;
    ranges.push({ beforeStartLine, beforeEndLine, afterStartLine, afterEndLine, deltaLines });

    cumulativeDeltaChars += e.text.length - (e.end - e.start);
    cumulativeDeltaLines += deltaLines;
  }

  const mappings = ranges
    .map((r) => `L${r.beforeStartLine}-${r.beforeEndLine}=>L${r.afterStartLine}-${r.afterEndLine}`)
    .join(';');

  return {
    version: 3,
    file,
    sources: [file],
    names: [],
    mappings,
    ranges,
  };
}
